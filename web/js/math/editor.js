// 数式モードの編集画面: ブロック (文章・数式) の一覧と、記号パレット・設定パネル
// 数式は MathLive (<math-field>) で、Word の数式エディタのように見たまま編集する

import { h } from '../util.js';
import { section } from '../forms.js';
import { scrubbable } from '../scrub.js';
import { FONT_SIZE_OPTIONS } from '../tex.js';
import { ICONS } from '../icons.js';
import { BLOCK_KINDS, WIDTHS, SYMBOL_GROUPS, createBlock, blockName, alignLines, spaceLines } from './model.js';
import { stripMathDelimiters } from './latex.js';
import { loadMathLive, mathField, focusField, RichText, LATEX, INSERT_OPTS } from '../richtext.js';

export class MathEditor {
  constructor(container, palette, store, { onSelect, onStatus } = {}) {
    this.container = container;
    this.palette = palette;
    this.store = store;
    this.onSelect = onSelect || (() => {});
    this.onStatus = onStatus || (() => {});
    this.ml = null;
    this.selectedId = null;
    this.signature = null;
    this.views = new Map(); // id -> { card, focus(), read(), show(content), shown }
    this.active = null; // 最後に触った欄 { id, el } (記号の挿入先. el は数式欄か文章欄)
    this.list = h('div', { class: 'math-list' });
    this.container.replaceChildren(h('div', { class: 'math-scroll' }, this.list));
    this.palette.replaceChildren(h('p', { class: 'muted math-loading' }, '数式エディタを読み込んでいます…'));
  }

  get doc() {
    return this.store.state.math;
  }

  status() {
    this.onStatus({ hint: '右の記号ボタンで分数・根号などを入れられます。数式の中では x^2 や / と打っても形になります', coords: `${this.doc.blocks.length} ブロック` });
  }

  select(id) {
    this.selectedId = id;
    for (const [bid, v] of this.views) v.card.classList.toggle('selected', bid === id);
    this.onSelect(id);
    const v = this.views.get(id);
    if (v && !v.card.contains(document.activeElement)) v.focus();
  }

  /* ---------- ブロックの操作 ---------- */

  addBlock(kind) {
    const b = createBlock(kind);
    const at = this.doc.blocks.findIndex((x) => x.id === this.selectedId);
    this.store.update((st) => st.math.blocks.splice(at < 0 ? st.math.blocks.length : at + 1, 0, b));
    this.selectedId = b.id;
    this.render();
    this.views.get(b.id)?.focus();
    return b.id;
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

  changeKind(id, kind) {
    this.store.update((st) => {
      const t = st.math.blocks.find((x) => x.id === id);
      if (t) t.kind = kind;
    });
    this.render();
  }

  /** 欄の内容を文書に反映する */
  commit(id) {
    const v = this.views.get(id);
    const block = this.doc.blocks.find((x) => x.id === id);
    if (!v || !block) return;
    const content = v.read();
    v.shown = content;
    if (content === block.content) return;
    this.store.update((st) => {
      const t = st.math.blocks.find((x) => x.id === id);
      if (t) t.content = content;
    }, { key: `math:${id}`, reason: 'form' });
  }

  /* ---------- 描画 ---------- */

  render() {
    if (!this.ml) {
      loadMathLive().then((ml) => {
        if (this.ml) return;
        this.ml = ml;
        this.buildPalette();
        this.signature = null;
        this.render();
      });
      return;
    }
    const blocks = this.doc.blocks;
    const sig = JSON.stringify(blocks.map((b) => [b.id, b.kind]));
    if (sig !== this.signature) {
      this.signature = sig;
      this.build();
    } else {
      // 入力中以外の欄に、元に戻す等で変わった内容を反映する
      blocks.forEach((b, i) => {
        const v = this.views.get(b.id);
        if (!v) return;
        if (b.content !== v.shown && !v.card.contains(document.activeElement)) v.show(b.content);
        v.title.textContent = blockName(b, i);
      });
    }
    this.syncSettings?.();
    this.status();
  }

  build() {
    this.views = new Map();
    const blocks = this.doc.blocks;
    if (!blocks.length) {
      this.list.replaceChildren(
        h(
          'div',
          { class: 'math-empty' },
          h('p', null, 'まだ何もありません'),
          h('p', { class: 'muted' }, '使い方は右上の「ヘルプ」にあります'),
        ),
      );
      return;
    }
    this.list.replaceChildren(...blocks.map((b, i) => this.blockCard(b, i, blocks.length)));
  }

  blockCard(b, i, count) {
    const info = BLOCK_KINDS[b.kind];
    const kindSel = h(
      'select',
      { title: '種類', onchange: () => this.changeKind(b.id, kindSel.value) },
      ...Object.entries(BLOCK_KINDS).map(([k, v]) => h('option', { value: k, selected: k === b.kind }, v.label)),
    );
    const title = h('span', { class: 'math-title' }, blockName(b, i));
    const iconBtn = (label, text, fn, disabled = false) => h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, disabled, onclick: fn }, text);
    const view = b.kind === 'text' ? this.textView(b) : b.kind === 'align' ? this.alignView(b) : b.kind === 'space' ? this.spaceView(b) : this.fieldView(b);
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
      view.body,
    );
    card.addEventListener('focusin', (e) => {
      const el = e.target.closest('math-field, .math-text');
      if (el) this.active = { id: b.id, el };
      if (this.selectedId !== b.id) {
        this.selectedId = b.id;
        for (const [bid, v] of this.views) v.card.classList.toggle('selected', bid === b.id);
        this.onSelect(b.id);
      }
    });
    Object.assign(view, { card, title, shown: b.content });
    this.views.set(b.id, view);
    return card;
  }

  /** 数式欄 (<math-field>) を作る */
  mathField(value, className) {
    return mathField(this.ml, value, className);
  }

  /** 別行立ての数式・番号付き数式: 数式欄 1 つ */
  fieldView(b) {
    const mf = this.mathField(stripMathDelimiters(b.content), 'math-field block');
    mf.setAttribute('placeholder', '\\text{ここに数式を入力}');
    mf.addEventListener('input', () => this.commit(b.id));
    return {
      body: h('div', { class: 'math-field-wrap' }, mf),
      focus: () => focusField(mf),
      read: () => mf.getValue(LATEX),
      show(content) {
        mf.value = stripMathDelimiters(content);
        this.shown = content;
      },
    };
  }

  /** 複数行の数式: 1 行ごとに数式欄. Enter で行を分け、空の行で Backspace なら行を消す */
  alignView(b) {
    const box = h('div', { class: 'align-lines' });
    const fields = () => [...box.querySelectorAll('math-field')];
    const line = (value) => {
      const mf = this.mathField(value, 'math-field line');
      mf.addEventListener('input', () => this.commit(b.id));
      mf.addEventListener(
        'keydown',
        (e) => {
          if (e.isComposing) return;
          if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            // カーソルが分数などの中でなければ、その位置で 2 行に分ける
            const pos = mf.position;
            const head = mf.getValue(0, pos, LATEX);
            const tail = mf.getValue(pos, mf.lastOffset, LATEX);
            const split = mf.selectionIsCollapsed && tail && head + tail === mf.getValue(LATEX);
            if (split) mf.value = head;
            const next = line(split ? tail : '');
            mf.after(next);
            focusField(next, false);
            this.commit(b.id);
          } else if (e.key === 'Backspace' && !mf.getValue(LATEX) && fields().length > 1) {
            e.preventDefault();
            e.stopPropagation();
            const list = fields();
            const prev = list[list.indexOf(mf) - 1] ?? list[1];
            mf.remove();
            focusField(prev, true);
            this.commit(b.id);
          }
        },
        { capture: true },
      );
      // 行の端で矢印キーを押したら前後の行へ
      mf.addEventListener('move-out', (e) => {
        const list = fields();
        const back = e.detail.direction === 'backward' || e.detail.direction === 'upward';
        const to = list[list.indexOf(mf) + (back ? -1 : 1)];
        if (!to) return;
        e.preventDefault();
        focusField(to, back);
      });
      return mf;
    };
    const show = (content) => box.replaceChildren(...alignLines(content).map(line));
    show(b.content);
    return {
      body: box,
      focus: () => focusField(fields()[0], true),
      read: () => fields().map((mf) => mf.getValue(LATEX).trim()).join('\n'),
      show(content) {
        show(content);
        this.shown = content;
      },
    };
  }

  /** 余白: 行数を決めると、その高さの空きを入れる (解答欄など) */
  spaceView(b) {
    const input = h('input', { type: 'number', class: 'num', min: 0.5, max: 40, step: 0.5, value: spaceLines(b.content) || 3, 'aria-label': '余白の行数' });
    scrubbable(input);
    const area = h('div', { class: 'math-space' });
    const fit = () => (area.style.height = `${(spaceLines(input.value) || 0) * 1.5}em`);
    input.addEventListener('input', () => {
      fit();
      this.commit(b.id);
    });
    fit();
    return {
      body: h('div', { class: 'math-space-wrap' }, h('label', { class: 'math-space-row' }, input, ' 行分の空き'), area),
      focus: () => input.focus(),
      read: () => String(spaceLines(input.value) || ''),
      show(content) {
        input.value = spaceLines(content) || 3;
        fit();
        this.shown = content;
      },
    };
  }

  /** 文章: 普通の文字の中に、文中の数式欄 (インライン数式) を置ける */
  textView(b) {
    const rt = new RichText(this.ml, {
      className: 'math-text',
      placeholder: BLOCK_KINDS.text.placeholder,
      label: BLOCK_KINDS.text.label,
      onInput: () => this.commit(b.id),
    });
    rt.setValue(b.content);
    return {
      body: rt.el,
      focus: () => rt.el.focus(),
      read: () => rt.getValue(),
      show(content) {
        rt.setValue(content);
        this.shown = content;
      },
    };
  }

  /* ---------- 記号パレットと設定 ---------- */

  /** 記号ボタンの挿入先: 最後に触った欄 → 選択中のブロック. どちらもなければ数式ブロックを作る */
  target() {
    if (this.active?.el.isConnected && this.views.has(this.active.id)) return this.active;
    const v = this.views.get(this.selectedId);
    const el = v?.card.querySelector('math-field, .math-text');
    if (el) return { id: this.selectedId, el };
    const id = this.addBlock('display');
    return { id, el: this.views.get(id).card.querySelector('math-field') };
  }

  /** 選択中の欄のカーソル位置に挿入する. 文章欄なら文中の数式欄を作って入れる */
  insert(template) {
    const { id, el } = this.target();
    if (el.tagName !== 'MATH-FIELD') {
      RichText.of(el).insertMath(template);
      return;
    }
    focusField(el);
    el.executeCommand(['insert', template, INSERT_OPTS]);
  }

  /** 文章欄に文中の数式を入れる (なければ文章ブロックを作る) */
  insertInlineHere() {
    let t = this.active?.el.isConnected ? this.active : null;
    if (t && t.el.tagName === 'MATH-FIELD') {
      const text = t.el.closest('.math-text');
      t = text ? { id: t.id, el: text } : null;
    }
    if (!t) {
      const id = this.addBlock('text');
      t = { id, el: this.views.get(id).card.querySelector('.math-text') };
    }
    RichText.of(t.el).insertMath('');
  }

  buildPalette() {
    const { convertLatexToMarkup } = this.ml;
    // ボタンの見た目: テンプレートの空欄を □ にして数式として描く
    const preview = (tpl) => convertLatexToMarkup(tpl.replaceAll('#@', 'x').replace(/#[0?]/g, '\\square'));
    const symbolButton = ([tpl, title, glyph]) =>
      h('button', {
        type: 'button',
        class: 'sym',
        // 説明だけを出す (TeX の書き方は見せない)
        title,
        'aria-label': title,
        // mousedown で欄のフォーカスが外れないようにする
        onmousedown: (e) => e.preventDefault(),
        onclick: () => this.insert(tpl),
        innerHTML: glyph ? undefined : preview(tpl),
      }, glyph);
    const groups = SYMBOL_GROUPS.map((g) =>
      section(g.title, h('div', { class: `sym-grid${g.wide ? ' wide' : ''}` }, g.items.map(symbolButton))),
    );
    const inlineBtn = h('button', {
      type: 'button',
      class: 'btn sym-inline',
      title: '文章のカーソル位置に数式の枠を入れます (Alt+=)',
      onmousedown: (e) => e.preventDefault(),
      onclick: () => this.insertInlineHere(),
    }, h('span', { class: 'icon', innerHTML: ICONS.math }), '文中に数式を挿入');

    const s = () => this.doc.settings;
    const set = (mut, key) => this.store.update((st) => mut(st.math.settings), { key, reason: 'form' });
    const width = h('select', { onchange: () => set((x) => (x.width = Number(width.value)), 'm-width') }, ...WIDTHS.map((w) => h('option', { value: w }, `${w} cm`)));
    const size = h('select', { onchange: () => set((x) => (x.size = size.value), 'm-size') }, ...FONT_SIZE_OPTIONS.map((f) => h('option', { value: f.value }, f.label)));
    const esc = h('input', { type: 'checkbox', onchange: () => set((x) => (x.autoEscape = esc.checked), 'm-esc') });
    const rowOf = (label, control) => h('div', { class: 'row' }, h('span', { class: 'row-label' }, label), h('span', { class: 'row-control' }, control));
    this.syncSettings = () => {
      width.value = String(s().width);
      size.value = s().size;
      esc.checked = s().autoEscape !== false;
    };
    const settings = section(
      '文書の設定',
      rowOf('文字の幅', width),
      rowOf('文字サイズ', size),
      rowOf('記号', h('label', { class: 'check' }, esc, h('span', null, '文章中の % & # _ をそのまま表示する'))),
    );
    this.palette.replaceChildren(h('section', { class: 'panel-section' }, inlineBtn), ...groups, settings);
    this.syncSettings();
  }
}
