// 図モードの要素を画面 (SVG) に描く. TikZ の見た目にできるだけ近づける

import { s } from '../util.js';
import {
  cssColor,
  lineWidthPt,
  DASHES,
  fontSizePt,
  positionInfo,
  labelToTeX,
  labelShift,
  plainText,
  resolveTextMode,
} from '../tex.js';
import { measureLabel, INNER_SEP } from '../labels.js';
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
    // 図の拡大率 (TikZ の scale). 座標だけが scale 倍になり、文字や線の太さ (pt) は変わらない
    this.scale = 1;
  }

  toScreen(p) {
    return { x: this.ox + p.x * this.ppu, y: this.oy - p.y * this.ppu };
  }

  toWorld(p) {
    return { x: (p.x - this.ox) / this.ppu, y: (this.oy - p.y) / this.ppu };
  }

  /** 1pt あたりの px (1 目盛り = scale cm) */
  get ptPx() {
    return this.ppu / (PT_PER_UNIT * this.scale);
  }
}

const MATH_FONT = '"Latin Modern Math", "Cambria Math", "STIX Two Math", "Times New Roman", serif';

/**
 * TeX のラベルを TikZ のノードと同じ位置に描く.
 * anchor: 画面座標の基準点 (TikZ の at), pos: 配置 (above など), fontPx: 文字の大きさ (px)
 * ptPx: 1pt あたりの px (省略時は 10pt の文字から求める), outerSep: ノードの outer sep (pt, 線の太さの半分)
 * 戻り値: { node, box } (box はノードの枠の画面上の矩形)
 *
 * TikZ のノード: 文字の箱 (幅 w, 高さ h, 深さ d) の周りに inner sep (0.3333em = 3.333pt) と outer sep をとり、
 * above なら下辺の中央、above right なら左下の角… を基準点に合わせる.
 */
export function renderLabel(tex, anchor, pos, fontPx, color, { rotate = 0, ptPx = fontPx / 10, outerSep = 0.2, depth = null } = {}) {
  const m = measureLabel(tex, fontPx / ptPx);
  const W = m.w * fontPx;
  const H = m.h * fontPx;
  // depth: TikZ の text depth (em) を指定したときは深さをそれに固定する
  const D = (depth ?? m.d) * fontPx;
  // inner sep (0.3333em) は、ノードの文字の大きさではなく図全体の文字 (10pt) で決まる
  const inner = INNER_SEP * 10 * ptPx;
  const sep = inner + outerSep * ptPx;
  const { dx, dy } = positionInfo(pos);
  const left = dx > 0 ? anchor.x + sep : dx < 0 ? anchor.x - sep - W : anchor.x - W / 2;
  const baseline = dy > 0 ? anchor.y - sep - D : dy < 0 ? anchor.y + sep + H : anchor.y + (H - D) / 2;
  const transform = rotate ? `rotate(${-rotate} ${anchor.x} ${anchor.y})` : null;
  let node;
  if (m.html !== null) {
    node = s('foreignObject', {
      x: left,
      y: baseline - m.base * fontPx,
      width: W + 2,
      height: (m.base + m.d) * fontPx + 2,
      class: 'tex-label',
      transform,
    });
    const host = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    host.className = 'lbl-host';
    host.style.fontSize = `${fontPx}px`;
    host.style.color = color;
    host.innerHTML = `<span class="lbl">${m.html}</span>`;
    node.append(host);
  } else {
    node = s('text', { x: left, y: baseline, 'font-size': fontPx, fill: color, class: 'tex-label', transform });
    node.append(s('tspan', { 'font-family': MATH_FONT }, plainText(tex)));
  }
  const box = { x: left - inner, y: baseline - H - inner, w: W + 2 * inner, h: H + D + 2 * inner };
  // 回したときも含めた、画面上で占める範囲
  const t = (-rotate * Math.PI) / 180;
  const corners = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].map(([x, y]) => [
    anchor.x + (x - anchor.x) * Math.cos(t) - (y - anchor.y) * Math.sin(t),
    anchor.y + (x - anchor.x) * Math.sin(t) + (y - anchor.y) * Math.cos(t),
  ]);
  const bounds = {
    minX: Math.min(...corners.map((c) => c[0])),
    maxX: Math.max(...corners.map((c) => c[0])),
    minY: Math.min(...corners.map((c) => c[1])),
    maxY: Math.max(...corners.map((c) => c[1])),
  };
  return { node, box, bounds, width: W, height: H, depth: D };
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

/**
 * TikZ の矢印の形. 長さの単位は pt、x は矢印の向き (0 が線の端), y は横方向.
 * shape: 矢印の線 (SVG のパス) と描き方, shorten: 線の端を矢印の中まで引っ込める長さ
 * (pgfcorearrows.code.tex の stealth、pgflibraryarrows.meta.code.tex の Computer Modern Rightarrow・Stealth・Latex と同じ寸法)
 */
export function tikzArrowShape(head, lw) {
  if (head === 'stealth') {
    // 軸の矢印 (pgfplots の -stealth): 先端が線の端、根元 (0,0) まで線が届く
    const a = 0.28 + 0.3 * lw;
    const o = -5 * a;
    return { pts: [[0, 0], [o - 3 * a, 4 * a], [o, 0], [o - 3 * a, -4 * a]], fill: true, shorten: 5 * a };
  }
  if (head === 'Stealth') {
    const L = 3 + 4.5 * lw;
    const W = 0.75 * L;
    const inset = 0.325 * L;
    const alw = Math.min(lw, 0.25 * (L - inset));
    const yc = 0.5 * alw * Math.sqrt(1 + 4 * (inset / W) ** 2);
    return { pts: [[0, 0], [-L, W / 2], [-L + inset, 0], [-L, -W / 2]], fill: true, shorten: L - inset - yc + 0.25 * alw };
  }
  if (head === 'Latex') {
    const L = 3 + 4.5 * lw;
    const W = 0.75 * L;
    const alw = Math.min(lw, 0.2 * L);
    const xc = Math.sqrt(1 + 9 * (L / W) ** 2) * alw;
    const td = L - 0.5 * xc - 0.5 * alw;
    const n = Math.hypot(0.3 * L, 0.2333333 * W);
    const tb = 0.5 * W - 0.5 * (((0.2333333 * W) / n + 1) / ((0.3 * L) / n)) * alw;
    const o = -(L - 0.5 * alw); // 矢印の原点 (先端が線の端に来るように)
    const P = (x, y) => [o + x, y];
    return {
      curve: [P(td, 0), P(0.877192 * td, 0.077922 * tb), P(0.337381 * td, 0.51948 * tb), P(0, tb), P(0, -tb), P(0.337381 * td, -0.51948 * tb), P(0.877192 * td, -0.077922 * tb), P(td, 0)],
      fill: true,
      strokeWidth: alw,
      shorten: L - 0.5 * alw,
    };
  }
  // 標準の矢印 (->): arrows.meta の Computer Modern Rightarrow (線の太さで描く曲線、端は丸い)
  const len = 1.6 + 2.2 * lw;
  const td = len - lw;
  const tb = 2.096774 * len - lw;
  const o = -0.5 * lw; // 矢印の原点 (先端の丸みが線の端に来るように)
  const P = (x, y) => [o + x, y];
  return {
    curve: [P(-td, 0.5 * tb), P(-0.81731 * td, 0.2 * tb), P(-0.41019 * td, 0.05833333 * tb), P(0, 0), P(-0.41019 * td, -0.05833333 * tb), P(-0.81731 * td, -0.2 * tb), P(-td, -0.5 * tb)],
    open: true,
    strokeWidth: lw,
    shorten: lw,
  };
}

/** 矢印を描く. tip は線の端, from は向きを決めるための手前の点 (画面座標), lw は線の太さ (pt) */
export function arrowTip(head, tip, from, lw, color, ptPx) {
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / len;
  const uy = (tip.y - from.y) / len;
  const shape = tikzArrowShape(head, lw);
  const P = ([x, y]) => `${tip.x + (x * ux - y * uy) * ptPx},${tip.y + (x * uy + y * ux) * ptPx}`;
  let d;
  if (shape.pts) d = `M${shape.pts.map(P).join(' L')} Z`;
  else {
    const c = shape.curve;
    d = `M${P(c[0])} C${P(c[1])} ${P(c[2])} ${P(c[3])}`;
    if (shape.open) d += ` C${P(c[4])} ${P(c[5])} ${P(c[6])}`;
    else d += ` L${P(c[4])} C${P(c[5])} ${P(c[6])} ${P(c[7])} Z`;
  }
  const node = s('path', {
    d,
    fill: shape.open ? 'none' : color,
    stroke: shape.strokeWidth ? color : 'none',
    'stroke-width': shape.strokeWidth ? shape.strokeWidth * ptPx : null,
    'stroke-linecap': shape.open ? 'round' : null,
    'stroke-linejoin': shape.open ? 'round' : 'miter',
  });
  // 線は矢印の中で止める
  const end = { x: tip.x - ux * shape.shorten * ptPx, y: tip.y - uy * shape.shorten * ptPx };
  return { node, end };
}

/**
 * 折れ線 pts の端に、style の矢印を付ける. 戻り値 { nodes, pts } の pts は矢印の中で止めた点列
 */
export function arrowEnds(pts, style, view) {
  const out = { nodes: [], pts };
  if (!style.stroke || !style.arrow || style.arrow === 'none' || pts.length < 2) return out;
  const lw = lineWidthPt(style.width);
  const color = cssColor(style.stroke, style.strokeTint);
  const head = style.arrowHead || 'to';
  const res = [...pts];
  if (style.arrow === '->' || style.arrow === '<->') {
    const t = arrowTip(head, pts[pts.length - 1], pts[pts.length - 2], lw, color, view.ptPx);
    out.nodes.push(t.node);
    res[res.length - 1] = t.end;
  }
  if (style.arrow === '<-' || style.arrow === '<->') {
    const t = arrowTip(head, pts[0], pts[1], lw, color, view.ptPx);
    out.nodes.push(t.node);
    res[0] = t.end;
  }
  out.pts = res;
  return out;
}

/** 中心 o (画面座標)、半径 R (px) の弧. 角度は度で、反時計回り (y 上向き) */
function arcBetween(o, R, start, end) {
  const sa = (start * Math.PI) / 180;
  const ea = (end * Math.PI) / 180;
  const p1 = { x: o.x + R * Math.cos(sa), y: o.y - R * Math.sin(sa) };
  const p2 = { x: o.x + R * Math.cos(ea), y: o.y - R * Math.sin(ea) };
  return { d: `M${p1.x},${p1.y} A${R},${R} 0 ${end - start > 180 ? 1 : 0} 0 ${p2.x},${p2.y}`, p1, p2 };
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
  // パスの途中に置くノードは線の太さを引き継ぐ (outer sep = 線の太さの半分)
  const onPath = { outerSep: (el.style?.stroke ? lineWidthPt(el.style.width) : 0.4) / 2 };
  // key: ドラッグで動かせるラベルの名前 (el.labelShift[key] の分だけずらして描く)
  const addLabel = (tex, anchorWorld, pos, px = fontPx, extra = {}, key = 'main') => {
    if (!tex) return;
    const a = view.toScreen(anchorWorld);
    const sh = key ? labelShift(el, key) : null;
    if (sh) {
      a.x += sh.x * view.ptPx;
      a.y -= sh.y * view.ptPx;
    }
    const lbl = renderLabel(tex, a, pos, px, labelColor(el), { ptPx: view.ptPx, ...extra });
    node.append(lbl.node);
    boxes.push({ ...lbl.box, key });
  };
  const line = (a, b) => s('path', { d: `M${a.x},${a.y} L${b.x},${b.y}`, fill: 'none', ...strokeAttrs(el.style, view) });

  switch (el.type) {
    case 'point': {
      const c = view.toScreen(g);
      const color = labelColor(el);
      if (el.dot) {
        // circle[radius=..pt] は図の拡大率 (scale) でも大きさが変わる
        const r = Math.max(2, el.size * view.ptPx * view.scale);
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
      const arr = arrowEnds([view.toScreen(g.p1), view.toScreen(g.p2)], el.style, view);
      node.append(line(...arr.pts), ...arr.nodes);
      const lab = labelToTeX(el.label, el.labelMode);
      if (lab) {
        const mid = { x: (g.p1.x + g.p2.x) / 2, y: (g.p1.y + g.p2.y) / 2 };
        if (el.sloped) {
          let ang = (Math.atan2(g.p2.y - g.p1.y, g.p2.x - g.p1.x) * 180) / Math.PI;
          if (ang > 90) ang -= 180;
          if (ang < -90) ang += 180;
          const pos = el.labelPos === 'auto' ? 'above' : el.labelPos;
          // sloped: 線に沿って回転. 位置は線の法線方向
          const lbl = renderLabel(lab, view.toScreen(mid), pos, fontPx, labelColor(el), { rotate: ang, ptPx: view.ptPx, ...onPath });
          node.append(lbl.node);
          boxes.push({ ...lbl.box, key: null });
        } else {
          addLabel(lab, mid, segmentLabelPosition(el, g), fontPx, onPath);
        }
      }
      break;
    }
    case 'line': {
      const ends = clipLine(g, fig.extent);
      if (!ends) break;
      const arr = arrowEnds(ends.map((p) => view.toScreen(p)), el.style, view);
      node.append(line(...arr.pts), ...arr.nodes);
      const at = { x: ends[0].x + (ends[1].x - ends[0].x) * LINE_LABEL_AT, y: ends[0].y + (ends[1].y - ends[0].y) * LINE_LABEL_AT };
      addLabel(labelToTeX(el.label, el.labelMode), at, lineLabelPosition(ends), fontPx, onPath);
      break;
    }
    case 'polygon': {
      const arr = el.closed ? { nodes: [], pts: g.pts.map((p) => view.toScreen(p)) } : arrowEnds(g.pts.map((p) => view.toScreen(p)), el.style, view);
      const pts = arr.pts;
      const d = el.smooth ? smoothPath(pts, el.closed) : polyPath(pts, el.closed);
      node.append(
        s('path', {
          d,
          ...strokeAttrs(el.style, view),
          ...(el.closed ? fillAttrs(el.style) : { fill: 'none' }),
          'stroke-linejoin': 'miter',
        }),
      );
      node.append(...arr.nodes);
      if (!el.smooth) {
        const edges = el.closed ? g.pts.length : g.pts.length - 1;
        for (let i = 0; i < edges; i++) {
          const p = g.pts[i];
          const q = g.pts[(i + 1) % g.pts.length];
          addLabel(labelToTeX(el.edgeLabels[i], el.labelMode), { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, edgeLabelPosition(g.pts, i, el.closed), fontPx, onPath, `e${i}`);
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
        const arc = (radius) => arcBetween(o, radius * view.ppu, start, end);
        const main = arc(r);
        if (el.style.fill) node.append(s('path', { d: `M${o.x},${o.y} L${main.d.slice(1)} Z`, stroke: 'none', ...fillAttrs(el.style) }));
        // 矢印: 弧の端の接線の向きに付け、弧は矢印の中で止める
        let [a0, a1] = [start, end];
        if (el.style.stroke && el.style.arrow && el.style.arrow !== 'none') {
          const lw = lineWidthPt(el.style.width);
          const color = cssColor(el.style.stroke, el.style.strokeTint);
          const head = el.style.arrowHead || 'to';
          const R = r * view.ppu;
          const tip = (p, deg, sign) => {
            const t = (deg * Math.PI) / 180;
            const from = { x: p.x + sign * Math.sin(t) * 10, y: p.y + sign * Math.cos(t) * 10 };
            const res = arrowTip(head, p, from, lw, color, view.ptPx);
            node.append(res.node);
            return (Math.hypot(res.end.x - p.x, res.end.y - p.y) / R) * (180 / Math.PI);
          };
          if (el.style.arrow === '->' || el.style.arrow === '<->') a1 -= tip(main.p2, end, 1);
          if (el.style.arrow === '<-' || el.style.arrow === '<->') a0 += tip(main.p1, start, -1);
        }
        const drawn = a0 === start && a1 === end ? main : arcBetween(o, r * view.ppu, a0, a1);
        node.append(s('path', { d: drawn.d, fill: 'none', ...strokeAttrs(el.style, view) }));
        if (el.kind === 'double') node.append(s('path', { d: arc(Math.max(0.05, r - 0.08)).d, fill: 'none', ...strokeAttrs(el.style, view) }));
      }
      addLabel(labelToTeX(el.label, el.labelMode), angleLabelPoint(el, g), 'center');
      break;
    }
    case 'text': {
      const tex = labelToTeX(el.text, el.mode);
      const px = fontSizePt(el.size) * view.ptPx;
      addLabel(tex || ' ', g, el.pos, px, { rotate: el.rotate }, null);
      if (!tex) node.append(s('circle', { ...view.toScreen(g), r: 3, fill: '#aaa' }));
      node.dataset.mode = resolveTextMode(el.text, el.mode);
      break;
    }
    default:
  }
  if (!el.visible) node.setAttribute('display', 'none');
  return { node, boxes };
}
