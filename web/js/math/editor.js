// 数式モードの編集画面: ブロック (文章・数式) の一覧と、記号パレット・設定パネル

import { h } from '../util.js';
import { FONT_SIZES } from '../tex.js';
import { ICONS } from '../icons.js';
import { BLOCK_KINDS, WIDTHS, SYMBOL_GROUPS, createBlock, blockName } from './model.js';

/** カーソルより前の $ の数が奇数なら数式の中 (\$ は数えない) */
export function insideMath(text, pos) {
  const before = text.slice(0, pos).replace(/\\\$/g, '');
  return (before.match(/\$/g) || []).length % 2 === 1;
}

export class MathEditor {
  constructor(container, palette, store, { onSelect, onStatus } = {}) {
    this.container = container;
    this.palette = palette;
    this.store = store;
    this.onSelect = onSelect || (() => {});
    this.onStatus = onStatus || (() => {});
    this.selectedId = null;
    this.signature = null;
    this.areas = new Map(); // id -> textarea
    this.active = null; // 最後に触った textarea (記号の挿入先)
    this.list = h('div', { class: 'math-list' });
    this.container.replaceChildren(h('div', { class: 'math-scroll' }, this.list));
    this.buildPalette();
  }

  get doc() {
    return this.store.state.math;
  }

  status() {
    this.onStatus({ hint: '文章には $x^2$ のように数式を混ぜて書けます。右の記号ボタンでカーソル位置に挿入できます', coords: `${this.doc.blocks.length} ブロック` });
  }

  select(id) {
    this.selectedId = id;
    for (const [bid, card] of this.cards || []) card.classList.toggle('selected', bid === id);
    this.onSelect(id);
    const ta = this.areas.get(id);
    if (ta && document.activeElement !== ta) ta.focus();
  }

  /* ---------- ブロックの操作 ---------- */

  addBlock(kind) {
    const b = createBlock(kind);
    const at = this.doc.blocks.findIndex((x) => x.id === this.selectedId);
    this.store.update((st) => st.math.blocks.splice(at < 0 ? st.math.blocks.length : at + 1, 0, b));
    this.selectedId = b.id;
    this.render();
    this.areas.get(b.id)?.focus();
  }

  removeBlock(id) {
    this.store.update((st) => {
      st.math.blocks = st.math.blocks.filter((b) => b.id !== id);
    });
    if (this.selectedId === id) this.select(null);
  }

  moveBlock(id, delta) {
    this.store.update((st) => {
      const list = st.math.blocks;
      const i = list.findIndex((b) => b.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
    });
  }

  duplicateBlock(id) {
    const src = this.doc.blocks.find((b) => b.id === id);
    if (!src) return;
    const copy = { ...createBlock(src.kind, src.content), name: src.name };
    this.store.update((st) => {
      const i = st.math.blocks.findIndex((b) => b.id === id);
      st.math.blocks.splice(i + 1, 0, copy);
    });
    this.select(copy.id);
  }

  /* ---------- 描画 ---------- */

  render() {
    const blocks = this.doc.blocks;
    const sig = JSON.stringify(blocks.map((b) => [b.id, b.kind]));
    if (sig !== this.signature) {
      this.signature = sig;
      this.build();
    } else {
      // 入力中以外の欄に、元に戻す等で変わった内容を反映する
      blocks.forEach((b, i) => {
        const ta = this.areas.get(b.id);
        if (ta && ta.value !== b.content && document.activeElement !== ta) {
          ta.value = b.content;
          this.fit(ta);
        }
        const title = this.titles.get(b.id);
        if (title) title.textContent = blockName(b, i);
      });
    }
    this.syncSettings?.();
    this.status();
  }

  fit(ta) {
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(ta.scrollHeight + 2, 64)}px`;
  }

  build() {
    this.areas = new Map();
    this.cards = new Map();
    this.titles = new Map();
    const blocks = this.doc.blocks;
    if (!blocks.length) {
      this.list.replaceChildren(
        h(
          'div',
          { class: 'math-empty' },
          h('p', null, 'まだ何もありません'),
          h('p', null, '左のツールバーから「文章」や「数式」を追加してください。'),
          h('p', { class: 'muted' }, '例: 文章に $x^2 + y^2 = r^2$ のように書くと、文中に数式が入った普通の TeX になります。'),
        ),
      );
      return;
    }
    this.list.replaceChildren(...blocks.map((b, i) => this.blockCard(b, i, blocks.length)));
  }

  blockCard(b, i, count) {
    const info = BLOCK_KINDS[b.kind];
    const ta = h('textarea', {
      class: 'math-input',
      spellcheck: false,
      rows: 2,
      placeholder: info.placeholder,
      value: b.content,
      'aria-label': info.label,
    });
    ta.addEventListener('input', () => {
      this.store.update((st) => {
        const t = st.math.blocks.find((x) => x.id === b.id);
        if (t) t.content = ta.value;
      }, { key: `math:${b.id}`, reason: 'form' });
      this.fit(ta);
    });
    ta.addEventListener('focus', () => {
      this.active = { id: b.id, ta };
      if (this.selectedId !== b.id) {
        this.selectedId = b.id;
        for (const [bid, card] of this.cards) card.classList.toggle('selected', bid === b.id);
        this.onSelect(b.id);
      }
    });
    this.areas.set(b.id, ta);
    requestAnimationFrame(() => this.fit(ta));

    const kindSel = h(
      'select',
      { title: '種類', onchange: () => this.changeKind(b.id, kindSel.value) },
      ...Object.entries(BLOCK_KINDS).map(([k, v]) => h('option', { value: k, selected: k === b.kind }, v.label)),
    );
    const title = h('span', { class: 'math-title' }, blockName(b, i));
    this.titles.set(b.id, title);
    const iconBtn = (label, text, fn, disabled = false) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, disabled, onclick: fn }, text);
    const card = h(
      'div',
      { class: `math-card${this.selectedId === b.id ? ' selected' : ''}`, dataset: { id: b.id } },
      h(
        'div',
        { class: 'math-card-head' },
        h('span', { class: 'icon', innerHTML: ICONS[info.icon] }),
        kindSel,
        title,
        h('span', { class: 'spacer' }),
        iconBtn('上へ', '↑', () => this.moveBlock(b.id, -1), i === 0),
        iconBtn('下へ', '↓', () => this.moveBlock(b.id, 1), i === count - 1),
        h('button', { type: 'button', class: 'icon-btn', title: '複製', 'aria-label': '複製', onclick: () => this.duplicateBlock(b.id), innerHTML: ICONS.copy }),
        h('button', { type: 'button', class: 'icon-btn danger', title: '削除', 'aria-label': '削除', onclick: () => this.removeBlock(b.id), innerHTML: ICONS.trash }),
      ),
      ta,
      h('div', { class: 'math-card-hint' }, info.hint),
    );
    this.cards.set(b.id, card);
    return card;
  }

  changeKind(id, kind) {
    this.store.update((st) => {
      const t = st.math.blocks.find((x) => x.id === id);
      if (t) t.kind = kind;
    });
    this.render();
  }

  /* ---------- 記号パレットと設定 ---------- */

  /** 選択中の欄のカーソル位置に挿入する. 文章の中で数式の外なら $...$ で囲む */
  insert(template) {
    // 最後に触った欄、なければ選択中の欄、それもなければ最後の欄に入れる
    const last = this.doc.blocks[this.doc.blocks.length - 1];
    const id = this.active && this.areas.get(this.active.id) === this.active.ta ? this.active.id : this.areas.has(this.selectedId) ? this.selectedId : last?.id;
    const target = id ? { id, ta: this.areas.get(id) } : null;
    const ta = target?.ta;
    if (!ta) {
      this.onStatus({ hint: '先に「文章」か「数式」を追加してください' });
      return;
    }
    const block = this.doc.blocks.find((x) => x.id === target.id);
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const mark = '\u0001';
    // 選択中の文字は $0 の位置に入れ、カーソルはその後ろに置く
    let text = (template.includes('$0') ? template : `${template}$0`).replace('$0', ta.value.slice(start, end) + mark);
    if (block?.kind === 'text' && !insideMath(ta.value, start)) text = `$${text}$`;
    const caret = start + text.indexOf(mark);
    ta.focus();
    ta.setRangeText(text.replace(mark, ''), start, end, 'end');
    ta.setSelectionRange(caret, caret);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  buildPalette() {
    const symbolButton = ([tex, title, glyph]) =>
      h('button', {
        type: 'button',
        class: 'sym',
        title: `${title}\n${tex.replace('$0', '')}`,
        // mousedown で欄のフォーカスが外れないようにする
        onmousedown: (e) => e.preventDefault(),
        onclick: () => this.insert(tex),
      }, glyph || tex.replace(/\\/g, '').replace('$0', ''));
    const groups = SYMBOL_GROUPS.map((g) =>
      h('section', { class: 'panel-section' }, h('h3', null, g.title), h('div', { class: `sym-grid${g.wide ? ' wide' : ''}` }, g.items.map(symbolButton))),
    );

    const s = () => this.doc.settings;
    const set = (mut, key) => this.store.update((st) => mut(st.math.settings), { key, reason: 'form' });
    const width = h('select', { onchange: () => set((x) => (x.width = Number(width.value)), 'm-width') }, ...WIDTHS.map((w) => h('option', { value: w }, `${w} cm`)));
    const size = h('select', { onchange: () => set((x) => (x.size = size.value), 'm-size') }, ...FONT_SIZES.map((f) => h('option', { value: f.value }, f.value)));
    const esc = h('input', { type: 'checkbox', onchange: () => set((x) => (x.autoEscape = esc.checked), 'm-esc') });
    const rowOf = (label, control) => h('div', { class: 'row' }, h('span', { class: 'row-label' }, label), h('span', { class: 'row-control' }, control));
    this.syncSettings = () => {
      width.value = String(s().width);
      size.value = s().size;
      esc.checked = s().autoEscape !== false;
    };
    const settings = h(
      'section',
      { class: 'panel-section' },
      h('h3', null, '文書の設定'),
      rowOf('文字の幅', width),
      rowOf('文字サイズ', size),
      rowOf('自動エスケープ', h('label', { class: 'check' }, esc, h('span', null, '文章中の % & # _ を \\% などに'))),
    );
    this.palette.replaceChildren(settings, ...groups);
    this.syncSettings();
  }
}
