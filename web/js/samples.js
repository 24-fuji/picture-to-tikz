// デモ用のサンプル

import { createFigureDoc, createElement as E, freePoint } from './figure/model.js';
import { createGraphDoc, createSeries } from './graph/model.js';
import { createSolidDoc, createSolidElement as S, derivedVertexIndices } from './solid/model.js';

/** 図のサンプルを組み立てる. P(x, y, props) は点を作って id を返す (点は打たず、名前だけ) */
function figure(build) {
  const doc = createFigureDoc();
  const add = (el) => {
    doc.elements.push(el);
    return el.id;
  };
  const P = (x, y, props = {}) => add(freePoint(x, y, { dot: false, ...props }));
  build(add, P);
  return doc;
}

export const FIGURE_SAMPLES = [
  {
    id: 'pythagoras',
    label: '直角三角形 (三平方の定理)',
    build: () =>
      figure((add, P) => {
        const A = P(0, 0, { label: 'A' });
        const C = P(4, 0, { label: 'C' });
        const B = P(4, 3, { label: 'B' });
        add(E('polygon', { points: [A, C, B], edgeLabels: ['b', 'a', 'c'], style: { width: 'thick', fill: 'cyan', fillTint: 15 } }));
        add(E('angle', { a: A, o: C, b: B, kind: 'right', radius: 0.5 }));
        add(E('angle', { a: C, o: A, b: B, radius: 0.8, label: 'θ', style: { stroke: 'red', fill: 'red', fillTint: 20 } }));
        add(E('text', { x: 2, y: -1.3, text: 'a^2 + b^2 = c^2', size: 'large' }));
      }),
  },
  {
    id: 'tangent',
    label: '円と接線',
    build: () =>
      figure((add, P) => {
        // P を動かしても、接線は OP に垂直なまま
        const O = P(0, 0, { label: 'O', dot: true });
        const Pt = P(Math.SQRT2, Math.SQRT2, { label: 'P', dot: true });
        const circle = add(E('circle', { def: { kind: 'center', c: O, p: Pt }, style: { width: 'thick' } }));
        add(E('segment', { a: O, b: Pt, label: 'r', style: { dash: 'dashed' } }));
        const tangent = add(E('line', { def: { kind: 'tangent', circle, p: Pt, idx: 0 }, label: '\\ell', style: { stroke: 'blue', width: 'thick' } }));
        // 直角マーク用の、接線上の点 (名前なし)
        const Q = add(E('point', { def: { kind: 'on', obj: tangent, t: -1 }, dot: false }));
        add(E('angle', { a: O, o: Pt, b: Q, kind: 'right', radius: 0.45 }));
      }),
  },
  {
    id: 'vectors',
    label: 'ベクトルの和',
    build: () =>
      figure((add, P) => {
        const arrow = { arrow: '->', arrowHead: 'Stealth', width: 'thick' };
        const O = P(0, 0, { label: 'O', dot: true });
        const A = P(3, 1);
        const C = P(4, 3.5);
        const B = P(1, 2.5);
        add(E('polygon', { points: [O, A, C, B], style: { stroke: null, fill: 'orange', fillTint: 15 } }));
        add(E('segment', { a: A, b: C, style: { dash: 'dashed', stroke: 'gray' } }));
        add(E('segment', { a: B, b: C, style: { dash: 'dashed', stroke: 'gray' } }));
        add(E('segment', { a: O, b: A, label: '\\vec{a}', labelPos: 'below right', style: { ...arrow, stroke: 'blue' } }));
        add(E('segment', { a: O, b: B, label: '\\vec{b}', labelPos: 'left', style: { ...arrow, stroke: 'red' } }));
        add(E('segment', { a: O, b: C, label: '\\vec{a}+\\vec{b}', labelPos: 'above left', style: { ...arrow, width: 'very thick' } }));
      }),
  },
  {
    id: 'flow',
    label: '処理の流れ (日本語・矢印)',
    build: () =>
      figure((add, P) => {
        const box = (x, label, color) => {
          add(E('rect', { a: P(x, 0), b: P(x + 2.5, 1.2), rounded: 4, style: { width: 'thick', stroke: color, fill: color, fillTint: 15 } }));
          add(E('text', { x: x + 1.25, y: 0.6, text: label }));
        };
        const arrow = (x1, x2) => add(E('segment', { a: P(x1, 0.6), b: P(x2, 0.6), style: { arrow: '->', arrowHead: 'Stealth', width: 'thick' } }));
        box(0, '入力', 'blue');
        arrow(2.5, 3.5);
        box(3.5, '処理', 'green!60!black');
        arrow(6, 7);
        box(7, '出力', 'red');
        add(E('segment', { a: P(4.75, 0), b: P(4.75, -1.2), style: { dash: 'dashed', arrow: '->' } }));
        add(E('text', { x: 4.75, y: -1.5, text: 'ログ保存', size: 'small', pos: 'below' }));
      }),
  },
];

/**
 * 立体のサンプルを組み立てる. P(x, y, z, label) は点、solid(el, labels) は立体と頂点の点を作る
 * (labels は derivedVertexIndices の順の頂点の名前).
 */
function solidFigure(build) {
  const doc = createSolidDoc();
  const add = (el) => {
    doc.elements.push(el);
    return el.id;
  };
  const P = (x, y, z, label = '', props = {}) => add(S('point', { def: { kind: 'free', x, y, z }, label, dot: false, ...props }));
  const solid = (el, labels = []) => {
    add(el);
    const ids = derivedVertexIndices(el).map((k, i) => add(S('point', { def: { kind: 'vertex', solid: el.id, k }, label: labels[i] || '', dot: false })));
    return ids;
  };
  build(add, P, solid);
  return doc;
}

export const SOLID_SAMPLES = [
  {
    id: 'cube',
    label: '立方体と対角線',
    build: () =>
      solidFigure((add, P, solid) => {
        const A = P(2, 0, 0, 'A');
        const B = P(2, 2, 0, 'B');
        const [, , , , G] = solid(S('cube', { a: A, b: B, style: { width: 'thick' } }), ['C', 'D', 'E', 'F', 'G', 'H']);
        // 対角線 AG は立方体の中を通るので破線になる
        add(S('segment', { a: A, b: G, style: { stroke: 'red', width: 'thick' } }));
      }),
  },
  {
    id: 'section',
    label: '立方体の切り口',
    build: () =>
      solidFigure((add, P, solid) => {
        const A = P(2, 0, 0, 'A');
        const B = P(2, 2, 0, 'B');
        const [, D, E] = solid(S('cube', { a: A, b: B }), ['C', 'D', 'E', 'F', 'G', 'H']);
        add(S('polygon', { points: [B, D, E], style: { stroke: 'blue', fill: 'blue', fillTint: 30, fillOpacity: 0.5 } }));
      }),
  },
  {
    id: 'pyramid',
    label: '正四角錐と高さ',
    build: () =>
      solidFigure((add, P) => {
        const A = P(1.5, -1.5, 0, 'A');
        const B = P(1.5, 1.5, 0, 'B');
        const C = P(-1.5, 1.5, 0, 'C');
        const D = P(-1.5, -1.5, 0, 'D');
        const O = P(0, 0, 3, 'O');
        add(S('pyramid', { points: [A, B, C, D], apex: O, style: { width: 'thick' } }));
        // 底面の中心 H (AC の中点) と高さ OH
        const H = add(S('point', { def: { kind: 'mid', a: A, b: C }, label: 'H', dot: false }));
        add(S('segment', { a: O, b: H, label: 'h' }));
        add(S('angle', { a: O, o: H, b: A, radius: 0.3 }));
      }),
  },
  {
    id: 'round',
    label: '円柱と円錐',
    build: () =>
      solidFigure((add, P, solid) => {
        const O1 = P(0, -1.8, 0, 'O', { dot: true });
        solid(S('cylinder', { c: O1, r: 1, h: 2.5, style: { width: 'thick' } }));
        const O2 = P(0, 1.8, 0, "O'", { dot: true });
        solid(S('cone', { c: O2, r: 1, h: 2.5, style: { width: 'thick' } }), ['A']);
      }),
  },
  {
    id: 'sphere',
    label: '球と半径',
    build: () =>
      solidFigure((add, P) => {
        const O = P(0, 0, 0, 'O', { dot: true });
        const R = P(0, 2, 0, '');
        add(S('sphere', { c: O, r: 2, style: { width: 'thick' } }));
        add(S('segment', { a: O, b: R, label: 'r' }));
      }),
  },
];

export const GRAPH_SAMPLES = [
  {
    id: 'quadratic',
    label: '二次関数と面積',
    build() {
      const doc = createGraphDoc();
      Object.assign(doc.axis, { xmin: -2, xmax: 4, ymin: -3, ymax: 5, legend: 'south east' });
      doc.series.push(
        createSeries('area', doc, { expr: 'x^2 - 2x - 1', from: 0, to: 2, color: 'blue', opacity: 0.2 }),
        createSeries('function', doc, { expr: 'x^2 - 2x - 1', color: 'blue' }),
        createSeries('line', doc, { orient: 'v', value: 1, label: 'x = 1' }),
        createSeries('point', doc, { x: 1, y: -2, label: '(1, -2)', labelPos: 'below right', drop: false, color: 'red' }),
      );
      return doc;
    },
  },
  {
    id: 'trig',
    label: '三角関数',
    build() {
      const doc = createGraphDoc();
      Object.assign(doc.axis, { xmin: -7, xmax: 7, ymin: -1.8, ymax: 1.8, width: 12, height: 5, ytick: '1', legend: 'outer north east' });
      doc.series.push(
        createSeries('function', doc, { expr: 'sin(x)', legend: 'auto', color: 'blue' }),
        createSeries('function', doc, { expr: 'cos(x)', legend: 'auto', color: 'red', dash: 'dashed' }),
      );
      return doc;
    },
  },
  {
    id: 'inverse',
    label: '反比例と漸近線',
    build() {
      const doc = createGraphDoc();
      Object.assign(doc.axis, { xmin: -5, xmax: 5, ymin: -5, ymax: 5, equal: true, legend: 'north east' });
      doc.series.push(
        createSeries('function', doc, { expr: '2/x', restrict: true, samples: 201, legend: 'auto', color: 'blue' }),
        createSeries('point', doc, { x: 1, y: 2, label: 'P', drop: true }),
      );
      return doc;
    },
  },
  {
    id: 'experiment',
    label: '実験データ (日本語ラベル)',
    build() {
      const doc = createGraphDoc();
      Object.assign(doc.axis, {
        xmin: 0, xmax: 6, ymin: 0, ymax: 30, lines: 'box', xlabel: '時間 t [s]', ylabel: '距離 d [m]',
        width: 9, height: 6.5, legend: 'north west', origin: false,
      });
      doc.series.push(
        createSeries('data', doc, {
          points: [P(0.5, 2.1), P(1, 4.8), P(2, 10.3), P(3, 14.6), P(4, 20.4), P(5, 24.8)],
          mode: 'markers', mark: 'o', color: 'black', legend: '測定値',
        }),
        createSeries('function', doc, { expr: '4.98x', from: 0, to: 6, legend: '近似直線 $d = 4.98t$', color: 'red', width: 'semithick' }),
      );
      return doc;
    },
  },
];

