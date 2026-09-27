// 変換ロジックの単体テスト (DOM 不要): node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

import { detectTextMode, labelToTeX, evalColor, ColorRegistry, directionToPosition } from '../web/js/tex.js';
import { parseExpr, toPgf, toTeX, compileJS, analyze } from '../web/js/graph/expr.js';
import { createFigureDoc, createElement, vertexLabelPosition, edgeLabelPosition, angleGeometry } from '../web/js/figure/model.js';
import { generateFigure } from '../web/js/figure/tikz.js';
import { createGraphDoc, createSeries, tickStep } from '../web/js/graph/model.js';
import { generateGraph } from '../web/js/graph/pgfplots.js';

test('文字の自動判定: 数式か文章か', () => {
  for (const s of ['A', 'x', '3', '12.5', 'x^2', 'a+b', "P'", '\\theta', 'θ', '60°', '∠ABC', 'AB', '(1, 2)']) {
    assert.equal(detectTextMode(s), 'math', s);
  }
  for (const s of ['日本語', '三平方の定理', 'Hello', 'start point', 'x軸']) {
    assert.equal(detectTextMode(s), 'text', s);
  }
  assert.equal(detectTextMode('面積 $S$'), 'raw');
});

test('ラベルの TeX 変換', () => {
  assert.equal(labelToTeX('x^2'), '$x^2$');
  assert.equal(labelToTeX('θ'), '$\\theta$');
  assert.equal(labelToTeX('60°'), '$60^\\circ$');
  assert.equal(labelToTeX('100% & #1', 'text'), '100\\% \\& \\#1');
  assert.equal(labelToTeX('a_1', 'text'), 'a\\_1');
  assert.equal(labelToTeX('  '), '');
});

test('xcolor の色式の評価', () => {
  assert.deepEqual(evalColor('blue'), [0, 0, 1]);
  assert.deepEqual(evalColor('blue!50').map((v) => +v.toFixed(3)), [0.5, 0.5, 1]);
  assert.deepEqual(evalColor('green!60!black').map((v) => +v.toFixed(3)), [0, 0.6, 0]);
  const reg = new ColorRegistry();
  assert.equal(reg.name('#ff8800'), 'mycolorA');
  assert.equal(reg.name('#FF8800', 30), 'mycolorA!30');
  assert.deepEqual(reg.definitions(), ['\\definecolor{mycolorA}{HTML}{FF8800}']);
});

test('配置方向の丸め', () => {
  assert.equal(directionToPosition(1, 0), 'right');
  assert.equal(directionToPosition(0, 1), 'above');
  assert.equal(directionToPosition(-1, -1), 'below left');
});

test('式 → pgfplots / TeX / JS', () => {
  const cases = [
    ['x^2 - 2x + 1', 'x^2 - 2*x + 1', 'x^{2} - 2x + 1'],
    ['-x^2', '-(x^2)', '-x^{2}'],
    ['sin(x)', 'sin(deg(x))', '\\sin x'],
    ['2sin(2x)+cos x', '2*sin(deg(2*x)) + cos(deg(x))', '2\\sin\\left(2x\\right) + \\cos x'],
    ['1/(x-1)', '1/(x - 1)', '\\frac{1}{x - 1}'],
    ['|x|', 'abs(x)', '\\left|x\\right|'],
    ['e^x', 'e^x', 'e^{x}'],
    ['atan(x)', 'rad(atan(x))', '\\arctan x'],
  ];
  for (const [src, pgf, tex] of cases) {
    const ast = parseExpr(src);
    assert.equal(toPgf(ast), pgf, src);
    assert.equal(toTeX(ast), tex, src);
  }
  const f = compileJS(parseExpr('2x^2 - 3x + 1'));
  assert.equal(f({ x: 2 }), 3);
  assert.equal(compileJS(parseExpr('-x^2'))({ x: 3 }), -9);
  assert.ok(Math.abs(compileJS(parseExpr('sin(pi/2)'))({}) - 1) < 1e-12);
  assert.equal(toPgf(parseExpr('2pi', [])), '2*pi');
});

test('式のエラー', () => {
  for (const bad of ['', 'x^', 'sin', '(x', 'x)', 'foo(x)', '2**x', 'y + 1']) {
    assert.equal(analyze(bad).ok, false, bad);
  }
});

test('三角形: 名前付き座標・辺ラベル・外向きの頂点ラベル', () => {
  const pts = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }];
  assert.equal(edgeLabelPosition(pts, 0, true), 'below');
  assert.equal(edgeLabelPosition(pts, 1, true), 'right');
  assert.equal(vertexLabelPosition(pts, 2, true), 'above right');
  // 時計回りでも外側になる
  const cw = [...pts].reverse();
  assert.equal(edgeLabelPosition(cw, 1, true), 'below');

  const doc = createFigureDoc();
  doc.elements.push(createElement('polygon', { points: pts, vertexLabels: ['A', 'B', 'C'], edgeLabels: ['4', '', ''] }));
  const { code } = generateFigure(doc);
  assert.match(code, /\\coordinate \(A\) at \(0,0\);/);
  assert.match(code, /\\draw \(A\) -- node\[below\] \{\$4\$\} \(B\) -- \(C\) -- cycle;/);
  assert.match(code, /\\node\[above right\] at \(C\) \{\$C\$\};/);
});

test('非表示のレイヤーは出力しない / 重なり順 = コードの順', () => {
  const doc = createFigureDoc();
  doc.elements.push(createElement('circle', { r: 1 }), createElement('point', { x: 1, y: 1, visible: false }), createElement('text', { text: 'x' }));
  const { code, ranges } = generateFigure(doc);
  assert.ok(!code.includes('circle[radius=2pt]'));
  assert.ok(code.indexOf('circle[radius=1]') < code.indexOf('{$x$}'));
  assert.equal(ranges.length, 2);
});

test('角度マーク: 反時計回りの開始角・終了角', () => {
  const g = angleGeometry(createElement('angle', { a: { x: 1, y: 0 }, o: { x: 0, y: 0 }, b: { x: 0, y: 1 } }));
  assert.equal(g.start, 0);
  assert.equal(g.end, 90);
});

test('日本語を含むと LuaLaTeX 用のプリアンブル', () => {
  const doc = createFigureDoc();
  doc.elements.push(createElement('text', { text: '日本語' }));
  const r = generateFigure(doc);
  assert.ok(r.needsLua);
  assert.match(r.compileSource, /\\usepackage\{luatexja\}/);
  const ascii = createFigureDoc();
  ascii.elements.push(createElement('text', { text: 'x' }));
  assert.equal(generateFigure(ascii).needsLua, false);
});

test('pgfplots: 凡例のない系列は forget plot', () => {
  const doc = createGraphDoc();
  doc.series.push(createSeries('function', doc, { expr: 'x^2', legend: 'auto' }), createSeries('function', doc, { expr: 'x', legend: '' }));
  const { code } = generateGraph(doc);
  assert.match(code, /\\addplot\[blue, thick, domain=-4:4, samples=100\] \{x\^2\};\n\s+\\addlegendentry\{\$y = x\^\{2\}\$\}/);
  assert.match(code, /\{x\};/);
  assert.match(code, /forget plot\] \{x\}/);
});

test('目盛り間隔は pgfplots と同じ規則', () => {
  const ax = createGraphDoc().axis; // 8cm × 7cm, x: -4..4, y: -3..5
  assert.equal(tickStep(ax, 'x'), 2);
  assert.equal(tickStep(ax, 'y'), 2);
  assert.equal(tickStep({ ...ax, xtick: '0.5' }, 'x'), 0.5);
});
