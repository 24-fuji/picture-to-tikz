// 文字と数式をまぜて入力する欄 (数式モードの文章・図形のラベルなどで共通)
//
// 普通の文字はそのまま打ち、数式は MathLive の数式欄 (<math-field>) を文中に置いて見たまま編集する.
// 内容は「文字 + $...$ (数式の部分)」の文字列として読み書きする. TeX を知らなくても使えるように、
// 数式欄では x^2 や / と打っても形になり、記号はボタンで入れられる.

import { h } from './util.js';
import { splitInlineMath } from './math/model.js';

const VENDOR = new URL('../vendor/mathlive/', import.meta.url);
export const ZWSP = '​'; // 文中の数式の前後にカーソルを置けるようにする目印 (内容には含めない)
export const LATEX = 'latex-without-placeholders';
export const INSERT_OPTS = { selectionMode: 'placeholder' };

let loading = null;

/** MathLive は必要になったときに 1 回だけ読み込む */
export function loadMathLive() {
  loading ??= (async () => {
    document.head.append(h('link', { rel: 'stylesheet', href: new URL('mathlive-static.css', VENDOR).href }));
    const ml = await import(new URL('mathlive.min.mjs', VENDOR).href);
    ml.MathfieldElement.fontsDirectory = new URL('fonts/', VENDOR).href;
    ml.MathfieldElement.soundsDirectory = null;
    return ml;
  })();
  return loading;
}

const mounted = new WeakSet();

/** 数式欄 (<math-field>) を作る */
export function mathField(ml, value, className) {
  const mf = new ml.MathfieldElement();
  mf.addEventListener(
    'mount',
    () => {
      mounted.add(mf);
      // 色や囲みは amsmath だけではコンパイルできないので、右クリックメニューから外す
      mf.menuItems = mf.menuItems.filter((x) => !['color', 'background-color', 'decoration'].includes(x.id));
      // 高校の教科書の表記: <= と打ったら ≦ (≤ ではなく)
      mf.inlineShortcuts = { ...mf.inlineShortcuts, '<=': '\\leqq', '>=': '\\geqq' };
    },
    { once: true },
  );
  mf.className = className;
  mf.mathVirtualKeyboardPolicy = 'manual';
  mf.value = value;
  return mf;
}

/**
 * 数式欄にフォーカスし、atEnd ならカーソルを末尾 (false なら先頭) に置く.
 * 作った直後の欄はカーソル位置をまだ動かせないので、準備ができてから動かす.
 */
export function focusField(mf, atEnd) {
  mf.focus();
  if (atEnd === undefined) return;
  const place = () => (mf.position = atEnd ? mf.lastOffset : 0);
  if (mounted.has(mf)) place();
  else mf.addEventListener('mount', () => requestAnimationFrame(place), { once: true });
}

/** 文字欄の DOM → 内容の文字列 (文中の数式は $...$) */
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

/** 文字欄の、文中の数式 node の前か後ろにカーソルを置く */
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

const instances = new WeakMap();

/** 文字と数式をまぜて入力する欄 */
export class RichText {
  /** el から RichText を探す */
  static of(el) {
    return instances.get(el.closest('.rich-text'));
  }

  /**
   * multiline: 改行できるか (ラベルは 1 行), keyboard: 数式欄にいる間、記号のキーボードを出す
   * onInput(value): 内容が変わったとき
   */
  constructor(ml, { className = '', placeholder = '', label = '', multiline = true, keyboard = false, onInput = () => {} } = {}) {
    this.ml = ml;
    this.multiline = multiline;
    this.keyboard = keyboard;
    this.onInput = onInput;
    this.lastRange = null;
    this.el = h('div', {
      class: `rich-text ${className}`,
      contenteditable: 'plaintext-only',
      spellcheck: false,
      role: 'textbox',
      'aria-multiline': String(multiline),
      'aria-label': label,
      dataset: { placeholder },
    });
    instances.set(this.el, this);
    const el = this.el;
    el.addEventListener('input', () => {
      this.updateEmpty();
      this.onInput(this.getValue());
    });
    el.addEventListener('keydown', (e) => {
      // Word と同じく Alt+= で文中に数式を入れる
      if (e.altKey && (e.key === '=' || e.code === 'Equal' || (e.shiftKey && e.code === 'Minus'))) {
        e.preventDefault();
        this.insertMath('');
      } else if (e.key === 'Enter' && !this.multiline && !e.isComposing) {
        e.preventDefault();
        el.blur();
      }
    });
    // 記号ボタンを押したときのために、最後のカーソル位置を覚えておく
    el.addEventListener('focusout', () => {
      const sel = getSelection();
      if (sel.rangeCount && el.contains(sel.anchorNode)) this.lastRange = sel.getRangeAt(0).cloneRange();
      // 自分で $...$ と打った部分も、欄から離れたら数式欄にする
      requestAnimationFrame(() => {
        if (!this.hasFocus() && /(^|[^\\])\$/.test([...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.data).join(''))) this.setValue(this.getValue());
      });
    });
  }

  hasFocus() {
    return this.el.contains(document.activeElement);
  }

  updateEmpty() {
    this.el.classList.toggle('empty', !this.el.textContent.replaceAll(ZWSP, '') && !this.el.querySelector('.inline-math'));
  }

  getValue() {
    return readText(this.el);
  }

  setValue(content) {
    const text = String(content ?? '');
    this.el.replaceChildren(...splitInlineMath(this.multiline ? text : text.replace(/\n/g, ' ')).map((p) => (p.math === undefined ? p.text : this.inlineMath(p.math))));
    padFields(this.el);
    this.updateEmpty();
  }

  /**
   * 文中の数式欄. 文字欄の編集で中身が壊れないよう、編集不可の span で包む.
   * 端から矢印キーで出ると文字に戻り、空のまま離れると消える.
   */
  inlineMath(value) {
    const el = this.el;
    const mf = mathField(this.ml, value, 'math-field inline');
    const box = h('span', { class: 'inline-math', contenteditable: 'false' }, mf);
    mf.addEventListener('input', () => this.onInput(this.getValue()));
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
    if (this.keyboard) {
      mf.addEventListener('focusin', () => window.mathVirtualKeyboard?.show());
      mf.addEventListener('focusout', () => window.mathVirtualKeyboard?.hide());
    }
    mf.addEventListener('focusout', () => {
      if (box.isConnected && !mf.getValue(LATEX).trim()) {
        box.remove();
        this.updateEmpty();
        this.onInput(this.getValue());
      }
    });
    return box;
  }

  /** カーソル位置 (なければ末尾) に文中の数式欄を作り、template を入れる. 選択中の文字は数式に入れる */
  insertMath(template = '') {
    const el = this.el;
    const sel = getSelection();
    let range = sel.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0) : this.lastRange;
    if (!range || !el.contains(range.startContainer)) {
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
    }
    const selected = range.toString().replaceAll(ZWSP, '').trim();
    range.deleteContents();
    const box = this.inlineMath(selected);
    const mf = box.firstChild;
    range.insertNode(box);
    padFields(el);
    el.classList.remove('empty');
    focusField(mf);
    if (template) {
      if (selected) mf.executeCommand('selectAll');
      mf.executeCommand(['insert', template, INSERT_OPTS]);
    }
    this.onInput(this.getValue());
    return mf;
  }
}
