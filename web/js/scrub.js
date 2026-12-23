// 数値の欄を CAD や Blender のように、左右のドラッグとホイールで増減できるようにする.
// 操作はクリック・カーソルの移動・ホイールだけにする (Shift・Ctrl・Alt との組み合わせは作らない).
// 動かさずにクリックしたときは、今までどおり文字で入力できる

import { clamp } from './util.js';

/** 1 刻みぶんのドラッグ量 (px) と、ドラッグとみなす最小の動き (px) */
const PX_PER_STEP = 6;
const DRAG_START = 3;
/** 欄の右端の増減ボタン (ブラウザ標準) の幅. ここから始めた操作はボタンに任せる */
const SPINNER_WIDTH = 18;
/** ホイールの操作がこの時間 (ms) 途切れたら、次は別の操作とみなす */
const WHEEL_GAP = 300;
/** タッチパッドなどの細かいスクロールで 1 刻みにする量 (px) */
const WHEEL_PX = 40;
/** ホイール 1 目盛りで変わる量 (欄の step がこれより細かければ step) */
const WHEEL_STEP = 0.1;

export const SCRUB_HINT = '左右にドラッグ、またはホイールで増減。クリックで入力';

/** start から count 刻み動かした値. 範囲に収め、小数の誤差を丸める */
export function scrubValue(start, count, step, { min = -Infinity, max = Infinity } = {}) {
  return +clamp(start + Math.round(count) * step, min, Math.max(min, max)).toFixed(3);
}

/** ホイールの 1 イベントが何刻みか (上に回すと増える). マウスのホイールは 1 目盛りで 1 刻み */
export function wheelSteps(e) {
  const px = e.deltaMode === 0 ? e.deltaY : e.deltaY * 33;
  if (Math.abs(px) < 50) return -px / WHEEL_PX;
  return -Math.sign(px) * Math.max(1, Math.round(Math.abs(px) / 100));
}

// ホイールの操作が始まった場所. パネルのスクロール中にポインタの下へ来た欄の値を変えないため
let wheelOrigin = null;
let wheelTime = -Infinity;
if (typeof window !== 'undefined') {
  window.addEventListener('wheel', (e) => {
    if (e.timeStamp - wheelTime > WHEEL_GAP) wheelOrigin = e.target;
    wheelTime = e.timeStamp;
  }, { capture: true, passive: true });
}

/**
 * input[type=number] をドラッグ・ホイールで動かせるようにする. 値を変えるたびに input イベントを出す.
 * ドラッグの始まりには scrubstart イベントを出す (元に戻す単位をドラッグごとに分けるため).
 * step: ドラッグの 1 刻みの大きさ (省略時は欄の step) / wheelStep: ホイールの 1 目盛りの大きさ (数値. 整数の欄だけ指定する)
 * limits: 動かせる範囲 { min, max } (省略時は欄の min, max). 引数は 1 刻みの大きさ
 * initial: 空欄のときの始まりの値. step・limits・initial は操作のたびに呼ぶ関数
 */
export function scrubbable(input, { step, wheelStep, limits, initial } = {}) {
  input.classList.add('scrub');
  input.title = SCRUB_HINT;

  const num = (v, fallback) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback);
  const current = () => num(input.value, initial?.() ?? 0);
  const stepSize = () => step?.() ?? num(input.step, 1);
  const apply = (start, count, size) => {
    const range = { min: num(input.min, -Infinity), max: num(input.max, Infinity), ...limits?.(size) };
    const v = String(scrubValue(start, count, size, range));
    if (v === input.value) return;
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  let drag = null;
  input.addEventListener('pointerdown', (e) => {
    // 文字の入力中は、ドラッグで文字を選択できるようにしておく
    if (e.button !== 0 || document.activeElement === input || e.offsetX > input.clientWidth - SPINNER_WIDTH) return;
    drag = { id: e.pointerId, x0: e.clientX, x: e.clientX, count: 0, moved: false };
    input.setPointerCapture(e.pointerId);
  });
  // 押しただけでは入力状態にしない (離したときに、動いていなければ入力状態にする)
  input.addEventListener('mousedown', (e) => {
    if (drag) e.preventDefault();
  });
  input.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) {
      if (Math.abs(e.clientX - drag.x0) < DRAG_START) return;
      Object.assign(drag, { moved: true, start: current(), step: stepSize() });
      document.activeElement?.blur?.();
      input.dispatchEvent(new Event('scrubstart'));
    }
    drag.count += (e.clientX - drag.x) / PX_PER_STEP;
    drag.x = e.clientX;
    apply(drag.start, drag.count, drag.step);
  });
  input.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved } = drag;
    drag = null;
    if (moved) return;
    input.focus();
    input.select();
  });
  input.addEventListener('pointercancel', () => {
    drag = null;
  });

  let rest = 0;
  let lastWheel = -Infinity;
  input.addEventListener('wheel', (e) => {
    // Ctrl + ホイールはブラウザの拡大縮小. 横スクロールやパネルのスクロールの続きも何もしない
    if (e.ctrlKey || !e.deltaY || wheelOrigin !== input) {
      // 入力中の欄はブラウザ自身もホイールで値を変えるので、入力を終えて防ぐ
      if (e.deltaY) input.blur();
      return;
    }
    e.preventDefault();
    if (e.timeStamp - lastWheel > WHEEL_GAP) rest = 0;
    lastWheel = e.timeStamp;
    rest += wheelSteps(e);
    const whole = Math.trunc(rest);
    if (!whole) return;
    rest -= whole;
    apply(current(), whole, wheelStep ?? Math.min(WHEEL_STEP, num(input.step, WHEEL_STEP)));
  }, { passive: false });
  return input;
}
