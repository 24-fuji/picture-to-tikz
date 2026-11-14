// 図モードの要素を画面 (SVG) に描く. TikZ の見た目にできるだけ近づける

import { s } from '../util.js';
import {
  cssColor,
  lineWidthPt,
  DASHES,
  fontSizePt,
  positionInfo,
  labelToTeX,
  texToRuns,
  resolveTextMode,
} from '../tex.js';
import {
  angleGeometry,
  angleLabelPoint,
  rightAngleCorners,
  edgeLabelPosition,
  segmentLabelPosition,
  pointLabelPosition,
  smoothControls,
  clipLine,
} from './model.js';
import { LINE_LABEL_AT, lineLabelPosition } from './tikz.js';

export const PT_PER_UNIT = 28.4528; // 1cm = 28.45pt

/** 表示変換: ワールド座標 (cm, y 上向き) ⇔ 画面座標 (px) */
export class View {
  constructor(ppu = 50, ox = 0, oy = 0) {
    this.ppu = ppu;
    this.ox = ox;
    this.oy = oy;
  }

  toScreen(p) {
    return { x: this.ox + p.x * this.ppu, y: this.oy - p.y * this.ppu };
  }

  toWorld(p) {
    return { x: (p.x - this.ox) / this.ppu, y: (this.oy - p.y) / this.ppu };
  }

  /** 1pt あたりの px */
  get ptPx() {
    return this.ppu / PT_PER_UNIT;
  }
}

let measureCtx = null;
const MATH_FONT = '"Latin Modern Math", "Cambria Math", "STIX Two Math", "Times New Roman", serif';
const TEXT_FONT = '"Latin Modern Roman", "Times New Roman", "Hiragino Mincho ProN", "Yu Mincho", serif';

function measure(text, px, italic) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `${italic ? 'italic ' : ''}${px}px ${TEXT_FONT}`;
  return measureCtx.measureText(text).width;
}

/**
 * TeX のラベルを SVG の <text> として描く.
 * anchor: 画面座標の基準点, pos: 配置 (above など), fontPx: 文字サイズ
 * 戻り値: { node, box } (box は画面座標の矩形)
 */
export function renderLabel(tex, anchor, pos, fontPx, color, { rotate = 0 } = {}) {
  const runs = texToRuns(tex);
  const widths = runs.map((r) => measure(r.text, r.shift ? fontPx * 0.7 : fontPx, r.italic));
  const w = widths.reduce((a, b) => a + b, 0);
  const asc = fontPx * 0.72;
  const desc = fontPx * 0.22;
  const sep = fontPx * 0.3333;
  const { dx, dy } = positionInfo(pos);
  const cx = anchor.x + dx * (sep + w / 2);
  const cy = anchor.y - dy * (sep + (asc + desc) / 2);
  const baseline = cy + (asc - desc) / 2;

  const text = s('text', {
    x: cx - w / 2,
    y: baseline,
    'font-size': fontPx,
    fill: color,
    class: 'tex-label',
    transform: rotate ? `rotate(${-rotate} ${anchor.x} ${anchor.y})` : null,
  });
  let shift = 0;
  runs.forEach((r) => {
    const dyShift = (shift - r.shift) * fontPx * 0.38;
    shift = r.shift;
    text.append(
      s(
        'tspan',
        {
          dy: dyShift || null,
          'font-size': r.shift ? fontPx * 0.7 : null,
          'font-style': r.italic ? 'italic' : null,
          'font-family': r.italic ? MATH_FONT : null,
        },
        r.text,
      ),
    );
  });
  const box = { x: cx - w / 2 - sep, y: cy - (asc + desc) / 2 - sep, w: w + 2 * sep, h: asc + desc + 2 * sep };
  return { node: text, box };
}

/** 線の SVG 属性 */
export function strokeAttrs(style, view) {
  if (!style.stroke) return { stroke: 'none' };
  const lwPt = lineWidthPt(style.width);
  const lw = Math.max(1, lwPt * view.ptPx);
  const dash = DASHES.find((d) => d.value === style.dash);
  const pattern = dash?.pattern ? dash.pattern(lwPt).map((v) => Math.max(v * view.ptPx, 1)) : null;
  return {
    stroke: cssColor(style.stroke, style.strokeTint),
    'stroke-width': lw,
    'stroke-dasharray': pattern ? pattern.join(' ') : null,
  };
}

export function fillAttrs(style) {
  if (!style.fill) return { fill: 'none' };
  return { fill: cssColor(style.fill, style.fillTint), 'fill-opacity': style.fillOpacity < 1 ? style.fillOpacity : null };
}

/** 矢印の先端を描く. tip は先端, from は向きを決めるための手前の点 (いずれも画面座標) */
function arrowHead(tip, from, style, view) {
  const lwPt = lineWidthPt(style.width);
  const color = cssColor(style.stroke, style.strokeTint);
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const rot = (x, y) => ({
    x: tip.x + x * Math.cos(ang) - y * Math.sin(ang),
    y: tip.y + x * Math.sin(ang) + y * Math.cos(ang),
  });
  if (style.arrowHead === 'to' || !style.arrowHead) {
    const L = (1.6 + 2.2 * lwPt) * view.ptPx;
    const a = rot(-L, -L * 0.9);
    const b = rot(-L, L * 0.9);
    return s('path', {
      d: `M${a.x},${a.y} Q${rot(-L * 0.2, 0).x},${rot(-L * 0.2, 0).y} ${tip.x},${tip.y} Q${rot(-L * 0.2, 0).x},${rot(-L * 0.2, 0).y} ${b.x},${b.y}`,
      fill: 'none',
      stroke: color,
      'stroke-width': Math.max(1, lwPt * view.ptPx),
      'stroke-linecap': 'round',
    });
  }
  const L = (3 + 4.5 * lwPt) * view.ptPx;
  const W = L * 0.375;
  const inset = style.arrowHead === 'Stealth' ? L * 0.325 : 0;
  const a = rot(-L, -W);
  const b = rot(-L, W);
  const c = rot(-L + inset, 0);
  return s('path', { d: `M${tip.x},${tip.y} L${a.x},${a.y} L${c.x},${c.y} L${b.x},${b.y} Z`, fill: color });
}

export function arrowHeads(pts, style, view) {
  const out = [];
  if (!style.stroke || !style.arrow || style.arrow === 'none' || pts.length < 2) return out;
  if (style.arrow === '->' || style.arrow === '<->') out.push(arrowHead(pts[pts.length - 1], pts[pts.length - 2], style, view));
  if (style.arrow === '<-' || style.arrow === '<->') out.push(arrowHead(pts[0], pts[1], style, view));
  return out;
}

/** TikZ の plot[smooth] と同じ作りの曲線 (画面座標の点列) */
function smoothPath(pts, closed) {
  if (pts.length < 3) return `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}`;
  const d = smoothControls(pts, closed).map(({ c1, c2, p3 }) => ` C${c1.x},${c1.y} ${c2.x},${c2.y} ${p3.x},${p3.y}`);
  return `M${pts[0].x},${pts[0].y}${d.join('')}${closed ? ' Z' : ''}`;
}

const polyPath = (pts, closed) => `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}${closed ? ' Z' : ''}`;

function labelColor(el) {
  return el.style.stroke ? cssColor(el.style.stroke, el.style.strokeTint) : '#000';
}

/**
 * 要素を描画する. g は resolveFigure で求めた現在の形, fig は { doc, geo, extent }.
 * 戻り値 { node, boxes } の boxes はラベルの画面上の矩形 (クリック判定用)
 */
export function renderElement(el, g, view, fig) {
  const node = s('g', { 'data-id': el.id, class: `el el-${el.type}` });
  const boxes = [];
  if (!g) return { node, boxes };
  const fontPx = fontSizePt('normalsize') * view.ptPx;
  const addLabel = (tex, anchorWorld, pos, px = fontPx, extra = {}) => {
    if (!tex) return;
    const lbl = renderLabel(tex, view.toScreen(anchorWorld), pos, px, labelColor(el), extra);
    node.append(lbl.node);
    boxes.push(lbl.box);
  };
  const line = (a, b) => s('path', { d: `M${a.x},${a.y} L${b.x},${b.y}`, fill: 'none', ...strokeAttrs(el.style, view) });

  switch (el.type) {
    case 'point': {
      const c = view.toScreen(g);
      const color = labelColor(el);
      if (el.dot) {
        const r = Math.max(2, el.size * view.ptPx);
        node.append(
          s('circle', {
            cx: c.x,
            cy: c.y,
            r,
            fill: el.hollow ? '#fff' : color,
            stroke: el.hollow ? color : 'none',
            'stroke-width': el.hollow ? Math.max(1, 0.4 * view.ptPx) : null,
          }),
        );
      } else {
        // 点を打たない点も、編集できるよう画面にだけ小さく出す (TikZ には出ない)
        node.append(s('circle', { cx: c.x, cy: c.y, r: 3, class: 'ghost-point' }));
      }
      // TikZ ではノードは円の中心から配置される
      addLabel(labelToTeX(el.label, el.labelMode), g, pointLabelPosition(fig.doc, fig.geo, el));
      if (el.def.kind !== 'free' && el.def.kind !== 'on') node.classList.add('dependent');
      break;
    }
    case 'segment': {
      const a = view.toScreen(g.p1);
      const b = view.toScreen(g.p2);
      node.append(line(a, b), ...arrowHeads([a, b], el.style, view));
      const lab = labelToTeX(el.label, el.labelMode);
      if (lab) {
        const mid = { x: (g.p1.x + g.p2.x) / 2, y: (g.p1.y + g.p2.y) / 2 };
        if (el.sloped) {
          let ang = (Math.atan2(g.p2.y - g.p1.y, g.p2.x - g.p1.x) * 180) / Math.PI;
          if (ang > 90) ang -= 180;
          if (ang < -90) ang += 180;
          const pos = el.labelPos === 'auto' ? 'above' : el.labelPos;
          // sloped: 線に沿って回転. 位置は線の法線方向
          const lbl = renderLabel(lab, view.toScreen(mid), pos, fontPx, labelColor(el), { rotate: ang });
          node.append(lbl.node);
          boxes.push(lbl.box);
        } else {
          addLabel(lab, mid, segmentLabelPosition(el, g));
        }
      }
      break;
    }
    case 'line': {
      const ends = clipLine(g, fig.extent);
      if (!ends) break;
      const [a, b] = ends.map((p) => view.toScreen(p));
      node.append(line(a, b), ...arrowHeads([a, b], el.style, view));
      const at = { x: ends[0].x + (ends[1].x - ends[0].x) * LINE_LABEL_AT, y: ends[0].y + (ends[1].y - ends[0].y) * LINE_LABEL_AT };
      addLabel(labelToTeX(el.label, el.labelMode), at, lineLabelPosition(ends));
      break;
    }
    case 'polygon': {
      const pts = g.pts.map((p) => view.toScreen(p));
      const d = el.smooth ? smoothPath(pts, el.closed) : polyPath(pts, el.closed);
      node.append(
        s('path', {
          d,
          ...strokeAttrs(el.style, view),
          ...(el.closed ? fillAttrs(el.style) : { fill: 'none' }),
          'stroke-linejoin': 'miter',
        }),
      );
      if (!el.closed) node.append(...arrowHeads(pts, el.style, view));
      if (!el.smooth) {
        const edges = el.closed ? g.pts.length : g.pts.length - 1;
        for (let i = 0; i < edges; i++) {
          const p = g.pts[i];
          const q = g.pts[(i + 1) % g.pts.length];
          addLabel(labelToTeX(el.edgeLabels[i], el.labelMode), { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, edgeLabelPosition(g.pts, i, el.closed));
        }
      }
      break;
    }
    case 'rect': {
      const a = view.toScreen(g.p1);
      const b = view.toScreen(g.p2);
      const r = el.rounded ? el.rounded * view.ptPx : null;
      node.append(
        s('rect', {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          width: Math.abs(a.x - b.x),
          height: Math.abs(a.y - b.y),
          rx: r,
          ...strokeAttrs(el.style, view),
          ...fillAttrs(el.style),
        }),
      );
      break;
    }
    case 'circle': {
      const c = view.toScreen(g.c);
      node.append(s('circle', { cx: c.x, cy: c.y, r: g.r * view.ppu, ...strokeAttrs(el.style, view), ...fillAttrs(el.style) }));
      break;
    }
    case 'ellipse': {
      const c = view.toScreen(g.c);
      node.append(s('ellipse', { cx: c.x, cy: c.y, rx: g.rx * view.ppu, ry: g.ry * view.ppu, ...strokeAttrs(el.style, view), ...fillAttrs(el.style) }));
      break;
    }
    case 'angle': {
      const o = view.toScreen(g.o);
      if (el.kind === 'right') {
        const [p1, p2, p3] = rightAngleCorners(g).map((p) => view.toScreen(p));
        if (el.style.fill) node.append(s('path', { d: polyPath([o, p1, p2, p3], true), stroke: 'none', ...fillAttrs(el.style) }));
        node.append(s('path', { d: polyPath([p1, p2, p3], false), fill: 'none', ...strokeAttrs(el.style, view) }));
      } else {
        const { start, end, r } = angleGeometry(g);
        const arc = (radius) => {
          const R = radius * view.ppu;
          const sa = (start * Math.PI) / 180;
          const ea = (end * Math.PI) / 180;
          const p1 = { x: o.x + R * Math.cos(sa), y: o.y - R * Math.sin(sa) };
          const p2 = { x: o.x + R * Math.cos(ea), y: o.y - R * Math.sin(ea) };
          const large = end - start > 180 ? 1 : 0;
          return { d: `M${p1.x},${p1.y} A${R},${R} 0 ${large} 0 ${p2.x},${p2.y}`, p1, p2 };
        };
        const main = arc(r);
        if (el.style.fill) node.append(s('path', { d: `M${o.x},${o.y} L${main.d.slice(1)} Z`, stroke: 'none', ...fillAttrs(el.style) }));
        node.append(s('path', { d: main.d, fill: 'none', ...strokeAttrs(el.style, view) }));
        if (el.kind === 'double') node.append(s('path', { d: arc(Math.max(0.05, r - 0.08)).d, fill: 'none', ...strokeAttrs(el.style, view) }));
        if (el.style.arrow !== 'none') {
          // 弧の端の接線方向に矢印を付ける
          const tangent = (p, deg, sign) => {
            const a = (deg * Math.PI) / 180;
            return { x: p.x + sign * Math.sin(a) * 10, y: p.y + sign * Math.cos(a) * 10 };
          };
          if (el.style.arrow === '->' || el.style.arrow === '<->') node.append(arrowHead(main.p2, tangent(main.p2, end, 1), el.style, view));
          if (el.style.arrow === '<-' || el.style.arrow === '<->') node.append(arrowHead(main.p1, tangent(main.p1, start, -1), el.style, view));
        }
      }
      addLabel(labelToTeX(el.label, el.labelMode), angleLabelPoint(el, g), 'center');
      break;
    }
    case 'text': {
      const tex = labelToTeX(el.text, el.mode);
      const px = fontSizePt(el.size) * view.ptPx;
      addLabel(tex || ' ', g, el.pos, px, { rotate: el.rotate });
      if (!tex) node.append(s('circle', { ...view.toScreen(g), r: 3, fill: '#aaa' }));
      node.dataset.mode = resolveTextMode(el.text, el.mode);
      break;
    }
    default:
  }
  if (!el.visible) node.setAttribute('display', 'none');
  return { node, boxes };
}
