// 図モードの要素 → TikZ コード変換 (DOM 非依存)

import { fmt } from '../util.js';
import { ColorRegistry, arrowOption, labelToTeX, needsUnicodeEngine } from '../tex.js';
import {
  displayName,
  angleGeometry,
  angleLabelPoint,
  rightAngleCorners,
  vertexLabelPosition,
  edgeLabelPosition,
  segmentLabelPosition,
} from './model.js';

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
  constructor(digits) {
    this.digits = digits;
    this.colors = new ColorRegistry();
    this.libraries = new Set();
    this.names = new NameRegistry();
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
  const radius = `circle[radius=${fmt(el.size, 1)}pt]`;
  const color = el.style.stroke ? ctx.color(el.style.stroke, el.style.strokeTint) : 'black';
  const colorOpt = color === 'black' ? [] : [color];
  const label = labelToTeX(el.label, el.labelMode);
  const tail = label ? ` ${node([el.labelPos], label)}` : '';
  if (el.hollow) return [`\\draw${opts([...colorOpt, 'fill=white'])} ${ctx.c(el)} ${radius}${tail};`];
  return [`\\fill${opts(colorOpt)} ${ctx.c(el)} ${radius}${tail};`];
}

function segmentToTikz(el, ctx) {
  const label = labelToTeX(el.label, el.labelMode);
  let mid = ' -- ';
  if (label) {
    const pos = el.sloped ? (el.labelPos === 'auto' ? 'above' : el.labelPos) : segmentLabelPosition(el);
    mid = ` -- ${node(el.sloped ? [pos, 'sloped'] : [pos], label)} `;
  }
  return [`${pathCommand(el.style, ctx, { fillable: false, arrows: true })} ${ctx.c(el.p1)}${mid}${ctx.c(el.p2)};`];
}

function polygonToTikz(el, ctx) {
  const pts = el.points;
  if (pts.length < 2) return [];
  const lines = [];
  const cmd = pathCommand(el.style, ctx, { fillable: el.closed, arrows: !el.closed });
  const vertexLabels = pts.map((_, i) => labelToTeX(el.vertexLabels[i], el.labelMode));
  const edgeLabels = pts.map((_, i) => labelToTeX(el.edgeLabels[i], el.labelMode));
  const useNames = vertexLabels.some(Boolean);
  const refs = pts.map((p, i) => {
    if (!useNames) return ctx.c(p);
    const name = ctx.names.take(el.vertexLabels[i]);
    lines.push(`\\coordinate (${name}) at ${ctx.c(p)};`);
    return `(${name})`;
  });

  if (el.smooth) {
    lines.push(`${cmd} plot[${el.closed ? 'smooth cycle' : 'smooth'}] coordinates {${refs.join(' ')}};`);
  } else {
    // 辺ラベルはパス上のノードなので、パスの色を自動で引き継ぐ
    const parts = [];
    const edgeCount = el.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < edgeCount; i++) {
      const target = i + 1 < pts.length ? refs[i + 1] : 'cycle';
      const lab = edgeLabels[i];
      parts.push(lab ? `-- ${node([edgeLabelPosition(pts, i, el.closed)], lab)} ${target}` : `-- ${target}`);
    }
    const oneLine = `${cmd} ${refs[0]} ${parts.join(' ')};`;
    if (oneLine.length <= 90 || parts.length < 2) {
      lines.push(oneLine);
    } else {
      // 長くなる場合は辺ごとに改行して読みやすくする
      lines.push(`${cmd} ${refs[0]} ${parts[0]}`);
      parts.slice(1).forEach((part, k) => lines.push(`    ${part}${k === parts.length - 2 ? ';' : ''}`));
    }
  }

  vertexLabels.forEach((lab, i) => {
    if (!lab) return;
    const pos = vertexLabelPosition(pts, i, el.closed);
    lines.push(`\\node${opts([pos, ...labelColor(el, ctx)])} at ${refs[i]} {${lab}};`);
  });
  return lines;
}

function rectToTikz(el, ctx) {
  const style = { ...el.style };
  let cmd = pathCommand(style, ctx);
  if (el.rounded > 0) {
    cmd = cmd.includes('[')
      ? cmd.replace(']', `, rounded corners=${fmt(el.rounded, 1)}pt]`)
      : `${cmd}[rounded corners=${fmt(el.rounded, 1)}pt]`;
  }
  return [`${cmd} ${ctx.c(el.p1)} rectangle ${ctx.c(el.p2)};`];
}

function circleToTikz(el, ctx) {
  return [`${pathCommand(el.style, ctx)} ${ctx.c(el.c)} circle[radius=${ctx.n(el.r)}];`];
}

function ellipseToTikz(el, ctx) {
  return [`${pathCommand(el.style, ctx)} ${ctx.c(el.c)} ellipse[x radius=${ctx.n(el.rx)}, y radius=${ctx.n(el.ry)}];`];
}

function angleToTikz(el, ctx) {
  const lines = [];
  const { start, end, r } = angleGeometry(el);
  const s = fmt(start, 1);
  const e = fmt(end, 1);
  const stroke = { ...el.style, fill: null };
  if (el.kind === 'right') {
    const [p1, p2, p3] = rightAngleCorners(el);
    if (el.style.fill) {
      lines.push(`${pathCommand({ ...el.style, stroke: null }, ctx)} ${ctx.c(el.o)} -- ${ctx.c(p1)} -- ${ctx.c(p2)} -- ${ctx.c(p3)} -- cycle;`);
    }
    if (el.style.stroke) lines.push(`${pathCommand(stroke, ctx)} ${ctx.c(p1)} -- ${ctx.c(p2)} -- ${ctx.c(p3)};`);
  } else {
    const arc = (radius) => `arc[start angle=${s}, end angle=${e}, radius=${ctx.n(radius)}]`;
    if (el.style.fill) {
      lines.push(`${pathCommand({ ...el.style, stroke: null }, ctx)} ${ctx.c(el.o)} -- ++(${s}:${ctx.n(r)}) ${arc(r)} -- cycle;`);
    }
    if (el.style.stroke) {
      lines.push(`${pathCommand(stroke, ctx, { fillable: false, arrows: true })} ${ctx.c(el.o)} ++(${s}:${ctx.n(r)}) ${arc(r)};`);
      if (el.kind === 'double') {
        const r2 = Math.max(0.05, r - 0.08);
        lines.push(`${pathCommand(stroke, ctx, { fillable: false })} ${ctx.c(el.o)} ++(${s}:${ctx.n(r2)}) ${arc(r2)};`);
      }
    }
  }
  const label = labelToTeX(el.label, el.labelMode);
  if (label) lines.push(`\\node${opts(labelColor(el, ctx))} at ${ctx.c(angleLabelPoint(el))} {${label}};`);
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
  polygon: polygonToTikz,
  rect: rectToTikz,
  circle: circleToTikz,
  ellipse: ellipseToTikz,
  angle: angleToTikz,
  text: textToTikz,
};

export function elementToTikz(el, ctx) {
  return CONVERTERS[el.type]?.(el, ctx) ?? [];
}

/**
 * 図の文書全体を TikZ に変換する.
 * @returns {{code: string, compileSource: string, needsLua: boolean, ranges: {id, start, end}[], requirements: string[]}}
 */
export function generateFigure(doc, { standalone = true, comments = true, digits = 2 } = {}) {
  const ctx = new Context(digits);
  const blocks = [];
  for (const el of doc.elements) {
    if (!el.visible) continue;
    const lines = elementToTikz(el, ctx);
    if (lines.length) blocks.push({ id: el.id, name: displayName(el), lines });
  }
  const scale = Number(doc.settings.scale) || 1;
  const envOpts = scale !== 1 ? `[scale=${fmt(scale)}]` : '';
  const needsLua = blocks.some((b) => needsUnicodeEngine(b.lines.join('\n')));
  const libraries = [...ctx.libraries];
  const colorDefs = ctx.colors.definitions();

  const preamble = [];
  if (needsLua) preamble.push('\\usepackage{luatexja} % 日本語用 (LuaLaTeX でコンパイル)');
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
    for (const b of blocks) {
      const start = out.length + 1;
      if (withComments) out.push(`  % ${b.name.replace(/\s+/g, ' ')}`);
      out.push(...b.lines.map((l) => `  ${l}`));
      ranges.push({ id: b.id, start, end: out.length });
    }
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
