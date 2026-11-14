// 立体図形モード → TikZ コード (DOM 非依存)
//
// tikzpicture に x={(..)}, y={(..)}, z={(..)} で視点の向きを与え、座標は (x,y,z) のまま書く.
// 見えない辺は buildScene の判定どおり破線 (または省略) にする.

import { fmt } from '../util.js';
import { ColorRegistry, arrowOption, labelToTeX, needsUnicodeEngine, needsAmssymb, labelShift, shiftOptions } from '../tex.js';
import { resolveSolid, camera, buildScene, displayName, add, sub, mul } from './model.js';

const opts = (list) => (list.length ? `[${list.join(', ')}]` : '');

/** \coordinate の名前を重複しないように払い出す */
class NameRegistry {
  constructor() {
    this.used = new Set();
    this.counter = 0;
  }

  take(label) {
    let base = String(label || '').replace(/\\[A-Za-z]+/g, '').replace(/'/g, 'p').replace(/[^A-Za-z0-9]/g, '');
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
    this.pointNames = new Map();
  }

  n(x) {
    return fmt(x, this.digits);
  }

  c(p) {
    return `(${this.n(p.x)},${this.n(p.y)},${this.n(p.z)})`;
  }

  /** 点 id があれば名前、なければ座標 */
  ref(id, p) {
    return id && this.pointNames.has(id) ? `(${this.pointNames.get(id)})` : this.c(p);
  }

  color(color, tint = 100) {
    return this.colors.name(color, tint);
  }
}

/** 線の色・太さ・線種 */
function strokeOptions(style, ctx, { hidden = false } = {}) {
  const o = [];
  if (style.stroke && !(style.stroke === 'black' && style.strokeTint >= 100)) o.push(ctx.color(style.stroke, style.strokeTint));
  if (style.width && style.width !== 'thin') o.push(style.width);
  if (hidden) o.push('dashed');
  else if (style.dash && style.dash !== 'solid') o.push(style.dash);
  return o;
}

/** 区間の両端の書き方: 線分の端そのものなら点の名前、途中なら座標 */
function pieceEnds(line, run, ctx) {
  const at = (t) => add(line.p1, mul(sub(line.p2, line.p1), t));
  const from = run.t0 < 1e-9 ? ctx.ref(line.ids[0], line.p1) : ctx.c(at(run.t0));
  const to = run.t1 > 1 - 1e-9 ? ctx.ref(line.ids[1], line.p2) : ctx.c(at(run.t1));
  return { from, to };
}

/**
 * 線分の集まりを、つながるものどうし 1 本の折れ線にまとめる. pieces は { from, to } (端の目印) の配列.
 * 戻り値: [{ path: 目印の列, closed }]. 画面 (editor.js) も同じまとめ方で描く (破線の模様の続き方が同じになる)
 */
export function chainPieces(pieces) {
  const rest = [...pieces];
  const out = [];
  while (rest.length) {
    const first = rest.shift();
    const path = [first.from, first.to];
    for (let grown = true; grown; ) {
      grown = false;
      const end = path[path.length - 1];
      const i = rest.findIndex((p) => p.from === end || p.to === end);
      if (i >= 0 && end !== path[0]) {
        const [p] = rest.splice(i, 1);
        path.push(p.from === end ? p.to : p.from);
        grown = true;
      }
    }
    const closed = path.length > 3 && path[path.length - 1] === path[0];
    out.push({ path: closed ? path.slice(0, -1) : path, closed });
  }
  return out;
}

/** 線分の集まりを TikZ のパスにする (閉じれば -- cycle) */
function chains(pieces) {
  return chainPieces(pieces).map(({ path, closed }) => (closed ? `${path.join(' -- ')} -- cycle` : path.join(' -- ')));
}

/** 円 c + r(cos t e1 + sin t e2) の 1 成分 (TikZ の式) */
function circleTerm(c, a, b, ctx) {
  const parts = [];
  if (Math.abs(c) > 1e-9) parts.push(ctx.n(c));
  const term = (k, fn) => {
    if (Math.abs(k) < 1e-9) return;
    const s = ctx.n(Math.abs(k));
    const t = `${s === '1' ? '' : `${s}*`}${fn}(\\t)`;
    parts.push(parts.length ? `${k < 0 ? '- ' : '+ '}${t}` : `${k < 0 ? '-' : ''}${t}`);
  };
  term(a, 'cos');
  term(b, 'sin');
  return parts.length ? `{${parts.join(' ')}}` : '0';
}

function circlePlot(curve, t0, t1, ctx) {
  const { c, r, e1, e2 } = curve;
  const samples = Math.max(6, Math.round(Math.abs(t1 - t0) / 5) + 1);
  const xyz = ['x', 'y', 'z'].map((k) => circleTerm(c[k], r * e1[k], r * e2[k], ctx)).join(', ');
  return `plot[domain=${fmt(t0, 1)}:${fmt(t1, 1)}, samples=${samples}, variable=\\t] (${xyz})`;
}

/** 線分の一部 r (t0〜t1) に付ける矢印: 始点 (t=0) を含めば <、終点 (t=1) を含めば > を残す */
export function runArrow(arrow, r) {
  const atEnd = r.t1 > 1 - 1e-9;
  const atStart = r.t0 < 1e-9;
  const keep = (atStart && arrow.includes('<') ? '<' : '') + '-' + (atEnd && arrow.includes('>') ? '>' : '');
  return keep === '-' ? 'none' : keep;
}

function elementToTikz(el, item, g, ctx, hiddenMode) {
  const lines = [];
  const style = el.style;
  // 面 (見えている面だけ)
  if (style.fill) {
    const fo = [ctx.color(style.fill, style.fillTint)];
    if (style.fillOpacity < 1) fo.push(`fill opacity=${fmt(style.fillOpacity)}`);
    for (const f of [...item.faces].sort((a, b) => a.depth - b.depth)) {
      lines.push(`\\fill${opts(fo)} ${f.pts.map((p, i) => ctx.ref(f.ids?.[i], p)).join(' -- ')} -- cycle;`);
    }
  }
  if (style.stroke) {
    // 線分・辺: 見える部分と見えない部分に分けてまとめる
    const withArrow = el.type === 'segment' && style.arrow && style.arrow !== 'none';
    for (const hidden of [false, true]) {
      if (hidden && hiddenMode === 'none') continue;
      const o = strokeOptions(style, ctx, { hidden });
      if (withArrow) {
        // 矢印は線分の端を含む部分にだけ付ける (見える部分と見えない部分に分かれていても)
        for (const line of item.lines) {
          for (const r of line.runs.filter((x) => x.hidden === hidden)) {
            const p = pieceEnds(line, r, ctx);
            const kind = runArrow(style.arrow, r);
            const a = kind === 'none' ? null : arrowOption(kind, style.arrowHead);
            if (a?.library) ctx.libraries.add(a.library);
            lines.push(`\\draw${opts(a ? [...o, a.option] : o)} ${p.from} -- ${p.to};`);
          }
        }
        continue;
      }
      const pieces = item.lines.flatMap((line) => line.runs.filter((r) => r.hidden === hidden).map((r) => pieceEnds(line, r, ctx)));
      for (const path of chains(pieces)) lines.push(`\\draw${opts(o)} ${path};`);
    }
    // 円 (底面・球の輪郭など)
    for (const curve of item.curves) {
      for (const r of curve.runs) {
        if (r.hidden && hiddenMode === 'none') continue;
        lines.push(`\\draw${opts(strokeOptions(style, ctx, { hidden: r.hidden }))} ${circlePlot(curve, r.t0, r.t1, ctx)};`);
      }
    }
  }
  const color = style.stroke && !(style.stroke === 'black' && style.strokeTint >= 100) ? [ctx.color(style.stroke, style.strokeTint)] : [];
  switch (el.type) {
    case 'point': {
      const label = labelToTeX(el.label, el.labelMode);
      const ref = ctx.ref(el.id, g);
      const sh = shiftOptions(labelShift(el));
      if (el.dot) lines.push(`\\fill${opts(color)} ${ref} circle[radius=${fmt(el.size, 1)}pt]${label ? ` node${opts([item.label, ...sh])} {${label}}` : ''};`);
      else if (label) lines.push(`\\node${opts([item.label, ...sh, ...color])} at ${ref} {${label}};`);
      break;
    }
    case 'segment': {
      const label = labelToTeX(el.label, el.labelMode);
      if (label) lines.push(`\\node${opts([item.label, ...shiftOptions(labelShift(el)), ...color])} at ${ctx.c(mul(add(g.p1, g.p2), 0.5))} {${label}};`);
      break;
    }
    case 'angle': {
      // 弧・直角マークは上の線と円の出力で描いている
      const m = item.angle;
      if (!m) break;
      const label = labelToTeX(el.label, el.labelMode);
      if (label) lines.push(`\\node${opts([...shiftOptions(labelShift(el)), ...color])} at ${ctx.c(m.right ? add(m.pts[1], mul(sub(m.pts[1], g.o), 0.6)) : m.labelAt)} {${label}};`);
      break;
    }
    case 'text': {
      const content = labelToTeX(el.text, el.mode);
      if (!content) break;
      const o = [...color];
      if (el.size && el.size !== 'normalsize') o.push(`font=\\${el.size}`);
      lines.push(`\\node${opts(o)} at ${ctx.c(g)} {${content}};`);
      break;
    }
    default:
  }
  return lines;
}

/** tikzpicture のオプション: x, y, z 軸の単位ベクトルの向き */
export function basisOptions(cam, digits = 3) {
  const b = (e) => `{(${fmt(e.x, digits)}cm,${fmt(e.y, digits)}cm)}`;
  return [`x=${b(cam.ex)}`, `y=${b(cam.ey)}`, `z=${b(cam.ez)}`];
}

/**
 * 立体図形の文書全体を TikZ に変換する.
 * @returns {{code, compileSource, needsLua, ranges, requirements}}
 */
export function generateSolid(doc, { standalone = true, comments = true, digits = 2 } = {}) {
  const ctx = new Context(digits);
  const geo = resolveSolid(doc);
  const cam = camera(doc.settings);
  const scene = buildScene(doc, geo, cam);
  const hiddenMode = doc.settings.hidden || 'dashed';

  // 名前の付いた点と、複数の図形で使う点は \coordinate にまとめる
  const uses = new Map();
  for (const [id, item] of scene) {
    const ids = new Set([...item.lines.flatMap((l) => l.ids), ...item.faces.flatMap((f) => f.ids || [])].filter(Boolean));
    const el = doc.elements.find((x) => x.id === id);
    if (el?.type === 'point' && (el.dot || el.label.trim())) ids.add(id);
    for (const pid of ids) uses.set(pid, (uses.get(pid) || 0) + 1);
  }
  const blocks = [];
  for (const el of doc.elements) {
    if (el.type !== 'point' || !geo.get(el.id) || !uses.has(el.id)) continue;
    if (!el.label.trim() && uses.get(el.id) < 2) continue;
    const name = ctx.names.take(el.label);
    ctx.pointNames.set(el.id, name);
    blocks.push({ id: el.id, lines: [`\\coordinate (${name}) at ${ctx.c(geo.get(el.id))};`], coord: true });
  }
  for (const el of doc.elements) {
    const item = scene.get(el.id);
    if (!item) continue;
    const lines = elementToTikz(el, item, geo.get(el.id), ctx, hiddenMode);
    if (lines.length) blocks.push({ id: el.id, name: displayName(el, doc), lines });
  }

  const envOpts = opts([...basisOptions(cam), 'line join=round']);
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
    if (full) out.push('\\documentclass[tikz, border=5pt]{standalone}', ...preamble, ...colorDefs, '\\begin{document}');
    else if (withComments) {
      const req = ['\\usepackage{tikz}', ...preamble.map((l) => l.replace(/ %.*$/, ''))];
      out.push(`% プリアンブルに必要: ${req.join(' ')}`);
      if (needsLua) out.push('% ※ 日本語を含むため LuaLaTeX でコンパイルしてください');
    }
    out.push(`\\begin{tikzpicture}${envOpts}`);
    if (withComments) out.push(`  % ${cam.oblique ? '斜投影 (見取図)' : '正射影'}: x, y, z 軸の向きを上のオプションで指定しています`);
    if (!full) out.push(...colorDefs.map((l) => `  ${l}`));
    blocks.forEach((b, i) => {
      if (b.coord && withComments && !blocks[i - 1]?.coord) out.push('  % 点');
      const start = out.length + 1;
      if (withComments && !b.coord) out.push(`  % ${b.name.replace(/\s+/g, ' ')}`);
      out.push(...b.lines.map((l) => `  ${l}`));
      ranges.push({ id: b.id, start, end: out.length });
    });
    if (!blocks.length && withComments) out.push('  % (左の画面で立体を描くとここにコードが出ます)');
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
