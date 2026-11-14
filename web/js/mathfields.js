// プロパティパネル用の、数式を見たまま入力する欄 (TeX の書き方を知らなくても使える)
//
// mathTextField: ラベルや文字. 普通の文字と、Σ ボタン (Alt+=) で入れる数式の枠をまぜて書く
// exprField: グラフの式. 分数やルートを見たまま入力し、グラフの式 (2x^2 - 3x + 1 など) に変換する

import { h } from './util.js';
import { RichText, loadMathLive, mathField } from './richtext.js';
import { ICONS } from './icons.js';
import { latexToExpr, exprToLatex, analyze } from './graph/expr.js';

let seq = 0;
const nextKey = () => `mf${++seq}`;

/**
 * 文字と数式をまぜて書く 1 行の欄. 値は「文字 + $...$ (数式の部分)」.
 * 数式の枠にいる間は、記号を選べるキーボードを画面下に出す.
 */
export function mathTextField(binder, { get, set, placeholder = '', className = '' }) {
  const key = nextKey();
  const wrap = h('span', { class: `mtf ${className}` });
  let rich = null;
  const insert = h('button', {
    type: 'button',
    class: 'mtf-btn',
    title: '数式を入れる (Alt+=)\n分数・ルート・上付き文字・ギリシャ文字などを見たまま入力できます',
    'aria-label': '数式を入れる',
    innerHTML: ICONS.math,
    // ボタンを押しても欄のカーソル位置を保つ
    onmousedown: (e) => e.preventDefault(),
    onclick: () => rich?.insertMath(''),
  });
  wrap.append(insert);
  binder.add(wrap, () => {
    if (!rich || rich.hasFocus()) return;
    const v = get(binder.store.state) ?? '';
    if (v !== rich.getValue()) rich.setValue(v);
  });
  loadMathLive().then((ml) => {
    rich = new RichText(ml, {
      className: 'mtf-input',
      placeholder,
      multiline: false,
      keyboard: true,
      onInput: (v) => binder.set((st) => set(st, v), key),
    });
    rich.setValue(get(binder.store.state) ?? '');
    wrap.prepend(rich.el);
  });
  // ダブルクリックでラベルを編集するときなどに、外から入力欄へ移れるように
  wrap.focus = () => rich?.el.focus();
  return wrap;
}

/**
 * グラフの式の欄 (数式欄 1 つ). 値はグラフの式の文字列. 書けない形ならその理由を下に出す.
 */
export function exprField(binder, { get, set, vars = ['x'] }) {
  const key = nextKey();
  const wrap = h('span', { class: 'expr-field' });
  const msg = h('div', { class: 'expr-msg' });
  let mf = null;
  let shown = null; // 欄に出している式 (自分で入力した値で欄を作り直さないように)
  const show = (src) => {
    const r = analyze(src, vars);
    msg.classList.toggle('error', !r.ok);
    msg.textContent = r.ok ? '' : `⚠ ${r.error}`;
  };
  binder.add(wrap, () => {
    const src = get(binder.store.state) ?? '';
    show(src);
    if (!mf || src === shown || wrap.contains(document.activeElement)) return;
    shown = src;
    mf.value = exprToLatex(src, vars);
  });
  loadMathLive().then((ml) => {
    const src = get(binder.store.state) ?? '';
    shown = src;
    mf = mathField(ml, exprToLatex(src, vars), 'math-field expr');
    mf.addEventListener('focusin', () => window.mathVirtualKeyboard?.show());
    mf.addEventListener('focusout', () => window.mathVirtualKeyboard?.hide());
    mf.addEventListener('input', () => {
      let expr;
      try {
        expr = latexToExpr(mf.getValue('latex'));
      } catch (err) {
        msg.classList.add('error');
        msg.textContent = `⚠ ${err.message}`;
        return;
      }
      shown = expr;
      binder.set((st) => set(st, expr), key);
    });
    wrap.prepend(mf);
  });
  return h('span', { class: 'expr-wrap' }, wrap, msg);
}

