// 変換ロジックの単体テスト (DOM 不要): node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

import { detectTextMode, labelToTeX, evalColor, ColorRegistry, directionToPosition } from '../web/js/tex.js';
import { parseExpr, toPgf, toTeX, compileJS, analyze } from '../web/js/graph/expr.js';
import { createFigureDoc, createElement, freePoint, vertexLabelPosition, edgeLabelPosition, angleGeometry, resolveFigure, withDependents, radiusTarget, migrateFigure, nextPointLabel } from '../web/js/figure/model.js';
import { generateFigure } from '../web/js/figure/tikz.js';
import { createGraphDoc, createSeries, tickStep, snapStep, panRange, zoomRange, roundRange } from '../web/js/graph/model.js';
import { scrubValue, wheelSteps } from '../web/js/scrub.js';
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

/** テスト用: 点を作って文書に入れ、id を返す */
function figureDoc() {
  const doc = createFigureDoc();
  const add = (el) => {
    doc.elements.push(el);
    return el.id;
  };
  const P = (x, y, props = {}) => add(freePoint(x, y, { dot: false, ...props }));
  return { doc, add, P };
}

const near = (p, x, y) => Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9;

test('三角形: 名前付き座標・辺ラベル・外向きの頂点ラベル', () => {
  const pts = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }];
  assert.equal(edgeLabelPosition(pts, 0, true), 'below');
  assert.equal(edgeLabelPosition(pts, 1, true), 'right');
  assert.equal(vertexLabelPosition(pts, 2, true), 'above right');
  // 時計回りでも外側になる
  const cw = [...pts].reverse();
  assert.equal(edgeLabelPosition(cw, 1, true), 'below');

  const { doc, add, P } = figureDoc();
  const ids = [P(0, 0, { label: 'A' }), P(4, 0, { label: 'B' }), P(4, 3, { label: 'C' })];
  add(createElement('polygon', { points: ids, edgeLabels: ['4', '', ''] }));
  const { code } = generateFigure(doc);
  assert.match(code, /\\coordinate \(A\) at \(0,0\);/);
  assert.match(code, /\\draw \(A\) -- node\[below\] \{\$4\$\} \(B\) -- \(C\) -- cycle;/);
  assert.match(code, /\\node\[above right\] at \(C\) \{\$C\$\};/);
});

test('非表示のレイヤーは出力しない / 重なり順 = コードの順', () => {
  const { doc, add, P } = figureDoc();
  const O = P(0, 0);
  const R = P(1, 0);
  add(createElement('circle', { def: { kind: 'center', c: O, p: R } }));
  add(freePoint(1, 1, { visible: false }));
  add(createElement('text', { text: 'x' }));
  const { code, ranges } = generateFigure(doc);
  assert.ok(!code.includes('circle[radius=2pt]'));
  assert.match(code, /\\draw \(0,0\) circle\[radius=1\];/);
  assert.ok(code.indexOf('circle[radius=1]') < code.indexOf('{$x$}'));
  assert.equal(ranges.length, 2);
});

test('作図: 中点・垂線・交点・接線は元の点に追従する', () => {
  const { doc, add, P } = figureDoc();
  const A = P(0, 0);
  const B = P(4, 0);
  const AB = add(createElement('segment', { a: A, b: B }));
  const M = add(createElement('point', { def: { kind: 'mid', a: A, b: B } }));
  const perp = add(createElement('line', { def: { kind: 'perp', ref: AB, p: M } }));
  const circle = add(createElement('circle', { def: { kind: 'center', c: A, p: M } }));
  const X = add(createElement('point', { def: { kind: 'intersect', o1: perp, o2: circle, idx: 0 } }));
  const on = add(createElement('point', { def: { kind: 'on', obj: circle, t: Math.PI / 2 } }));
  const tan = add(createElement('line', { def: { kind: 'tangent', circle, p: on, idx: 0 } }));
  let geo = resolveFigure(doc);
  assert.ok(near(geo.get(M), 2, 0));
  assert.ok(near(geo.get(X), 2, 0)); // 垂線は円に M で接する
  assert.ok(near(geo.get(on), 0, 2));
  assert.ok(Math.abs(geo.get(tan).d.y) < 1e-9); // (0, 2) での接線は水平

  // B を動かすと、中点・垂線・円・交点がすべて追従する
  doc.elements.find((el) => el.id === B).def.x = 6;
  geo = resolveFigure(doc);
  assert.ok(near(geo.get(M), 3, 0));
  assert.equal(geo.get(circle).r, 3);
  assert.ok(near(geo.get(X), 3, 0));

  // 平行線どうしの交点は決まらない
  const par = add(createElement('line', { def: { kind: 'parallel', ref: AB, p: on } }));
  const none = add(createElement('point', { def: { kind: 'intersect', o1: AB, o2: par, idx: 0 } }));
  assert.equal(resolveFigure(doc).get(none), null);

  // 点を消すと、それに依存する図形も消える
  assert.deepEqual([...withDependents(doc, [M])].sort(), [M, perp, circle, X, on, tan, par, none].sort());
});

test('作図: 正多角形・3 点を通る円・角の二等分線', () => {
  const { doc, add, P } = figureDoc();
  const A = P(0, 0);
  const B = P(1, 0);
  const C = add(createElement('point', { def: { kind: 'regular', a: A, b: B, n: 4, k: 2 } }));
  const D = add(createElement('point', { def: { kind: 'regular', a: A, b: B, n: 4, k: 3 } }));
  const circ = add(createElement('circle', { def: { kind: 'three', a: A, b: B, c: C } }));
  const bis = add(createElement('line', { def: { kind: 'anglebisector', a: B, o: A, b: D } }));
  const geo = resolveFigure(doc);
  assert.ok(near(geo.get(C), 1, 1));
  assert.ok(near(geo.get(D), 0, 1));
  assert.ok(near(geo.get(circ).c, 0.5, 0.5));
  assert.ok(Math.abs(geo.get(bis).d.x - Math.SQRT1_2) < 1e-9);
});

test('TikZ: 名前のない点は 2 つ以上の図形で共有するときだけ \\coordinate にする', () => {
  const { doc, add, P } = figureDoc();
  const A = P(0, 0);
  const B = P(2, 0);
  const C = P(2, 2);
  add(createElement('segment', { a: A, b: B }));
  add(createElement('segment', { a: B, b: C }));
  const { code } = generateFigure(doc, { comments: false });
  assert.match(code, /\\coordinate \(P1\) at \(2,0\);/);
  assert.match(code, /\\draw \(0,0\) -- \(P1\);/);
  assert.match(code, /\\draw \(P1\) -- \(2,2\);/);
});

test('点の名前は A, B, … の空いているもの', () => {
  const { doc, P } = figureDoc();
  P(0, 0, { label: 'A' });
  P(0, 0, { label: 'C' });
  assert.equal(nextPointLabel(doc), 'B');
  assert.equal(nextPointLabel(doc, new Set(['B'])), 'D');
});

test('古い形式 (座標を持つ図形) の読み込み', () => {
  const old = {
    settings: { gridSize: 0.5, snap: true, showGrid: true, showAxes: true, scale: 1 },
    elements: [
      { id: 's', type: 'polygon', name: '', visible: true, locked: false, style: createElement('segment').style, points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }], closed: true, smooth: false, vertexLabels: ['A', 'B', 'C'], edgeLabels: ['4', '', ''], labelMode: 'auto' },
      { id: 'g', type: 'angle', name: '', visible: true, locked: false, style: createElement('segment').style, a: { x: 4, y: 0 }, o: { x: 0, y: 0 }, b: { x: 4, y: 3 }, radius: 0.5, kind: 'arc', label: '', labelMode: 'auto' },
      { id: 'c', type: 'circle', name: '', visible: true, locked: false, style: createElement('segment').style, c: { x: 0, y: 0 }, r: 1 },
    ],
  };
  const doc = migrateFigure(old);
  assert.equal(doc.version, 2);
  // 同じ座標は 1 つの点になる (三角形の頂点 3 つだけ)
  assert.equal(doc.elements.filter((el) => el.type === 'point').length, 3);
  const angle = doc.elements.find((el) => el.id === 'g');
  const tri = doc.elements.find((el) => el.id === 's');
  assert.equal(angle.o, tri.points[0]);
  assert.equal(doc.elements.find((el) => el.id === 'c').def.c, tri.points[0]);
  assert.match(generateFigure(doc).code, /\\draw \(A\) -- node\[below\] \{\$4\$\} \(B\) -- \(C\) -- cycle;/);
  assert.equal(migrateFigure(doc), doc);
});

test('角度マーク: 反時計回りの開始角・終了角', () => {
  const g = angleGeometry({ a: { x: 1, y: 0 }, o: { x: 0, y: 0 }, b: { x: 0, y: 1 }, radius: 0.5 });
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
  doc.series.push(createSeries('function', doc, { expr: 'x^2', legend: '$y = x^{2}$' }), createSeries('function', doc, { expr: 'x', legend: '' }));
  const { code } = generateGraph(doc);
  assert.match(code, /\\addplot\[black, thick, domain=-4:4, samples=100\] \{x\^2\};\n\s+\\addlegendentry\{\$y = x\^\{2\}\$\}/);
  assert.match(code, /\{x\};/);
  assert.match(code, /forget plot\] \{x\}/);
});

test('pgfplots: グリッドは出力しない (以前の保存データでも)', () => {
  const doc = createGraphDoc();
  doc.axis.grid = 'major';
  assert.ok(!generateGraph(doc).code.includes('grid'));
});

test('目盛り間隔は pgfplots と同じ規則', () => {
  const ax = createGraphDoc().axis; // 軸の枠 7cm × 6cm, x: -4..4, y: -3..5
  assert.equal(tickStep(ax, 'x'), 2);
  assert.equal(tickStep(ax, 'y'), 2);
  assert.equal(tickStep({ ...ax, xtick: '0.5' }, 'x'), 0.5);
});

import { textToTeX, blockToTeX, generateMath, normalizeMath } from '../web/js/math/latex.js';
import { createMathDoc, createBlock, alignAt, alignLines, splitInlineMath, localizeMathDoc } from '../web/js/math/model.js';

test('数式モード: 文章中の数式とエスケープ', () => {
  assert.equal(textToTeX('解は $x = θ$ で 100% の a_1 & b'), '解は $x = \\theta$ で 100\\% の a\\_1 \\& b');
  assert.equal(textToTeX('$a_1 \\% b$ と \\% と \\$5'), '$a_1 \\% b$ と \\% と \\$5');
  assert.equal(textToTeX('50% $$x_1$$', { autoEscape: false }), '50% $$x_1$$');
});

test('数式モード: ブロックの変換', () => {
  assert.deepEqual(blockToTeX(createBlock('display', '$$x^2$$')), ['\\[', '  x^2', '\\]']);
  assert.deepEqual(blockToTeX(createBlock('equation', 'E = mc^2')), ['\\begin{equation}', '  E = mc^2', '\\end{equation}']);
  assert.deepEqual(blockToTeX(createBlock('align', 'a &= 1\n&= 2')), ['\\begin{align*}', '  a &= 1 \\\\', '  &= 2', '\\end{align*}']);
  assert.deepEqual(blockToTeX(createBlock('text', '  ')), []);
});

test('数式モード: 文書全体 (文章と数式が混在)', () => {
  const doc = createMathDoc();
  doc.blocks.push(createBlock('text', 'A $x$'), createBlock('display', 'x=1'), createBlock('text', 'B'), createBlock('text', 'C'));
  const r = generateMath(doc, { comments: false });
  assert.match(r.code, /\\documentclass\[varwidth=12cm, border=8pt\]\{standalone\}/);
  // プレビュー (ブラウザ内 LuaLaTeX) も文書全体をそのままコンパイルする
  assert.equal(r.compileSource, generateMath(doc, { comments: false }).code.replace(/^  % .*\n/gm, ''));
  assert.ok(r.code.includes('A $x$\n  \\[\n    x=1\n  \\]\n  B\n\n  C\n'), r.code);
  assert.equal(r.needsLua, false);
  const jp = createMathDoc();
  jp.blocks.push(createBlock('text', '日本語 $x$'));
  assert.equal(generateMath(jp).needsLua, true);
  assert.ok(!generateMath(doc, { standalone: false, comments: false }).code.includes('documentclass'));
});

test('数式モード: 文章を文字と文中の数式に分ける', () => {
  assert.deepEqual(splitInlineMath('解は $x^2$ で \\$5'), [{ text: '解は ' }, { math: 'x^2' }, { text: ' で \\$5' }]);
  assert.deepEqual(splitInlineMath('$a$$$b$$'), [{ math: 'a' }, { text: '$$b$$' }]);
  assert.deepEqual(splitInlineMath(''), []);
});

test('数式モード: MathLive の出力を普通の LaTeX に', () => {
  assert.equal(normalizeMath('\\frac{\\placeholder{}}{2}'), '\\frac{}{2}');
  assert.equal(normalizeMath('\\mleft(x\\mright) \\differentialD x'), '\\left(x\\right) \\mathrm{d} x');
  assert.deepEqual(blockToTeX(createBlock('text', '$\\placeholder{}x$')), ['$x$']);
});

test('数式モード: 複数行の数式の位置合わせ', () => {
  assert.equal(alignAt('a = 1'), 'a &= 1');
  assert.equal(alignAt('= 2'), '&= 2');
  assert.equal(alignAt('f(x)'), 'f(x)');
  assert.equal(alignAt('\\frac{a=b}{c} \\leq d'), '\\frac{a=b}{c} &\\leq d');
  assert.equal(alignAt('\\left<x\\right> = 1'), '\\left<x\\right> &= 1');
  assert.equal(alignAt('A = \\begin{pmatrix}a & b\\end{pmatrix}'), 'A &= \\begin{pmatrix}a & b\\end{pmatrix}');
  assert.deepEqual(alignLines('f(x) &= (x+1)^2 \\\\\n&= x^2 \\\\\nA = \\begin{pmatrix}a & b\\end{pmatrix}'), ['f(x) = (x+1)^2', '= x^2', 'A = \\begin{pmatrix}a & b\\end{pmatrix}']);
  assert.deepEqual(blockToTeX(createBlock('align', 'f(x) = (x+1)^2\n= x^2 + 2x + 1')), ['\\begin{align*}', '  f(x) &= (x+1)^2 \\\\', '  &= x^2 + 2x + 1', '\\end{align*}']);
});

import { createSolidDoc, createSolidElement, derivedVertexIndices, solidVertexIds, resolveSolid, camera, project, unprojectAtHeight, buildScene, displayName as solidName, withDependents as solidDependents } from '../web/js/solid/model.js';
import { generateSolid } from '../web/js/solid/tikz.js';

/** テスト用: 立方体 ABCD-EFGH (A, B は底面の手前の辺) */
function cubeDoc() {
  const doc = createSolidDoc();
  const add = (el) => {
    doc.elements.push(el);
    return el.id;
  };
  const P = (x, y, z, label) => add(createSolidElement('point', { def: { kind: 'free', x, y, z }, label, dot: false }));
  const A = P(2, 0, 0, 'A');
  const B = P(2, 2, 0, 'B');
  const cube = createSolidElement('cube', { a: A, b: B });
  add(cube);
  derivedVertexIndices(cube).forEach((k, i) => add(createSolidElement('point', { def: { kind: 'vertex', solid: cube.id, k }, label: 'CDEFGH'[i], dot: false })));
  return { doc, add, cube };
}

test('立体: 投影と、床面への逆変換', () => {
  for (const projection of ['ortho', 'oblique']) {
    const cam = camera({ ...createSolidDoc().settings, projection });
    const p = { x: 1.2, y: -0.7, z: 0.5 };
    const back = unprojectAtHeight(cam, project(cam, p), p.z);
    assert.ok(Math.abs(back.x - p.x) < 1e-9 && Math.abs(back.y - p.y) < 1e-9, projection);
    // 見る方向に動かしても画面上の位置は変わらない
    const q = project(cam, { x: p.x + cam.d.x, y: p.y + cam.d.y, z: p.z + cam.d.z });
    assert.ok(Math.abs(q.x - project(cam, p).x) < 1e-9 && Math.abs(q.y - project(cam, p).y) < 1e-9, projection);
  }
});

test('立体: 立方体の頂点と見えない辺', () => {
  const { doc, cube } = cubeDoc();
  assert.equal(solidName(cube, doc), '立方体 ABCD-EFGH');
  const geo = resolveSolid(doc);
  const g = geo.get(solidVertexIds(doc, cube)[6]);
  assert.deepEqual([g.x, g.y, g.z], [0, 2, 2]); // G
  const item = buildScene(doc, geo, camera(doc.settings)).get(cube.id);
  const hidden = item.lines.filter((l) => l.runs.every((r) => r.hidden));
  assert.equal(hidden.length, 3); // D に集まる 3 本
  assert.equal(item.faces.length, 3);
  const { code } = generateSolid(doc, { comments: false });
  assert.match(code, /\\begin\{tikzpicture\}\[x=\{\(-0\.423cm,-0\.31cm\)\}, y=\{\(0\.906cm,-0\.145cm\)\}, z=\{\(0cm,0\.94cm\)\}/);
  assert.match(code, /\\coordinate \(G\) at \(0,2,2\);/);
  assert.match(code, /\\draw\[dashed\] \(C\) -- \(D\) -- \(A\);/);
  assert.match(code, /\\draw\[dashed\] \(D\) -- \(H\);/);
});

test('立体: 対角線は立方体の中を通るので破線, 立方体を消すと頂点と対角線も消える', () => {
  const { doc, add, cube } = cubeDoc();
  const ids = solidVertexIds(doc, cube);
  const diag = createSolidElement('segment', { a: ids[0], b: ids[6] });
  add(diag);
  assert.match(generateSolid(doc, { comments: false }).code, /\\draw\[dashed\] \(A\) -- \(G\);/);
  assert.equal(solidDependents(doc, [cube.id]).size, 1 + 6 + 1);
  doc.settings.hidden = 'none';
  assert.ok(!generateSolid(doc).code.includes('dashed'));
});

test('立体: 円柱の底面は奥の半分が破線, 斜投影の基底', () => {
  const doc = createSolidDoc();
  const c = createSolidElement('point', { def: { kind: 'free', x: 0, y: 0, z: 0 }, label: 'O' });
  const cyl = createSolidElement('cylinder', { c: c.id, r: 1, h: 2 });
  doc.elements.push(c, cyl);
  const item = buildScene(doc, resolveSolid(doc), camera(doc.settings)).get(cyl.id);
  const base = item.curves[0].runs;
  const hiddenSpan = base.filter((r) => r.hidden).reduce((a, r) => a + r.t1 - r.t0, 0);
  assert.ok(Math.abs(hiddenSpan - 180) < 1, String(hiddenSpan));
  assert.ok(item.curves[1].runs.every((r) => !r.hidden)); // 上面は全部見える
  assert.equal(item.lines.length, 2); // 輪郭の母線
  doc.settings.projection = 'oblique';
  assert.match(generateSolid(doc).code, /x=\{\(-0\.354cm,-0\.354cm\)\}, y=\{\(1cm,0cm\)\}, z=\{\(0cm,1cm\)\}/);
});

test('数式: 自動保存に残った最初の版の英語のサンプル文は日本語にする', () => {
  const doc = createMathDoc();
  doc.blocks.push(createBlock('text', 'Expand $(x+1)^2$ and complete the square:'), createBlock('text', 'My own text'));
  localizeMathDoc(doc);
  assert.equal(doc.blocks[0].content, '$(x+1)^2$ を展開すると');
  assert.equal(doc.blocks[1].content, 'My own text');
});

test('グラフ: 既定は黒. 2 本目からは線種で区別する', () => {
  const doc = createGraphDoc();
  for (let i = 0; i < 3; i++) doc.series.push(createSeries('function', doc, { expr: 'x' }));
  doc.series.push(createSeries('line', doc), createSeries('area', doc));
  assert.deepEqual(doc.series.map((s) => s.color), ['black', 'black', 'black', 'black', 'black']);
  assert.deepEqual(doc.series.slice(0, 3).map((s) => s.dash), ['solid', 'dashed', 'dotted']);
  const { code } = generateGraph(doc);
  assert.ok(!/blue|red|green|gray/.test(code), code);
});

import { latexToExpr, exprToLatex } from '../web/js/graph/expr.js';

test('グラフの式: 見たまま入力 (LaTeX) → 式', () => {
  const cases = [
    ['x^{2}-2x-1', 'x^2-2x-1'],
    ['2\\frac{1}{x}', '2(1/x)'],
    ['\\frac{x+1}{2}x', '((x+1)/2)x'],
    ['\\sqrt{x}+1', 'sqrt(x)+1'],
    ['\\sin x+1', 'sin(x)+1'],
    ['\\sin^{2} x', '(sin(x))^2'],
    ['\\left|x\\right|', 'abs(x)'],
    ['2\\pi x', '2 pi x'],
    ['e^{-x^{2}}', 'e^(-x^2)'],
  ];
  for (const [latex, expr] of cases) assert.equal(latexToExpr(latex), expr, latex);
  assert.throws(() => latexToExpr('\\frac{\\placeholder{}}{2}'), /空欄/);
  // 保存されている式は、見たままの形にして欄に出す
  for (const e of ['x^2 - 2x - 1', 'sin(x)', '2/x', 'cos x']) assert.ok(analyze(latexToExpr(exprToLatex(e))).ok, e);
});

import { monochromeFigure } from '../web/js/figure/model.js';
import { monochromeGraph, separateLabels, exprLabel } from '../web/js/graph/model.js';
import { monochromeSolid } from '../web/js/solid/model.js';

test('白黒にする前に保存した図・立体・グラフは、読み込むときに 1 回だけ白黒にする', () => {
  // 平面図形: 色付きの線は黒、色付きの塗りは薄い灰色
  const fig = { version: 2, settings: {}, elements: [
    createElement('polygon', { points: [], style: { stroke: 'red', fill: 'cyan', fillTint: 15 } }),
    createElement('segment', { style: { stroke: 'gray', dash: 'dashed' } }),
  ] };
  monochromeFigure(fig);
  assert.deepEqual([fig.elements[0].style.stroke, fig.elements[0].style.fill, fig.elements[0].style.fillTint], ['black', 'black', 15]);
  assert.equal(fig.elements[1].style.stroke, 'gray');
  assert.equal(fig.monochrome, true);
  // 白黒にした後で自分で選んだ色はそのまま
  fig.elements[0].style.stroke = 'blue';
  monochromeFigure(fig);
  assert.equal(fig.elements[0].style.stroke, 'blue');
  assert.equal(createFigureDoc().monochrome, true);

  // グラフ: 色で区別していた線は、黒の線種で区別する
  const g = { ...createGraphDoc(), monochrome: undefined };
  g.series = [
    { ...createSeries('function', null), color: 'blue', dash: 'solid' },
    { ...createSeries('function', null), color: 'red', dash: 'solid' },
    { ...createSeries('function', null), color: 'green!60!black', dash: 'dashed' },
    { ...createSeries('area', null), color: 'blue' },
  ];
  monochromeGraph(g);
  assert.deepEqual(g.series.map((s) => s.color), ['black', 'black', 'black', 'black']);
  assert.deepEqual(g.series.slice(0, 3).map((s) => s.dash), ['solid', 'dashed', 'dotted']);

  // 立体図形
  const sol = { version: 1, settings: createSolidDoc().settings, elements: [createSolidElement('polygon', { style: { stroke: 'blue', fill: 'blue', fillTint: 30, fillOpacity: 0.5 } })] };
  monochromeSolid(sol);
  assert.deepEqual([sol.elements[0].style.stroke, sol.elements[0].style.fill], ['black', 'black']);
});

import { FIGURE_SAMPLES as FS, GRAPH_SAMPLES as GS, SOLID_SAMPLES as SS } from '../web/js/samples.js';

test('サンプルはすべて組み立てられ、コードを出力できる', () => {
  for (const s of FS) assert.ok(generateFigure(s.build()).code.includes('tikzpicture'), s.id);
  for (const s of GS) assert.ok(generateGraph(s.build()).code.includes('axis'), s.id);
  for (const s of SS) assert.ok(generateSolid(s.build()).code.includes('tikzpicture'), s.id);
});

import { parseErrors } from '../web/js/browser-lualatex.js';

test('ブラウザ内 LuaLaTeX: ログからエラーと行番号を取り出す', () => {
  const log = ['(./main.tex', '! Undefined control sequence.', 'l.12 \\foo', '', '! LaTeX Error: File `x.sty\' not found.', '', 'l.3 \\usepackage{x}', '! Emergency stop.', '!  ==> Fatal error occurred, no output PDF file produced!'].join('\n');
  assert.deepEqual(parseErrors(log), [
    { line: 12, message: 'Undefined control sequence.' },
    { line: 3, message: "LaTeX Error: File `x.sty' not found." },
  ]);
});

import { needsAmssymb } from '../web/js/tex.js';
import { SYMBOL_GROUPS } from '../web/js/math/model.js';

test('高校の表記: 対数は底を明示 (底なしは自然対数), ln も log x と表示', () => {
  assert.equal(latexToExpr('\\log_{2} x'), 'log2(x)');
  assert.equal(latexToExpr('\\log_{\\frac{1}{2}} x'), 'logb((1/2), x)');
  assert.equal(latexToExpr('\\log x'), 'log(x)');
  const half = analyze('logb(1/2, x)');
  assert.ok(Math.abs(half.fn({ x: 4 }) + 2) < 1e-12);
  assert.equal(toTeX(parseExpr('logb(1/2, x)')), '\\log_{\\frac{1}{2}} x');
  assert.equal(toPgf(parseExpr('logb(3, x)')), '(ln(x)/ln(3))');
  assert.equal(toTeX(parseExpr('ln(x)')), '\\log x');
  assert.equal(toTeX(parseExpr('exp(x)')), 'e^{x}');
});

test('高校の表記: ≦ ≧ ∽ と amssymb', () => {
  assert.equal(labelToTeX('a ≦ b'), '$a \\leqq  b$');
  assert.ok(needsAmssymb('$x \\leqq 1$') && needsAmssymb('\\mathbb{R}') && !needsAmssymb('$x \\leq 1$') && !needsAmssymb('% \\leqq だけ'));
  const doc = createFigureDoc();
  doc.elements.push(createElement('text', { text: '$x \\geqq 0$' }));
  assert.match(generateFigure(doc).code, /\\usepackage\{amssymb\}/);
});

test('記号パレット: 大学以降の書き方は最後のまとまりに分ける', () => {
  const titles = SYMBOL_GROUPS.map((g) => g.title);
  const univ = titles.filter((t) => t.startsWith('大学以降'));
  assert.deepEqual(titles.slice(-univ.length), univ);
  const hs = SYMBOL_GROUPS.filter((g) => !g.title.startsWith('大学以降')).flatMap((g) => g.items.map((i) => i[0]));
  for (const t of ['prod', 'exp', 'ln', 'binom', 'forall', 'leq', 'approx']) assert.ok(!hs.some((x) => new RegExp(`\\\\${t}(?![A-Za-z])`).test(x)), t);
  for (const t of ['\\leqq', '\\geqq', '\\fallingdotseq', '\\log_{#?}#0', 'e^{#0}', '{}_{#?}\\mathrm{C}_{#?}', '\\mathbb{R}']) assert.ok(hs.includes(t), t);
});

/* ---------------- 画面と TeX の出力を同じにする ---------------- */

import { axisBox, axisCrossing, tickLabel } from '../web/js/graph/model.js';
import { smoothControls } from '../web/js/figure/model.js';
import { runArrow, chainPieces } from '../web/js/solid/tikz.js';
import { tikzArrowShape } from '../web/js/figure/render.js';
import { splitLabel, forMathLive } from '../web/js/labels.js';
import { arrowOption } from '../web/js/tex.js';

test('グラフ: 置き方に関わるものはすべて出力に書く (画面と同じ寸法)', () => {
  const doc = createGraphDoc();
  const { code } = generateGraph(doc);
  assert.ok(code.includes('scale only axis'));
  assert.ok(code.includes('width=7cm, height=6cm'));
  assert.ok(code.includes('ticks=none'), '軸に目盛りも数字も付けない');
  // 中央で交わる軸: 軸の名前は矢印の先
  assert.ok(code.includes('xlabel style={at={(axis description cs:1,0.375)}, anchor=west}'));
  assert.ok(code.includes('ylabel style={at={(axis description cs:0.5,1)}, anchor=south}'));
  doc.axis.lines = 'box';
  assert.ok(!generateGraph(doc).code.includes('xlabel style'), '枠のときは pgfplots の既定の位置');
});

test('グラフ: 軸の枠の大きさ・交点・目盛りの数字', () => {
  const ax = { width: 6, height: 5, xmin: -2, xmax: 4, ymin: -1, ymax: 3, equal: false };
  assert.deepEqual(axisBox(ax), { w: 6 * 28.4528, h: 5 * 28.4528 });
  // 縦横をそろえると 1 目盛り 1cm (短い方に合わせる)
  const eq = axisBox({ ...ax, equal: true });
  assert.ok(Math.abs(eq.w - 6 * 28.4528) < 1e-9 && Math.abs(eq.h - 4 * 28.4528) < 1e-9);
  assert.deepEqual(axisCrossing({ xmin: 1, xmax: 5, ymin: -2, ymax: 3 }), { x: 1, y: 0 });
  assert.deepEqual([0.5, -2, 0.125, 1000, 1 / 3, -0.00001, 0].map(tickLabel), ['$0.5$', '$-2$', '$0.125$', '$1000$', '$0.3333$', '$0$', '$0$']);
});

test('TikZ と同じ形: 標準の矢印も arrows.meta で同じ形にする', () => {
  assert.deepEqual(arrowOption('->', 'to'), { option: '->', library: 'arrows.meta' });
  const doc = createFigureDoc();
  const a = freePoint(0, 0);
  const b = freePoint(2, 0);
  doc.elements.push(a, b, createElement('segment', { a: a.id, b: b.id, style: { arrow: '->' } }));
  assert.ok(generateFigure(doc).code.includes('\\usetikzlibrary{arrows.meta}'));
  // 線を矢印の中で止める長さ (pt): Stealth は 3pt + 4.5 × 線の太さ の長さ
  const st = tikzArrowShape('Stealth', 0.4);
  assert.ok(Math.abs(st.pts[1][0] + 4.8) < 1e-9);
  assert.ok(st.shorten > 0 && st.shorten < 4.8);
  assert.ok(Math.abs(tikzArrowShape('to', 0.4).shorten - 0.4) < 1e-9);
  assert.ok(Math.abs(tikzArrowShape('stealth', 0.4).shorten - 2) < 1e-9);
});

test('TikZ と同じ形: なめらかな曲線の端の制御点は端の点', () => {
  const pts = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }, { x: 3, y: 1 }];
  const c = smoothControls(pts, false);
  assert.deepEqual(c[0].c1, pts[0]);
  assert.deepEqual(c[c.length - 1].c2, pts[3]);
  assert.ok(Math.abs(c[1].c1.x - (1 + (2 - 0) * 0.2775 * 0.5)) < 1e-12);
});

test('立体図形: 分かれた線分の矢印は端を含む部分だけ. つながる線は 1 本にまとめる', () => {
  assert.equal(runArrow('<->', { t0: 0, t1: 0.5 }), '<-');
  assert.equal(runArrow('<->', { t0: 0.5, t1: 1 }), '->');
  assert.equal(runArrow('->', { t0: 0, t1: 0.4 }), 'none');
  assert.equal(runArrow('<->', { t0: 0, t1: 1 }), '<->');
  const ch = chainPieces([{ from: 'A', to: 'B' }, { from: 'C', to: 'B' }, { from: 'C', to: 'A' }, { from: 'X', to: 'Y' }]);
  assert.deepEqual(ch, [{ path: ['A', 'B', 'C'], closed: true }, { path: ['X', 'Y'], closed: false }]);
});

test('画面のラベル: 文字と数式に分け、MathLive では TeX と同じ寸法になる書き方で描く', () => {
  assert.deepEqual(splitLabel('時間 $t$ [s] \\$5'), [
    { math: false, text: '時間 ' },
    { math: true, text: 't' },
    { math: false, text: ' [s] \\$5' },
  ]);
  assert.equal(forMathLive('\\lim_{x\\to 0} f(x)'), '\\lim\\nolimits_{x\\to 0} f(x)');
  assert.equal(forMathLive('\\lim\\limits_{n}'), '\\lim\\limits_{n}');
  assert.equal(forMathLive('\\overrightarrow{AB}'), '\\vec{AB}');
  assert.equal(forMathLive('(x+1)^2 + \\left(y\\right)^2'), '(x+1)\\vphantom{x}^2 + \\left(y\\right)^2');
});

/* ---------------- ラベルのドラッグ・サンプル ---------------- */

import { shiftOptions } from '../web/js/tex.js';
import { FIGURE_SAMPLES, GRAPH_SAMPLES as GS2, SOLID_SAMPLES as SS2, MATH_SAMPLES } from '../web/js/samples.js';

test('ラベルを動かした量は xshift / yshift で出力する (回したノードは回したあとの向き)', () => {
  assert.deepEqual(shiftOptions({ x: 3, y: -2.5 }), ['xshift=3pt', 'yshift=-2.5pt']);
  assert.deepEqual(shiftOptions({ x: 0, y: 4 }), ['yshift=4pt']);
  assert.deepEqual(shiftOptions(null), []);
  assert.deepEqual(shiftOptions({ x: 10, y: -4 }, { rotate: 90 }), ['xshift=-4pt', 'yshift=-10pt']);

  // 平面図形: 点・多角形の辺・角
  const doc = createFigureDoc();
  doc.settings.scale = 0.6; // 拡大率に関係なく pt のまま
  const A = freePoint(0, 0, { label: 'A', labelShift: { main: { x: -8, y: 12 } } });
  const B = freePoint(4, 0, { label: 'B' });
  const C = freePoint(1, 3, { label: 'C' });
  doc.elements.push(A, B, C);
  doc.elements.push(createElement('polygon', { points: [A.id, B.id, C.id], edgeLabels: ['a', '', ''], labelShift: { e0: { x: 0, y: -10 } } }));
  const code = generateFigure(doc).code;
  assert.ok(code.includes('node[below, xshift=-8pt, yshift=12pt] {$A$}') || /xshift=-8pt, yshift=12pt[^\n]*\{\$A\$\}/.test(code), code);
  assert.ok(/node\[[^\]]*yshift=-10pt\] \{\$a\$\}/.test(code), code);

  // グラフ: 点のラベル・軸の名前 (枠のときの y 軸の名前は 90° 回っている)
  const g = createGraphDoc();
  g.axis.lines = 'box';
  g.axis.labelShift = { xlabel: { x: 5, y: 0 }, ylabel: { x: 10, y: -4 }, title: { x: 0, y: 3 } };
  g.axis.title = 'T';
  g.series.push(createSeries('point', g, { x: 1, y: 1, label: 'P', labelShift: { main: { x: 2, y: 2 } } }));
  const gc = generateGraph(g).code;
  assert.ok(gc.includes('xlabel style={xshift=5pt}'), gc);
  assert.ok(gc.includes('ylabel style={xshift=-4pt, yshift=-10pt}'), gc);
  assert.ok(gc.includes('title style={yshift=3pt}'), gc);
  assert.ok(gc.includes('node[above right, xshift=2pt, yshift=2pt] {$P$}'), gc);
  // 軸には目盛りの線も数字も付けない
  assert.ok(gc.includes('ticks=none') && !gc.includes('xtick distance='));
  // 凡例 (式) は枠ごと動かす
  g.series.push(createSeries('function', g, { expr: 'x^2', legend: 'y = x^2' }));
  g.axis.labelShift.legend = { x: -20, y: 48 };
  assert.ok(generateGraph(g).code.includes('legend style={xshift=-20pt, yshift=48pt}'));

  // 立体図形
  const sd = SS2[0].build();
  const pt = sd.elements.find((e) => e.type === 'point' && e.label);
  pt.labelShift = { main: { x: 1, y: 2 } };
  assert.ok(generateSolid(sd).code.includes('xshift=1pt, yshift=2pt'));
});

test('サンプル: 数学と関係のないものはなく、数式モードには高校の問題がある', () => {
  const labels = [...FIGURE_SAMPLES, ...GS2, ...SS2].map((s) => s.label).join(' ');
  assert.ok(!/処理の流れ|実験データ/.test(labels));
  const m = MATH_SAMPLES[0].build();
  const tex = generateMath(m).code;
  assert.ok(tex.includes('f(x)=\\sin^3x+\\cos^3x+4\\sin x\\cos x'));
  assert.ok(tex.includes('(iv)'));
  assert.ok(tex.includes('\\vspace{3\\baselineskip}'));
  assert.ok(tex.includes('\\usepackage{luatexja}'));
});

test('グラフ: ラベルは式と別に書き、式を変えても変わらない', () => {
  const g = createGraphDoc();
  const s = createSeries('function', g, { expr: '2x' });
  g.series.push(s);
  assert.ok(!generateGraph(g).code.includes('\\addlegendentry'), '書くまではラベルなし');
  s.legend = '$y = \\alpha x$ のグラフ';
  s.expr = '3x + 1';
  const { code } = generateGraph(g);
  assert.ok(code.includes('{3*x + 1}'), code);
  assert.ok(code.includes('\\addlegendentry{$y = \\alpha x$ のグラフ}'), code);
  assert.equal(exprLabel('x^2 - 2x'), '$y = x^{2} - 2x$');
  assert.equal(exprLabel('x +'), '');
});

test('グラフ: 式に連動していたラベルは、読み込むときに今の式のラベルにする', () => {
  const g = createGraphDoc();
  delete g.ownLabels;
  g.series.push(createSeries('function', g, { expr: 'x^2', legend: 'auto' }), createSeries('data', g, { legend: 'auto' }), createSeries('function', g, { legend: ' ' }), createSeries('function', g, { legend: '測定値' }));
  separateLabels(g);
  assert.deepEqual(g.series.map((s) => s.legend), ['$y = x^{2}$', '', '', '測定値']);
  // 2 回目以降は何もしない (「auto」という文字のラベルも書ける)
  g.series[0].legend = 'auto';
  separateLabels(g);
  assert.equal(g.series[0].legend, 'auto');
});

test('グラフ: 軸の数字は書く / 書かないを選べる (既定は書かない)', () => {
  const g = createGraphDoc();
  const off = generateGraph(g).code;
  assert.ok(off.includes('ticks=none') && !off.includes('xtick distance='));
  g.axis.tickLabels = true;
  const on = generateGraph(g).code;
  assert.ok(!on.includes('ticks=none'));
  assert.ok(on.includes('major tick length=0pt') && on.includes('xtick distance=2, ytick distance=2'), on);
});

test('数値の欄: ドラッグ・ホイールの増減', () => {
  assert.equal(scrubValue(0.1, 2, 0.1), 0.3);
  assert.equal(scrubValue(1, 2.4, 0.5), 2);
  assert.equal(scrubValue(1, -50, 0.1, { min: 0.05 }), 0.05);
  assert.equal(scrubValue(3, 9, 0.5, { max: 4.9 }), 4.9);
  assert.equal(wheelSteps({ deltaMode: 0, deltaY: -120 }), 1);
  assert.equal(wheelSteps({ deltaMode: 1, deltaY: 3 }), -1);
  assert.equal(wheelSteps({ deltaMode: 0, deltaY: -10 }), 0.25);
});

test('表示範囲の刻みは範囲の広さに合わせる', () => {
  const ax = createGraphDoc().axis;
  assert.equal(snapStep(ax, 'x'), 0.5);
  assert.equal(snapStep({ ...ax, xmin: 0, xmax: 100 }, 'x'), 5);
});

test('円周・半径をつかんだときに動かす点', () => {
  const doc = createFigureDoc();
  const [o, p, q] = [freePoint(0, 0), freePoint(2, 0), freePoint(5, 5)];
  const circle = createElement('circle', { def: { kind: 'center', c: o.id, p: p.id } });
  const radius = createElement('segment', { a: p.id, b: o.id });
  const other = createElement('segment', { a: o.id, b: q.id });
  doc.elements.push(o, p, q, circle, radius, other);
  assert.deepEqual(radiusTarget(doc, circle).points, [p.id]);
  assert.equal(radiusTarget(doc, radius).circle, circle);
  assert.equal(radiusTarget(doc, other), null);
  // 直径の中点が中心の円は、両端を動かす
  const m = createElement('point', { def: { kind: 'mid', a: p.id, b: q.id } });
  const byDiameter = createElement('circle', { def: { kind: 'center', c: m.id, p: q.id } });
  doc.elements.push(m, byDiameter);
  assert.deepEqual(radiusTarget(doc, byDiameter).points, [p.id, q.id]);
  p.locked = true;
  assert.equal(radiusTarget(doc, circle), null);
});

test('グラフの表示範囲の移動と拡大縮小', () => {
  const ax = { ...createGraphDoc().axis, xmin: -4, xmax: 4, ymin: -3, ymax: 5 };
  assert.deepEqual(panRange(ax, 1.02, -0.49), { xmin: -3, xmax: 5, ymin: -3.5, ymax: 4.5 });
  const z = zoomRange(ax, 0.5, { x: 0, y: 1 });
  assert.deepEqual(z, { xmin: -2, xmax: 2, ymin: -1, ymax: 3 });
  assert.equal(zoomRange(ax, 0.01, { x: 0, y: 0 }), null);
  const r = roundRange(ax, zoomRange(ax, 1.1, { x: 0, y: 0 }));
  assert.deepEqual(r, { xmin: -4.4, xmax: 4.4, ymin: -3.3, ymax: 5.5 });
});
