// デモ用のサンプル

import { createFigureDoc, createElement as E } from './figure/model.js';
import { createGraphDoc, createSeries } from './graph/model.js';
import { createMathDoc, createBlock } from './math/model.js';

const P = (x, y) => ({ x, y });

export const FIGURE_SAMPLES = [
  {
    id: 'pythagoras',
    label: '直角三角形 (三平方の定理)',
    build() {
      const doc = createFigureDoc();
      doc.elements.push(
        E('polygon', {
          points: [P(0, 0), P(4, 0), P(4, 3)],
          vertexLabels: ['A', 'C', 'B'],
          edgeLabels: ['b', 'a', 'c'],
          style: { width: 'thick', fill: 'cyan', fillTint: 15 },
        }),
        E('angle', { a: P(0, 0), o: P(4, 0), b: P(4, 3), kind: 'right', radius: 0.5 }),
        E('angle', { a: P(4, 0), o: P(0, 0), b: P(4, 3), radius: 0.8, label: 'θ', style: { stroke: 'red', fill: 'red', fillTint: 20 } }),
        E('text', { x: 2, y: -1.3, text: 'a^2 + b^2 = c^2', size: 'large' }),
      );
      return doc;
    },
  },
  {
    id: 'tangent',
    label: '円と接線',
    build() {
      const doc = createFigureDoc();
      const r = 2;
      const t = Math.PI / 4;
      const px = r * Math.cos(t);
      const py = r * Math.sin(t);
      doc.elements.push(
        E('circle', { c: P(0, 0), r, style: { width: 'thick' } }),
        E('segment', { p1: P(0, 0), p2: P(px, py), label: 'r', style: { dash: 'dashed' } }),
        E('segment', { p1: P(px - 2 * Math.sin(t), py + 2 * Math.cos(t)), p2: P(px + 2 * Math.sin(t), py - 2 * Math.cos(t)), label: '\\ell', labelPos: 'right', style: { stroke: 'blue', width: 'thick' } }),
        E('angle', { a: P(0, 0), o: P(px, py), b: P(px + Math.sin(t), py - Math.cos(t)), kind: 'right', radius: 0.45 }),
        E('point', { x: 0, y: 0, label: 'O', labelPos: 'below left' }),
        E('point', { x: px, y: py, label: 'P', labelPos: 'above right' }),
      );
      return doc;
    },
  },
  {
    id: 'vectors',
    label: 'ベクトルの和',
    build() {
      const doc = createFigureDoc();
      const arrow = { arrow: '->', arrowHead: 'Stealth', width: 'thick' };
      doc.elements.push(
        E('polygon', { points: [P(0, 0), P(3, 1), P(4, 3.5), P(1, 2.5)], closed: true, style: { stroke: null, fill: 'orange', fillTint: 15 } }),
        E('segment', { p1: P(3, 1), p2: P(4, 3.5), style: { dash: 'dashed', stroke: 'gray' } }),
        E('segment', { p1: P(1, 2.5), p2: P(4, 3.5), style: { dash: 'dashed', stroke: 'gray' } }),
        E('segment', { p1: P(0, 0), p2: P(3, 1), label: '\\vec{a}', labelPos: 'below right', style: { ...arrow, stroke: 'blue' } }),
        E('segment', { p1: P(0, 0), p2: P(1, 2.5), label: '\\vec{b}', labelPos: 'left', style: { ...arrow, stroke: 'red' } }),
        E('segment', { p1: P(0, 0), p2: P(4, 3.5), label: '\\vec{a}+\\vec{b}', labelPos: 'above left', sloped: false, style: { ...arrow, width: 'very thick' } }),
        E('point', { x: 0, y: 0, label: 'O', labelPos: 'below left' }),
      );
      return doc;
    },
  },
  {
    id: 'flow',
    label: '処理の流れ (日本語・矢印)',
    build() {
      const doc = createFigureDoc();
      doc.settings.showAxes = false;
      const box = (x, label, color) => [
        E('rect', { p1: P(x, 0), p2: P(x + 2.5, 1.2), rounded: 4, style: { width: 'thick', stroke: color, fill: color, fillTint: 15 } }),
        E('text', { x: x + 1.25, y: 0.6, text: label }),
      ];
      const arrow = (x1, x2) => E('segment', { p1: P(x1, 0.6), p2: P(x2, 0.6), style: { arrow: '->', arrowHead: 'Stealth', width: 'thick' } });
      doc.elements.push(
        ...box(0, '入力', 'blue'),
        arrow(2.5, 3.5),
        ...box(3.5, '処理', 'green!60!black'),
        arrow(6, 7),
        ...box(7, '出力', 'red'),
        E('segment', { p1: P(4.75, 0), p2: P(4.75, -1.2), style: { dash: 'dashed', arrow: '->' } }),
        E('text', { x: 4.75, y: -1.5, text: 'ログ保存', size: 'small', pos: 'below' }),
      );
      return doc;
    },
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
      Object.assign(doc.axis, { xmin: -5, xmax: 5, ymin: -5, ymax: 5, equal: true, legend: 'north east', grid: 'none' });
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
        xmin: 0, xmax: 6, ymin: 0, ymax: 30, lines: 'box', grid: 'major', xlabel: '時間 t [s]', ylabel: '距離 d [m]',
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

const B = createBlock;

export const MATH_SAMPLES = [
  {
    id: 'quadratic',
    label: '二次方程式の解の公式',
    build() {
      const doc = createMathDoc();
      doc.blocks.push(
        B('text', 'The solutions of the quadratic equation $ax^2 + bx + c = 0$ ($a \\neq 0$) are given by'),
        B('display', 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}'),
        B('text', 'where $D = b^2 - 4ac$ is the discriminant: two real roots if $D > 0$, a double root if $D = 0$.'),
      );
      return doc;
    },
  },
  {
    id: 'align',
    label: '式の展開 (複数行)',
    build() {
      const doc = createMathDoc();
      doc.blocks.push(
        B('text', 'Expand $(x+1)^2$ and complete the square:'),
        B('align', 'f(x) &= (x+1)^2 \\\\\n&= x^2 + 2x + 1 \\\\\n&\\geq 0'),
        B('equation', '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}'),
      );
      return doc;
    },
  },
];
