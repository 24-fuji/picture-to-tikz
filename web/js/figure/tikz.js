// 図モードの要素 → TikZ コード変換 (DOM 非依存)

import { fmt } from '../util.js';
import { ColorRegistry, arrowOption, labelToTeX, needsUnicodeEngine, directionToPosition, needsAmssymb, labelShift, shiftOptions } from '../tex.js';
import {
  resolveFigure,
  figureExtent,
  clipLine,
  displayName,
  angleGeometry,
  angleLabelPoint,
  rightAngleCorners,
  edgeLabelPosition,
  segmentLabelPosition,
  segmentLabelDirection,
  pointLabelPosition,
} from './model.js';

/** 直線のラベルを置く位置 (端から 92%) */
export const LINE_LABEL_AT = 0.92;

/** 直線のラベルの向き (線の上側) */
export function lineLabelPosition([p, q]) {
  const d = segmentLabelDirection(p, q);
  return directionToPosition(d.x, d.y);
}

/** \coordinate の名前を重複しないように払い出す */
class NameRegistry {
  constructor() {
    this.used = new Set();
    this.counter = 0;
  }

  take(label) {
    let base = String(label || '')
      .replace(/\\[A-Za-z]+/g, '')
      .replace(/'/g, 'p')
      .replace(/[^A-Za-z0-9]/g, '');
    if (!base) {
      do this.counter += 1;
      while (this.used.has(`P${this.counter}`));
      base = `P${this.counter}`;
    }
    let name = base;
    for (let i = 2; this.used.has(name); i++) name = `${base}${i}`;
    this.used.add(name);
    return name;
  }
}

class Context {
  constructor(doc, digits) {
    this.doc = doc;
    this.digits = digits;
    this.geo = resolveFigure(doc);
    this.extent = figureExtent(doc, this.geo);
    this.colors = new ColorRegistry();
    this.libraries = new Set();
    this.names = new NameRegistry();
    this.pointNames = new Map(); // 点の id → \\coordinate の名前
  }

  /** ドラッグで動かしたラベルの xshift / yshift (ノードのずらしは図の拡大率に関係なく pt のまま) */
  shift(el, key = 'main') {
    return shiftOptions(labelShift(el, key));
  }

  /** 点の参照: 名前を付けた点は "(A)"、それ以外は座標 */
  ref(id) {
    return this.pointNames.has(id) ? `(${this.pointNames.get(id)})` : this.c(this.geo.get(id));
  }

  n(v) {
    return fmt(v, this.digits);
  }

  c(p) {
    return `(${this.n(p.x)},${this.n(p.y)})`;
  }

  color(color, tint) {
    return this.colors.name(color, tint);
  }
}

const opts = (list) => (list.length ? `[${list.join(', ')}]` : '');

/** 線のスタイル (色・太さ・線種・矢印) */
function strokeOptions(style, ctx, { arrows = false } = {}) {
  const o = [];
  if (style.stroke && !(style.stroke === 'black' && style.strokeTint >= 100)) {
    o.push(ctx.color(style.stroke, style.strokeTint));
  }
  if (style.width && style.width !== 'thin') o.push(style.width);
  if (style.dash && style.dash !== 'solid') o.push(style.dash);
  if (arrows) {
    const a = arrowOption(style.arrow, style.arrowHead);
    if (a) {
      o.push(a.option);
      if (a.library) ctx.libraries.add(a.library);
    }
  }
  return o;
}

/** \draw / \fill / \path の選択とオプション */
function pathCommand(style, ctx, { fillable = true, arrows = false } = {}) {
  const hasStroke = !!style.stroke;
  const hasFill = fillable && !!style.fill;
  const o = hasStroke ? strokeOptions(style, ctx, { arrows }) : [];
  if (hasFill) {
    const fc = ctx.color(style.fill, style.fillTint);
    if (hasStroke) o.push(`fill=${fc}`);
    else o.unshift(fc);
    if (style.fillOpacity < 1) o.push(`fill opacity=${fmt(style.fillOpacity)}`);
  }
  const cmd = hasStroke ? '\\draw' : hasFill ? '\\fill' : '\\path';
  return `${cmd}${opts(o)}`;
}

/** ラベル用ノードの色 (要素の線の色に合わせる) */
function labelColor(el, ctx) {
  const { stroke, strokeTint } = el.style;
  if (!stroke || (stroke === 'black' && strokeTint >= 100)) return [];
  return [ctx.color(stroke, strokeTint)];
}

const node = (options, content) => `node${opts(options)} {${content}}`;

function pointToTikz(el, ctx) {
  const ref = ctx.ref(el.id);
  const color = el.style.stroke ? ctx.color(el.style.stroke, el.style.strokeTint) : 'black';
  const colorOpt = color === 'black' ? [] : [color];
  const label = labelToTeX(el.label, el.labelMode);
  const pos = pointLabelPosition(ctx.doc, ctx.geo, el);
  const sh = ctx.shift(el);
  if (!el.dot) return label ? [`\\node${opts([pos, ...sh, ...colorOpt])} at ${ref} {${label}};`] : [];
  const radius = `circle[radius=${fmt(el.size, 1)}pt]`;
  const tail = label ? ` ${node([pos, ...sh], label)}` : '';
  if (el.hollow) return [`\\draw${opts([...colorOpt, 'fill=white'])} ${ref} ${radius}${tail};`];
  return [`\\fill${opts(colorOpt)} ${ref} ${radius}${tail};`];
}

function segmentToTikz(el, ctx, g) {
  const label = labelToTeX(el.label, el.labelMode);
  let mid = ' -- ';
  if (label) {
    const pos = el.sloped ? (el.labelPos === 'auto' ? 'above' : el.labelPos) : segmentLabelPosition(el, g);
    mid = ` -- ${node(el.sloped ? [pos, 'sloped'] : [pos, ...ctx.shift(el)], label)} `;
  }
  return [`${pathCommand(el.style, ctx, { fillable: false, arrows: true })} ${ctx.ref(el.a)}${mid}${ctx.ref(el.b)};`];
}

/** 直線・半直線は図全体を少し広げた範囲で切って線分として描く */
function lineToTikz(el, ctx, g) {
  const ends = clipLine(g, ctx.extent);
  if (!ends) return [];
  const label = labelToTeX(el.label, el.labelMode);
  const pos = lineLabelPosition(ends);
  const mid = label ? ` -- ${node([`pos=${LINE_LABEL_AT}`, pos, ...ctx.shift(el)], label)} ` : ' -- ';
  return [`${pathCommand(el.style, ctx, { fillable: false, arrows: true })} ${ctx.c(ends[0])}${mid}${ctx.c(ends[1])};`];
}

function polygonToTikz(el, ctx, g) {
  const pts = g.pts;
  const lines = [];
  const cmd = pathCommand(el.style, ctx, { fillable: el.closed, arrows: !el.closed });
  const edgeLabels = pts.map((_, i) => labelToTeX(el.edgeLabels[i], el.labelMode));
  const refs = el.points.map((id) => ctx.ref(id));
  if (el.smooth) {
    lines.push(`${cmd} plot[${el.closed ? 'smooth cycle' : 'smooth'}] coordinates {${refs.join(' ')}};`);
    return lines;
  }
  // 辺ラベルはパス上のノードなので、パスの色を自動で引き継ぐ
  const parts = [];
  const edgeCount = el.closed ? pts.length : pts.length - 1;
  for (let i = 0; i < edgeCount; i++) {
    const target = i + 1 < pts.length ? refs[i + 1] : 'cycle';
    const lab = edgeLabels[i];
    parts.push(lab ? `-- ${node([edgeLabelPosition(pts, i, el.closed), ...ctx.shift(el, `e${i}`)], lab)} ${target}` : `-- ${target}`);
  }
  const oneLine = `${cmd} ${refs[0]} ${parts.join(' ')};`;
  if (oneLine.length <= 90 || parts.length < 2) {
    lines.push(oneLine);
  } else {
    // 長くなる場合は辺ごとに改行して読みやすくする
    lines.push(`${cmd} ${refs[0]} ${parts[0]}`);
    parts.slice(1).forEach((part, k) => lines.push(`    ${part}${k === parts.length - 2 ? ';' : ''}`));
  }
  return lines;
}

function rectToTikz(el, ctx) {
  let cmd = pathCommand(el.style, ctx);
  if (el.rounded > 0) {
    cmd = cmd.includes('[')
      ? cmd.replace(']', `, rounded corners=${fmt(el.rounded, 1)}pt]`)
      : `${cmd}[rounded corners=${fmt(el.rounded, 1)}pt]`;
  }
  return [`${cmd} ${ctx.ref(el.a)} rectangle ${ctx.ref(el.b)};`];
}

function circleToTikz(el, ctx, g) {
  const center = el.def.kind === 'three' ? ctx.c(g.c) : ctx.ref(el.def.c);
  return [`${pathCommand(el.style, ctx)} ${center} circle[radius=${ctx.n(g.r)}];`];
}

function ellipseToTikz(el, ctx, g) {
  return [`${pathCommand(el.style, ctx)} ${ctx.ref(el.c)} ellipse[x radius=${ctx.n(g.rx)}, y radius=${ctx.n(g.ry)}];`];
}

function angleToTikz(el, ctx, g) {
  const lines = [];
  const { start, end, r } = angleGeometry(g);
  const s = fmt(start, 1);
  const e = fmt(end, 1);
  const o = ctx.ref(el.o);
  const stroke = { ...el.style, fill: null };
  if (el.kind === 'right') {
    const [p1, p2, p3] = rightAngleCorners(g);
    if (el.style.fill) {
      lines.push(`${pathCommand({ ...el.style, stroke: null }, ctx)} ${o} -- ${ctx.c(p1)} -- ${ctx.c(p2)} -- ${ctx.c(p3)} -- cycle;`);
    }
    if (el.style.stroke) lines.push(`${pathCommand(stroke, ctx)} ${ctx.c(p1)} -- ${ctx.c(p2)} -- ${ctx.c(p3)};`);
  } else {
    const arc = (radius) => `arc[start angle=${s}, end angle=${e}, radius=${ctx.n(radius)}]`;
    if (el.style.fill) {
      lines.push(`${pathCommand({ ...el.style, stroke: null }, ctx)} ${o} -- ++(${s}:${ctx.n(r)}) ${arc(r)} -- cycle;`);
    }
    if (el.style.stroke) {
      lines.push(`${pathCommand(stroke, ctx, { fillable: false, arrows: true })} ${o} ++(${s}:${ctx.n(r)}) ${arc(r)};`);
      if (el.kind === 'double') {
        const r2 = Math.max(0.05, r - 0.08);
        lines.push(`${pathCommand(stroke, ctx, { fillable: false })} ${o} ++(${s}:${ctx.n(r2)}) ${arc(r2)};`);
      }
    }
  }
  const label = labelToTeX(el.label, el.labelMode);
  if (label) lines.push(`\\node${opts([...ctx.shift(el), ...labelColor(el, ctx)])} at ${ctx.c(angleLabelPoint(el, g))} {${label}};`);
  return lines;
}

function textToTikz(el, ctx) {
  const content = labelToTeX(el.text, el.mode);
  if (!content) return [];
  const o = [];
  if (el.pos && el.pos !== 'center') o.push(el.pos);
  if (el.size && el.size !== 'normalsize') o.push(`font=\\${el.size}`);
  o.push(...labelColor(el, ctx));
  if (el.rotate) o.push(`rotate=${fmt(el.rotate, 1)}`);
  return [`\\node${opts(o)} at ${ctx.c(el)} {${content}};`];
}

const CONVERTERS = {
  point: pointToTikz,
  segment: segmentToTikz,
  line: lineToTikz,
  polygon: polygonToTikz,
  rect: rectToTikz,
  circle: circleToTikz,
  ellipse: ellipseToTikz,
  angle: angleToTikz,
  text: textToTikz,
};

/** TikZ で名前 (\\coordinate) として使う点 */
function namedPoints(el) {
  switch (el.type) {
    case 'point':
      return el.dot || el.label.trim() ? [el.id] : [];
    case 'segment':
    case 'rect':
      return [el.a, el.b];
    case 'polygon':
      return el.points;
    case 'circle':
      return el.def.kind === 'three' ? [] : [el.def.c];
    case 'ellipse':
      return [el.c];
    case 'angle':
      return [el.o];
    default:
      return [];
  }
}

/**
 * 図の文書全体を TikZ に変換する.
 * @returns {{code: string, compileSource: string, needsLua: boolean, ranges: {id, start, end}[], requirements: string[]}}
 */
export function generateFigure(doc, { standalone = true, comments = true, digits = 2 } = {}) {
  const ctx = new Context(doc, digits);
  const drawn = doc.elements.filter((el) => el.visible && ctx.geo.get(el.id));
  // 名前の付いた点と、複数の図形で共有する点を先にまとめて \\coordinate にする
  // (重なり順を変えても名前が先に決まるように). 1 つの図形でしか使わない名前なしの点は座標をそのまま書く
  const uses = new Map();
  for (const id of drawn.flatMap(namedPoints)) uses.set(id, (uses.get(id) || 0) + 1);
  const blocks = [];
  for (const el of doc.elements) {
    if (el.type !== 'point' || !uses.has(el.id) || !ctx.geo.get(el.id)) continue;
    if (!el.label.trim() && uses.get(el.id) < 2) continue;
    const name = ctx.names.take(el.label);
    ctx.pointNames.set(el.id, name);
    blocks.push({ id: el.id, lines: [`\\coordinate (${name}) at ${ctx.c(ctx.geo.get(el.id))};`], coord: true });
  }
  for (const el of drawn) {
    const lines = CONVERTERS[el.type]?.(el, ctx, ctx.geo.get(el.id)) ?? [];
    if (lines.length) blocks.push({ id: el.id, name: displayName(el, doc), lines });
  }
  const scale = Number(doc.settings.scale) || 1;
  const envOpts = scale !== 1 ? `[scale=${fmt(scale)}]` : '';
  const needsLua = blocks.some((b) => needsUnicodeEngine(b.lines.join('\n')));
  const libraries = [...ctx.libraries];
  const colorDefs = ctx.colors.definitions();

  const preamble = [];
  if (needsLua) preamble.push('\\usepackage{luatexja} % 日本語用 (LuaLaTeX でコンパイル)');
  if (blocks.some((b) => needsAmssymb(b.lines.join('\n')))) preamble.push('\\usepackage{amssymb}');
  if (libraries.length) preamble.push(`\\usetikzlibrary{${libraries.join(', ')}}`);

  const build = (full, withComments) => {
    const out = [];
    const ranges = [];
    if (full) {
      out.push('\\documentclass[tikz, border=5pt]{standalone}', ...preamble, ...colorDefs, '\\begin{document}');
    } else if (withComments) {
      const req = ['\\usepackage{tikz}', ...preamble.map((l) => l.replace(/ %.*$/, ''))];
      out.push(`% プリアンブルに必要: ${req.join(' ')}`);
      if (needsLua) out.push('% ※ 日本語を含むため LuaLaTeX でコンパイルしてください');
    }
    out.push(`\\begin{tikzpicture}${envOpts}`);
    if (!full) out.push(...colorDefs.map((l) => `  ${l}`));
    blocks.forEach((b, i) => {
      if (b.coord && withComments && !blocks[i - 1]?.coord) out.push('  % 点');
      const start = out.length + 1;
      if (withComments && !b.coord) out.push(`  % ${b.name.replace(/\s+/g, ' ')}`);
      out.push(...b.lines.map((l) => `  ${l}`));
      ranges.push({ id: b.id, start, end: out.length });
    });
    if (!blocks.length && withComments) out.push('  % (左の画面で図を描くとここにコードが出ます)');
    out.push('\\end{tikzpicture}');
    if (full) out.push('\\end{document}');
    return { text: `${out.join('\n')}\n`, ranges };
  };

  const shown = build(standalone, comments);
  return {
    code: shown.text,
    ranges: shown.ranges,
    compileSource: build(true, false).text,
    needsLua,
    requirements: ['tikz', ...libraries.map((l) => `tikzlibrary:${l}`)],
  };
}
