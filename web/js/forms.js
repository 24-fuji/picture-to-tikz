// プロパティパネル用のフォーム部品. 入力値とモデルを双方向に結び付ける

import { h } from './util.js';
import { PALETTE, cssColor } from './tex.js';
import { scrubbable } from './scrub.js';

/**
 * 入力欄とモデルの対応を保持し、モデル側の変更 (ドラッグなど) を
 * フォーカスされていない入力欄へ反映する.
 */
export class Binder {
  constructor(store) {
    this.store = store;
    this.bindings = [];
  }

  reset() {
    this.bindings = [];
  }

  add(input, sync) {
    this.bindings.push({ input, sync });
    sync();
  }

  refresh() {
    for (const b of this.bindings) {
      if (!b.input.isConnected) continue;
      // 入力中の欄は上書きしない (カーソル位置が飛ぶため)
      const typing = document.activeElement === b.input && (b.input.tagName === 'TEXTAREA' || ['text', 'number'].includes(b.input.type));
      if (!typing) b.sync();
    }
  }

  /** モデルの変更. key が同じ連続変更は履歴上 1 回にまとめる */
  set(mutator, key) {
    this.store.update(mutator, { key, reason: 'form' });
  }
}

let fieldSeq = 0;
export const nextKey = () => `f${++fieldSeq}`;

export function row(label, control, { hint, wide } = {}) {
  return h(
    'div',
    { class: `row${wide ? ' row-wide' : ''}` },
    h('span', { class: 'row-label' }, label),
    h('span', { class: 'row-control' }, control),
    hint ? h('span', { class: 'row-hint' }, hint) : null,
  );
}

const SECTION_KEY = 'picture-to-tikz:sections';
const openSections = (() => {
  try {
    return JSON.parse(localStorage.getItem(SECTION_KEY) || '{}');
  } catch {
    return {};
  }
})();

/**
 * 設定のまとまり. 見出しがあれば押して開閉でき、既定は閉じている.
 * 開いたまとまりは (見出しごとに) 覚えておき、次も開いた状態で出す.
 */
export function section(title, ...children) {
  if (!title) return h('section', { class: 'panel-section' }, ...children);
  const box = h('details', { class: 'panel-section', open: !!openSections[title] }, h('summary', null, title), ...children);
  box.addEventListener('toggle', () => {
    openSections[title] = box.open;
    try {
      localStorage.setItem(SECTION_KEY, JSON.stringify(openSections));
    } catch {
      // 保存できなくても開閉はできる
    }
  });
  return box;
}

/** 数値の欄. ドラッグ・ホイールでも増減できる (scrub は scrubbable の設定) */
export function numberField(binder, { get, set, step = 0.1, min, max, width, scrub }) {
  let key = nextKey();
  const input = h('input', { type: 'number', step, min, max, class: 'num', style: width ? { width } : null });
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    if (Number.isFinite(v)) binder.set((st) => set(st, v), key);
  });
  binder.add(input, () => {
    const v = get(binder.store.state);
    input.value = v === undefined || v === null || v === '' ? '' : String(+Number(v).toFixed(3));
  });
  input.addEventListener('scrubstart', () => {
    key = nextKey();
  });
  return scrubbable(input, scrub);
}

export function textField(binder, { get, set, placeholder, className = 'txt' }) {
  const key = nextKey();
  const input = h('input', { type: 'text', placeholder, class: className, spellcheck: false });
  input.addEventListener('input', () => binder.set((st) => set(st, input.value), key));
  binder.add(input, () => {
    input.value = get(binder.store.state) ?? '';
  });
  return input;
}

export function selectField(binder, { get, set, options }) {
  const select = h(
    'select',
    null,
    options.map((o) => h('option', { value: o.value }, o.label ?? o.value)),
  );
  select.addEventListener('change', () => binder.set((st) => set(st, select.value)));
  binder.add(select, () => {
    select.value = get(binder.store.state);
  });
  return select;
}

export function checkField(binder, { get, set, label }) {
  const input = h('input', { type: 'checkbox' });
  input.addEventListener('change', () => binder.set((st) => set(st, input.checked)));
  binder.add(input, () => {
    input.checked = !!get(binder.store.state);
  });
  return label ? h('span', { class: 'check' }, input, h('span', null, label)) : input;
}

export function rangeField(binder, { get, set, min = 0, max = 100, step = 1, format = (v) => v }) {
  const key = nextKey();
  const input = h('input', { type: 'range', min, max, step });
  const out = h('span', { class: 'range-value' });
  input.addEventListener('input', () => {
    out.textContent = format(Number(input.value));
    binder.set((st) => set(st, Number(input.value)), key);
  });
  const wrap = h('span', { class: 'range' }, input, out);
  binder.add(wrap, () => {
    const v = get(binder.store.state);
    input.value = v;
    out.textContent = format(Number(v));
  });
  return wrap;
}

/** パレット + 任意色 + なし を選べる色選択 */
export function colorField(binder, { get, set, allowNone = false, noneLabel = 'なし' }) {
  const swatches = [];
  const wrap = h('span', { class: 'swatches' });
  const pick = (value) => binder.set((st) => set(st, value));
  if (allowNone) {
    const none = h('button', { type: 'button', class: 'swatch swatch-none', title: noneLabel, onclick: () => pick(null) });
    swatches.push({ el: none, value: null });
    wrap.append(none);
  }
  for (const c of PALETTE) {
    const b = h('button', {
      type: 'button',
      class: 'swatch',
      title: c.label,
      style: { background: cssColor(c.value) },
      onclick: () => pick(c.value),
    });
    swatches.push({ el: b, value: c.value });
    wrap.append(b);
  }
  const custom = h('input', { type: 'color', class: 'swatch-custom', title: '好きな色を選ぶ' });
  custom.addEventListener('input', () => binder.set((st) => set(st, custom.value.toLowerCase()), 'color-custom'));
  wrap.append(custom);
  binder.add(wrap, () => {
    const v = get(binder.store.state) ?? null;
    for (const sw of swatches) sw.el.classList.toggle('active', sw.value === v);
    custom.classList.toggle('active', typeof v === 'string' && v.startsWith('#'));
    if (typeof v === 'string' && v.startsWith('#')) custom.value = v;
  });
  return wrap;
}

export function buttonRow(...buttons) {
  return h('div', { class: 'button-row' }, ...buttons);
}

export function button(label, onclick, { title, kind = '', icon } = {}) {
  return h('button', { type: 'button', class: `btn ${kind}`, title, onclick }, icon ? h('span', { class: 'icon', innerHTML: icon }) : null, label);
}
