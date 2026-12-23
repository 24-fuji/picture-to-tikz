// グラフモードの文書定義と、プレビュー用の計算 (DOM 非依存)

import { uid } from '../util.js';
import { analyze, parseExpr, toTeX } from './expr.js';
import { isMonochrome } from '../tex.js';

export const SERIES_TYPES = {
  function: { label: '関数 y = f(x)', short: '関数', icon: 'func' },
  parametric: { label: '媒介変数 (x(t), y(t))', short: '媒介変数', icon: 'param' },
  data: { label: 'データ点', short: 'データ', icon: 'data' },
  area: { label: '面積 (塗りつぶし)', short: '面積', icon: 'area' },
  point: { label: '点・注記', short: '点', icon: 'annot' },
  line: { label: '補助線 (x = a / y = b)', short: '補助線', icon: 'vline' },
};

/** 白黒で印刷する前提なので、線は黒で描き、2 本目からは線種で区別する */
export const SERIES_DASHES = ['solid', 'dashed', 'dotted', 'dash dot', 'densely dashed', 'loosely dotted'];

export const MARKS = [
  { value: '*', label: '● 塗り丸' },
  { value: 'o', label: '○ 白丸' },
  { value: 'square*', label: '■ 四角' },
  { value: 'triangle*', label: '▲ 三角' },
  { value: 'x', label: '× バツ' },
  { value: '+', label: '+ プラス' },
];

export function createGraphDoc() {
  return {
    axis: {
      xmin: -4,
      xmax: 4,
      ymin: -3,
      ymax: 5,
      lines: 'middle',
      xlabel: 'x',
      ylabel: 'y',
      title: '',
      xtick: '',
      ytick: '',
      tickLabels: false,
      width: 7,
      height: 6,
      equal: false,
      legend: 'north west',
      origin: true,
    },
    series: [],
    monochrome: true,
    ownLabels: true,
  };
}

/**
 * 白黒にする前に作ったグラフを、1 回だけ白黒にする.
 * 色で区別していた線は黒にし、実線どうしが重なる場合は線種で区別する.
 */
export function monochromeGraph(doc) {
  if (doc.monochrome) return doc;
  const used = new Set();
  for (const s of doc.series) {
    const colored = !isMonochrome(s.color);
    if (colored) s.color = 'black';
    if (!['function', 'parametric', 'data'].includes(s.type)) continue;
    if (colored && used.has(s.dash)) s.dash = SERIES_DASHES.find((d) => !used.has(d)) ?? s.dash;
    used.add(s.dash);
  }
  doc.monochrome = true;
  return doc;
}

/** 関数の式を、ラベルに書く形 ($y = x^{2}$ など) にする. 解釈できない式なら '' */
export function exprLabel(expr) {
  try {
    return `$y = ${toTeX(parseExpr(expr, ['x']))}$`;
  } catch {
    return '';
  }
}

/**
 * ラベルが式に連動していた版のグラフを、1 回だけ直す.
 * 連動 (legend: 'auto') は、そのときの式を書いたラベルにする (見た目は変わらず、以後は式と別々になる)
 */
export function separateLabels(doc) {
  if (doc.ownLabels) return doc;
  for (const s of doc.series) {
    const text = (s.legend || '').trim();
    s.legend = text !== 'auto' ? text : s.type === 'function' ? exprLabel(s.expr) : '';
  }
  doc.ownLabels = true;
  return doc;
}

export function createSeries(type, doc, props = {}) {
  const lines = doc ? doc.series.filter((s) => ['function', 'parametric', 'data'].includes(s.type)).length : 0;
  const ax = doc?.axis || createGraphDoc().axis;
  const base = { id: uid('s'), type, visible: true, color: 'black', width: 'thick', dash: SERIES_DASHES[lines % SERIES_DASHES.length], legend: '' };
  const defaults = {
    function: { expr: 'x^2', from: null, to: null, samples: 100, restrict: false },
    parametric: { xexpr: 'cos(t)', yexpr: 'sin(t)', tmin: '0', tmax: '2pi', samples: 100 },
    data: {
      points: [{ x: -2, y: 1 }, { x: -1, y: 2 }, { x: 0, y: 1.5 }, { x: 1, y: 3 }, { x: 2, y: 2.5 }],
      mode: 'both',
      mark: '*',
      smooth: false,
    },
    area: { expr: 'x^2', from: 0, to: 1, samples: 50, opacity: 0.15, width: 'thin', dash: 'solid' },
    point: { x: 1, y: 1, label: '', labelPos: 'above right', hollow: false, drop: true, width: 'thin', dash: 'solid' },
    line: { orient: 'v', value: 1, label: '', dash: 'dashed', width: 'thin' },
  }[type];
  if (type === 'area') {
    const fn = doc?.series.find((s) => s.type === 'function');
    if (fn) Object.assign(defaults, { expr: fn.expr, color: fn.color });
  }
  if (type === 'point') Object.assign(defaults, { x: (ax.xmin + ax.xmax) / 4, y: (ax.ymin + ax.ymax) / 4 });
  return { ...base, ...defaults, ...props };
}

export function ticks(min, max, step) {
  const out = [];
  if (!(step > 0)) return out;
  const start = Math.ceil(min / step - 1e-9) * step;
  for (let v = start; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : +v.toFixed(10));
  return out;
}

/** 1cm あたりの pt */
const PT_PER_CM = 28.4528;

/**
 * 目盛り間隔. 指定がなければ pgfplots と同じ規則で決める
 * (pgfplotsticks.code.tex: 目盛り数 = max(4, ⌊軸の長さ / 35pt⌋ + 1)、間隔の仮数を 1, 2, 5 に丸める).
 * 出力には必ずこの間隔を書くので、画面と TeX で目盛りは同じになる
 */
export function tickStep(axis, which) {
  const explicit = parseFloat(axis[which === 'x' ? 'xtick' : 'ytick']);
  if (explicit > 0) return explicit;
  const range = Math.abs(which === 'x' ? axis.xmax - axis.xmin : axis.ymax - axis.ymin) || 1;
  const box = axisBox(axis);
  const lengthPt = which === 'x' ? box.w : box.h;
  const count = Math.max(4, Math.trunc(lengthPt / 35) + 1);
  const raw = range / (count - 1);
  const exp = Math.floor(Math.log10(raw));
  const m = raw / 10 ** exp;
  const nice = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10;
  return nice * 10 ** exp;
}

/** 値を動かすときの刻み (目盛り 1 → 0.5, 2 → 0.5, 5 → 1). 点のドラッグの吸着と、表示範囲の増減に使う */
export function snapStep(axis, which) {
  const t = tickStep(axis, which);
  return t / ({ 1: 2, 2: 4, 5: 5 }[Math.round(t / 10 ** Math.floor(Math.log10(t)))] || 2);
}

/** 表示範囲の端の値の刻み. 動かしても、出力の数値が半端にならないようにする */
const rangeGrid = (axis, which) => snapStep(axis, which) / 5;
const toGrid = (v, grid) => +(Math.round(v / grid) * grid).toFixed(6);

/** 表示範囲を (dx, dy) だけずらした範囲 (広さは変えない) */
export function panRange(axis, dx, dy) {
  const x = toGrid(dx, rangeGrid(axis, 'x'));
  const y = toGrid(dy, rangeGrid(axis, 'y'));
  const move = (v, d) => +(v + d).toFixed(6);
  return { xmin: move(axis.xmin, x), xmax: move(axis.xmax, x), ymin: move(axis.ymin, y), ymax: move(axis.ymax, y) };
}

/** 点 at を動かさずに、表示範囲の広さを k 倍にした範囲 (丸めない). 狭すぎ・広すぎになるときは null */
export function zoomRange(range, k, at) {
  const f = (v, c) => c + (v - c) * k;
  const out = { xmin: f(range.xmin, at.x), xmax: f(range.xmax, at.x), ymin: f(range.ymin, at.y), ymax: f(range.ymax, at.y) };
  const sizes = [out.xmax - out.xmin, out.ymax - out.ymin];
  return sizes.every((v) => v >= 0.5 && v <= 10000) ? out : null;
}

/** 表示範囲の端を、広さに合う刻みに丸める */
export function roundRange(axis, range) {
  const a = { ...axis, ...range };
  const [gx, gy] = [rangeGrid(a, 'x'), rangeGrid(a, 'y')];
  return { xmin: toGrid(a.xmin, gx), xmax: toGrid(a.xmax, gx), ymin: toGrid(a.ymin, gy), ymax: toGrid(a.ymax, gy) };
}

/**
 * 軸の枠の大きさ (pt). 出力は scale only axis なので、枠がちょうど width × height になる.
 * 縦横の目盛りをそろえる (axis equal image) ときは、1 目盛りの長さを短い方に合わせて枠を縮める
 */
export function axisBox(axis) {
  let w = Math.max(0.5, Number(axis.width) || 8) * PT_PER_CM;
  let h = Math.max(0.5, Number(axis.height) || 7) * PT_PER_CM;
  if (axis.equal) {
    const xr = Math.abs(axis.xmax - axis.xmin) || 1;
    const yr = Math.abs(axis.ymax - axis.ymin) || 1;
    const u = Math.min(w / xr, h / yr);
    w = xr * u;
    h = yr * u;
  }
  return { w, h };
}

/** 軸が交わる位置 (axis lines=middle): 0 を範囲内に収めた値 */
export function axisCrossing(axis) {
  const c = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return { x: c(0, axis.xmin, axis.xmax), y: c(0, axis.ymin, axis.ymax) };
}

/**
 * 目盛りの数字 (TeX). 出力の tick label style (fixed, 小数 4 桁まで, 桁区切りなし) と同じ書き方
 */
export function tickLabel(v) {
  let t = (Math.round(v * 1e4) / 1e4).toFixed(4).replace(/\.?0+$/, '');
  if (t === '-0') t = '0';
  return `$${t}$`;
}

/** restrict y to domain の範囲 (表示範囲より少し広め) */
export function restrictRange(axis) {
  const pad = (axis.ymax - axis.ymin) * 0.5;
  return [axis.ymin - pad, axis.ymax + pad];
}

/**
 * 関数を pgfplots と同じ方法 (等間隔 samples 点) で評価する.
 * 途切れる箇所 (定義域外・restrict の範囲外) で分割した折れ線の配列を返す.
 */
export function sampleSeries(series, axis) {
  const runs = [];
  let cur = [];
  const flush = () => {
    if (cur.length) runs.push(cur);
    cur = [];
  };
  const [rlo, rhi] = series.restrict ? restrictRange(axis) : [-Infinity, Infinity];
  const push = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || y < rlo || y > rhi) flush();
    else cur.push({ x, y });
  };
  if (series.type === 'function' || series.type === 'area') {
    const res = analyze(series.expr, ['x']);
    if (!res.ok) return { runs: [], error: res.error };
    const a = series.from ?? axis.xmin;
    const b = series.to ?? axis.xmax;
    const n = Math.max(2, Math.min(2000, Math.round(series.samples) || 100));
    for (let i = 0; i < n; i++) {
      const x = a + ((b - a) * i) / (n - 1);
      push(x, res.fn({ x }));
    }
  } else if (series.type === 'parametric') {
    const rx = analyze(series.xexpr, ['t']);
    const ry = analyze(series.yexpr, ['t']);
    const r0 = analyze(String(series.tmin), []);
    const r1 = analyze(String(series.tmax), []);
    const bad = [rx, ry, r0, r1].find((r) => !r.ok);
    if (bad) return { runs: [], error: bad.error };
    const t0 = r0.fn({});
    const t1 = r1.fn({});
    const n = Math.max(2, Math.min(2000, Math.round(series.samples) || 100));
    for (let i = 0; i < n; i++) {
      const t = t0 + ((t1 - t0) * i) / (n - 1);
      push(rx.fn({ t }), ry.fn({ t }));
    }
  }
  flush();
  return { runs, error: null };
}
