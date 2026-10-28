// 数式モードの編集画面: ブロック (文章・数式) の一覧と、記号パレット・設定パネル
// 数式は MathLive (<math-field>) で、Word の数式エディタのように見たまま編集する

import { h } from '../util.js';
import { FONT_SIZES } from '../tex.js';
import { ICONS } from '../icons.js';
import { BLOCK_KINDS, WIDTHS, SYMBOL_GROUPS, createBlock, blockName, alignLines, splitInlineMath } from './model.js';
import { stripMathDelimiters } from './latex.js';

const VENDOR = new URL('../../vendor/mathlive/', import.meta.url);
const ZWSP = '​'; // 文中の数式の前後にカーソルを置けるようにする目印 (内容には含めない)
const LATEX = 'latex-without-placeholders';
const INSERT_OPTS = { selectionMode: 'placeholder' };

let loading = null;

/** MathLive は数式モードを開いたときに 1 回だけ読み込む */
function loadMathLive() {
  loading ??= (async () => {
    document.head.append(h('link', { rel: 'stylesheet', href: new URL('mathlive-static.css', VENDOR).href }));
    const ml = await import(new URL('mathlive.min.mjs', VENDOR).href);
    ml.MathfieldElement.fontsDirectory = new URL('fonts/', VENDOR).href;
    ml.MathfieldElement.soundsDirectory = null;
    return ml;
  })();
  return loading;
}

/** 文章欄の DOM → 内容の文字列 (文中の数式は $...$) */
function readText(el) {
  let out = '';
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) out += n.data;
      else if (n.classList.contains('inline-math')) {
        const v = n.querySelector('math-field')?.getValue(LATEX).trim();
        if (v) out += `$${v}$`;
      } else if (n.tagName === 'BR') {
        // 末尾の <br> は空行を見せるためにブラウザが入れるもの
        if (n !== el.lastChild) out += '\n';
      } else {
        if (out && !out.endsWith('\n')) out += '\n';
        walk(n);
      }
    }
  };
  walk(el);
  return out.replaceAll(ZWSP, '');
}

/** 文中の数式の前後が文字でなければ目印を入れ、カーソルを置けるようにする */
function padFields(el) {
  for (const box of el.querySelectorAll('.inline-math')) {
    const isText = (n) => n?.nodeType === Node.TEXT_NODE && n.data.length > 0;
    if (!isText(box.previousSibling)) box.before(ZWSP);
    if (!isText(box.nextSibling)) box.after(ZWSP);
  }
}

const mounted = new WeakSet();

/**
 * 数式欄にフォーカスし、atEnd ならカーソルを末尾 (false なら先頭) に置く.
 * 作った直後の欄はカーソル位置をまだ動かせないので、準備ができてから動かす.
 */
function focusField(mf, atEnd) {
  mf.focus();
  if (atEnd === undefined) return;
  const place = () => (mf.position = atEnd ? mf.lastOffset : 0);
  if (mounted.has(mf)) place();
  else mf.addEventListener('mount', () => requestAnimationFrame(place), { once: true });
}

/** 文章欄の、文中の数式 node の前か後ろにカーソルを置く */
function caretBeside(el, node, after) {
  el.focus();
  const r = document.createRange();
  if (after) r.setStartAfter(node);
  else r.setStartBefore(node);
  r.collapse(true);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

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
    this.ranges = new Map(); // 文章欄 id -> 最後のカーソル位置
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
          h('p', null, '左のツールバーから「文章」や「数式」を追加するか、右の記号ボタンを押してください。'),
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
    const view = b.kind === 'text' ? this.textView(b) : b.kind === 'align' ? this.alignView(b) : this.fieldView(b);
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
      h('div', { class: 'math-card-hint' }, info.hint),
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
    const mf = new this.ml.MathfieldElement();
    mf.addEventListener(
      'mount',
      () => {
        mounted.add(mf);
        // 色や囲みは amsmath だけではコンパイルできないので、右クリックメニューから外す
        mf.menuItems = mf.menuItems.filter((x) => !['color', 'background-color', 'decoration'].includes(x.id));
      },
      { once: true },
    );
    mf.className = className;
    mf.mathVirtualKeyboardPolicy = 'manual';
    mf.value = value;
    return mf;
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

  /** 文章: 普通の文字の中に、文中の数式欄 (インライン数式) を置ける */
  textView(b) {
    const el = h('div', {
      class: 'math-text',
      contenteditable: 'plaintext-only',
      spellcheck: false,
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': BLOCK_KINDS.text.label,
      dataset: { placeholder: BLOCK_KINDS.text.placeholder },
    });
    const show = (content) => {
      el.replaceChildren(...splitInlineMath(content).map((p) => (p.math === undefined ? p.text : this.inlineMath(b.id, el, p.math))));
      padFields(el);
      el.classList.toggle('empty', !content);
    };
    el.addEventListener('input', () => {
      el.classList.toggle('empty', !el.textContent.replaceAll(ZWSP, '') && !el.querySelector('.inline-math'));
      this.commit(b.id);
    });
    el.addEventListener('keydown', (e) => {
      // Word と同じく Alt+= で文中に数式を入れる
      if (e.altKey && (e.key === '=' || e.code === 'Equal' || (e.shiftKey && e.code === 'Minus'))) {
        e.preventDefault();
        this.insertInline(b.id, el, '');
      }
    });
    // 記号ボタンを押したときのために、最後のカーソル位置を覚えておく
    el.addEventListener('focusout', () => {
      const sel = getSelection();
      if (sel.rangeCount && el.contains(sel.anchorNode)) this.ranges.set(b.id, sel.getRangeAt(0).cloneRange());
      // 自分で $...$ と打った部分も、欄から離れたら数式欄にする
      requestAnimationFrame(() => {
        if (!el.contains(document.activeElement) && /(^|[^\\])\$/.test([...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.data).join(''))) show(readText(el));
      });
    });
    show(b.content);
    return {
      body: el,
      focus: () => el.focus(),
      read: () => readText(el),
      show(content) {
        show(content);
        this.shown = content;
      },
    };
  }

  /**
   * 文中の数式欄. 文章欄の編集で中身が壊れないよう、編集不可の span で包む.
   * 端から矢印キーで出ると文章に戻り、空のまま離れると消える.
   */
  inlineMath(id, el, value) {
    const mf = this.mathField(value, 'math-field inline');
    const box = h('span', { class: 'inline-math', contenteditable: 'false' }, mf);
    mf.addEventListener('input', () => this.commit(id));
    mf.addEventListener('move-out', (e) => {
      if (e.detail.direction !== 'forward' && e.detail.direction !== 'backward') return;
      e.preventDefault();
      caretBeside(el, box, e.detail.direction === 'forward');
    });
    mf.addEventListener(
      'keydown',
      (e) => {
        if (!e.isComposing && (e.key === 'Escape' || e.key === 'Enter')) {
          e.preventDefault();
          e.stopPropagation();
          caretBeside(el, box, true);
        }
      },
      { capture: true },
    );
    mf.addEventListener('focusout', () => {
      if (box.isConnected && !mf.getValue(LATEX).trim()) {
        box.remove();
        this.commit(id);
      }
    });
    return box;
  }

  /** 文章欄のカーソル位置 (なければ末尾) に文中の数式欄を作り、template を入れる */
  insertInline(id, el, template) {
    const sel = getSelection();
    let range = sel.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0) : this.ranges.get(id);
    if (!range || !el.contains(range.startContainer)) {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    // 選択中の文字は数式に入れる (Word と同じ)
    const selected = range.toString().replaceAll(ZWSP, '').trim();
    range.deleteContents();
    const box = this.inlineMath(id, el, selected);
    const mf = box.firstChild;
    range.insertNode(box);
    padFields(el);
    el.classList.remove('empty');
    focusField(mf);
    if (template) {
      if (selected) mf.executeCommand('selectAll');
      mf.executeCommand(['insert', template, INSERT_OPTS]);
    }
    this.commit(id);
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
      this.insertInline(id, el, template);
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
    this.insertInline(t.id, t.el, '');
  }

  buildPalette() {
    const { convertLatexToMarkup } = this.ml;
    // ボタンの見た目: テンプレートの空欄を □ にして数式として描く
    const preview = (tpl) => convertLatexToMarkup(tpl.replaceAll('#@', 'x').replace(/#[0?]/g, '\\square'));
    const symbolButton = ([tpl, title, glyph]) =>
      h('button', {
        type: 'button',
        class: 'sym',
        title: `${title}\n${tpl.replace(/#[0?@]/g, '')}`,
        'aria-label': title,
        // mousedown で欄のフォーカスが外れないようにする
        onmousedown: (e) => e.preventDefault(),
        onclick: () => this.insert(tpl),
        innerHTML: glyph ? undefined : preview(tpl),
      }, glyph);
    const groups = SYMBOL_GROUPS.map((g) =>
      h('section', { class: 'panel-section' }, h('h3', null, g.title), h('div', { class: `sym-grid${g.wide ? ' wide' : ''}` }, g.items.map(symbolButton))),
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
    this.palette.replaceChildren(h('section', { class: 'panel-section' }, inlineBtn), ...groups, settings);
    this.syncSettings();
  }
}
