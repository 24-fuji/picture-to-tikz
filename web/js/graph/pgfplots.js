// グラフモード → pgfplots コード変換 (DOM 非依存)

import { fmt } from '../util.js';
import { ColorRegistry, labelToTeX, needsUnicodeEngine, needsAmssymb, plainText, labelShift, shiftOptions } from '../tex.js';
import { parseExpr, toPgf, toTeX, exprToLatex } from './expr.js';
import { SERIES_TYPES, restrictRange, tickStep, axisCrossing } from './model.js';

const opts = (list) => (list.length ? `[${list.join(', ')}]` : '');

function lineOptions(s, colors) {
  const o = [colors.name(s.color)];
  if (s.width && s.width !== 'thin') o.push(s.width);
  if (s.dash && s.dash !== 'solid') o.push(s.dash);
  return o;
}

/** 凡例の TeX. 'auto' は関数の式から y = ... を作る */
export function legendText(s) {
  const text = (s.legend || '').trim();
  if (!text) return '';
  if (text === 'auto') {
    if (s.type !== 'function') return '';
    try {
      return `$y = ${toTeX(parseExpr(s.expr, ['x']))}$`;
    } catch {
      return '';
    }
  }
  return labelToTeX(text, 'auto');
}

/** 一覧に出す読みやすい形 (TeX や計算用の書き方を見せない) */
export function seriesDisplay(s) {
  const math = (src, vars) => plainText(`$${exprToLatex(src, vars)}$`);
  switch (s.type) {
    case 'function':
    case 'area':
      return `y = ${math(s.expr, ['x'])}`;
    case 'parametric':
      return `(${math(s.xexpr, ['t'])}, ${math(s.yexpr, ['t'])})`;
    case 'point':
      return `(${fmt(s.x)}, ${fmt(s.y)})${s.label ? ` ${plainText(s.label)}` : ''}`;
    default:
      return seriesSummary(s);
  }
}

export function seriesSummary(s) {
  switch (s.type) {
    case 'function':
    case 'area':
      return `y = ${s.expr}`;
    case 'parametric':
      return `(${s.xexpr}, ${s.yexpr})`;
    case 'data':
      return `${s.points.length} 点`;
    case 'point':
      return `(${fmt(s.x)}, ${fmt(s.y)})${s.label ? ` ${s.label}` : ''}`;
    case 'line':
      return `${s.orient === 'v' ? 'x' : 'y'} = ${fmt(s.value)}`;
    default:
      return '';
  }
}

function seriesToPgf(s, ax, ctx) {
  const { colors, n } = ctx;
  const lines = [];
  const legend = legendText(s);
  const forget = ctx.anyLegend && !legend ? ['forget plot'] : [];
  const addLegend = () => legend && lines.push(`\\addlegendentry{${legend}}`);
  try {
    switch (s.type) {
      case 'function': {
        const expr = toPgf(parseExpr(s.expr, ['x']));
        const o = [...lineOptions(s, colors), `domain=${n(s.from ?? ax.xmin)}:${n(s.to ?? ax.xmax)}`, `samples=${Math.round(s.samples) || 100}`];
        if (s.restrict) {
          const [lo, hi] = restrictRange(ax);
          o.push(`restrict y to domain=${n(lo)}:${n(hi)}`, 'unbounded coords=jump');
        }
        lines.push(`\\addplot${opts([...o, ...forget])} {${expr}};`);
        addLegend();
        break;
      }
      case 'parametric': {
        const x = toPgf(parseExpr(s.xexpr, ['t']));
        const y = toPgf(parseExpr(s.yexpr, ['t']));
        // t の範囲は 2pi のような式も書ける (pgfplots は domain=0:2*pi をそのまま解釈できる)
        const range = (v) => toPgf(parseExpr(String(v), []));
        const o = [...lineOptions(s, colors), `domain=${range(s.tmin)}:${range(s.tmax)}`, `samples=${Math.round(s.samples) || 100}`, 'variable=t'];
        lines.push(`\\addplot${opts([...o, ...forget])} ({${x}}, {${y}});`);
        addLegend();
        break;
      }
      case 'data': {
        const o = lineOptions(s, colors);
        if (s.mode === 'markers') o.push('only marks');
        if (s.mode !== 'lines') o.push(`mark=${s.mark}`);
        if (s.smooth && s.mode !== 'markers') o.push('smooth');
        const pts = s.points.map((p) => `(${n(p.x)},${n(p.y)})`).join(' ');
        lines.push(`\\addplot${opts([...o, ...forget])} coordinates {${pts}};`);
        addLegend();
        break;
      }
      case 'area': {
        const expr = toPgf(parseExpr(s.expr, ['x']));
        const o = ['draw=none', `fill=${colors.name(s.color)}`, `fill opacity=${fmt(s.opacity)}`, `domain=${n(s.from)}:${n(s.to)}`, `samples=${Math.round(s.samples) || 50}`, 'forget plot'];
        lines.push(`\\addplot${opts(o)} {${expr}} \\closedcycle;`);
        break;
      }
      case 'point': {
        const [bx, by] = ctx.axisBase;
        if (s.drop) {
          const o = [colors.name('gray'), 'dashed'];
          lines.push(`\\draw${opts(o)} (${n(s.x)},${n(by)}) -- (${n(s.x)},${n(s.y)}) -- (${n(bx)},${n(s.y)});`);
        }
        const c = colors.name(s.color);
        const label = labelToTeX(s.label, 'auto');
        const tail = label ? ` node${opts([s.labelPos, ...shiftOptions(labelShift(s))])} {${label}}` : '';
        const cmd = s.hollow ? `\\draw${opts([c, 'fill=white'])}` : `\\fill${opts(c === 'black' ? [] : [c])}`;
        lines.push(`${cmd} (${n(s.x)},${n(s.y)}) circle[radius=2pt]${tail};`);
        break;
      }
      case 'line': {
        const o = lineOptions(s, colors);
        const label = labelToTeX(s.label, 'auto');
        if (s.orient === 'v') {
          const tail = label ? ` node${opts(['below right', ...shiftOptions(labelShift(s))])} {${label}}` : '';
          lines.push(`\\draw${opts(o)} (${n(s.value)},${n(ax.ymin)}) -- (${n(s.value)},${n(ax.ymax)})${tail};`);
        } else {
          const tail = label ? ` node${opts(['above left', ...shiftOptions(labelShift(s))])} {${label}}` : '';
          lines.push(`\\draw${opts(o)} (${n(ax.xmin)},${n(s.value)}) -- (${n(ax.xmax)},${n(s.value)})${tail};`);
        }
        break;
      }
      default:
    }
  } catch (err) {
    return [`% (式を解釈できないため省略: ${String(err.message).replace(/\n/g, ' ')})`];
  }
  return lines;
}

/** 補助線を引く先 (軸の位置) */
function axisBase(ax) {
  if (ax.lines === 'middle') {
    const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    return [clampTo(0, ax.xmin, ax.xmax), clampTo(0, ax.ymin, ax.ymax)];
  }
  return [ax.xmin, ax.ymin];
}

export function generateGraph(doc, { standalone = true, comments = true, digits = 3 } = {}) {
  const ax = doc.axis;
  const colors = new ColorRegistry();
  const n = (v) => fmt(Number(v), digits);
  const visible = doc.series.filter((s) => s.visible);
  const ctx = { colors, n, anyLegend: visible.some((s) => legendText(s)), axisBase: axisBase(ax) };

  // 系列を先に変換 (使う色を集めるため)
  const blocks = visible.map((s) => ({ id: s.id, name: `${SERIES_TYPES[s.type].short}: ${seriesSummary(s)}`, lines: seriesToPgf(s, ax, ctx) }));

  // 画面と同じになるよう、置き方に関わるものはすべて書く:
  // 軸の枠の大きさ (scale only axis)、目盛り間隔、目盛りの数字の書き方、軸の名前の位置
  const a = [];
  a.push('scale only axis', `width=${n(ax.width)}cm, height=${n(ax.height)}cm`);
  if (ax.lines && ax.lines !== 'box') a.push(`axis lines=${ax.lines}`);
  a.push(`xmin=${n(ax.xmin)}, xmax=${n(ax.xmax)}`, `ymin=${n(ax.ymin)}, ymax=${n(ax.ymax)}`);
  if (ax.tickLabels === false) {
    // 目盛りも数字も書かない
    a.push('ticks=none');
  } else {
    // 目盛りの線は描かず、数字だけ書く
    a.push('major tick length=0pt');
    a.push(`xtick distance=${n(tickStep(ax, 'x'))}, ytick distance=${n(tickStep(ax, 'y'))}`);
    a.push('scaled ticks=false, tick label style={/pgf/number format/fixed, /pgf/number format/precision=4, /pgf/number format/1000 sep={}}');
  }
  const xl = labelToTeX(ax.xlabel, 'auto');
  const yl = labelToTeX(ax.ylabel, 'auto');
  if (xl) a.push(`xlabel={${xl}}`);
  if (yl) a.push(`ylabel={${yl}}`);
  // 画面でドラッグして動かした軸の名前・タイトル (y 軸の名前は、枠のときは 90° 回っている)
  const xsh = shiftOptions(labelShift(ax, 'xlabel'));
  const ysh = shiftOptions(labelShift(ax, 'ylabel'), { rotate: ax.lines === 'middle' ? 0 : 90 });
  if (ax.lines === 'middle') {
    // 軸の名前は矢印の先 (x は右、y は上) に置く
    const cross = axisCrossing(ax);
    const fy = (cross.y - ax.ymin) / (ax.ymax - ax.ymin || 1);
    const fx = (cross.x - ax.xmin) / (ax.xmax - ax.xmin || 1);
    if (xl) a.push(`xlabel style={${[`at={(axis description cs:1,${fmt(fy, 4)})}`, 'anchor=west', ...xsh].join(', ')}}`);
    if (yl) a.push(`ylabel style={${[`at={(axis description cs:${fmt(fx, 4)},1)}`, 'anchor=south', ...ysh].join(', ')}}`);
  } else {
    if (xl && xsh.length) a.push(`xlabel style={${xsh.join(', ')}}`);
    if (yl && ysh.length) a.push(`ylabel style={${ysh.join(', ')}}`);
  }
  const title = labelToTeX(ax.title, 'auto');
  if (title) a.push(`title={${title}}`);
  const tsh = shiftOptions(labelShift(ax, 'title'));
  if (title && tsh.length) a.push(`title style={${tsh.join(', ')}}`);
  if (ax.equal) a.push('axis equal image');
  if (ctx.anyLegend && ax.legend !== 'none') {
    a.push(`legend pos=${ax.legend}`, 'legend cell align=left');
    // 画面でドラッグして動かした凡例
    const lsh = shiftOptions(labelShift(ax, 'legend'));
    if (lsh.length) a.push(`legend style={${lsh.join(', ')}}`);
  }

  const extra = [];
  if (ax.origin && ax.lines === 'middle' && ax.xmin < 0 && ax.xmax > 0 && ax.ymin < 0 && ax.ymax > 0) {
    extra.push({ id: null, name: '原点 O', lines: [`\\node${opts(['below left', ...shiftOptions(labelShift(ax, 'origin'))])} at (0,0) {$O$};`] });
  }

  const all = [...blocks, ...extra];
  const needsLua = needsUnicodeEngine([xl, yl, title, ...all.flatMap((b) => b.lines)].join('\n'));
  const colorDefs = colors.definitions();
  const preamble = ['\\usepackage{pgfplots}', '\\pgfplotsset{compat=1.18}'];
  if (needsLua) preamble.unshift('\\usepackage{luatexja} % 日本語用 (LuaLaTeX でコンパイル)');
  if (needsAmssymb([xl, yl, title, ...all.flatMap((b) => b.lines)].join('\n'))) preamble.push('\\usepackage{amssymb}');

  const build = (full, withComments) => {
    const out = [];
    const ranges = [];
    if (full) out.push('\\documentclass[border=5pt]{standalone}', ...preamble, ...colorDefs, '\\begin{document}');
    else if (withComments) {
      out.push(`% プリアンブルに必要: ${preamble.map((l) => l.replace(/ %.*$/, '')).join(' ')}`);
      if (needsLua) out.push('% ※ 日本語を含むため LuaLaTeX でコンパイルしてください');
    }
    out.push('\\begin{tikzpicture}');
    if (!full) out.push(...colorDefs.map((l) => `  ${l}`));
    out.push('  \\begin{axis}[');
    out.push(...a.map((l) => `    ${l},`));
    out.push('  ]');
    for (const b of all) {
      const start = out.length + 1;
      if (withComments) out.push(`    % ${b.name}`);
      out.push(...b.lines.map((l) => `    ${l}`));
      if (b.id) ranges.push({ id: b.id, start, end: out.length });
    }
    out.push('  \\end{axis}', '\\end{tikzpicture}');
    if (full) out.push('\\end{document}');
    return { text: `${out.join('\n')}\n`, ranges };
  };

  const shown = build(standalone, comments);
  return { code: shown.text, ranges: shown.ranges, compileSource: build(true, false).text, needsLua };
}
