// 図モードの要素定義と幾何計算 (DOM 非依存)
//
// GeoGebra と同じく、図形は点を参照して作る (線分 AB は点 A, B の id を持つ).
// 点には自由な点・図形上の点・中点・交点などの種類があり、自由な点を動かすと
// それに依存する図形がすべて追従する. 座標は自由な点だけが内部に持つ.

import { uid, dist, pointInPolygon } from '../util.js';
import { directionToPosition, resolveTextMode, plainText, toMonochromeStyle } from '../tex.js';

export const defaultStyle = () => ({
  stroke: 'black', // null で線なし
  strokeTint: 100,
  width: 'thin',
  dash: 'solid',
  arrow: 'none',
  arrowHead: 'to',
  fill: null, // null で塗りなし
  fillTint: 30,
  fillOpacity: 1,
});

export const FIGURE_VERSION = 2;

export function createFigureDoc() {
  return {
    version: FIGURE_VERSION,
    monochrome: true,
    settings: { scale: 1, autoLabel: true },
    elements: [],
  };
}

/** 白黒にする前に作った図 (monochrome の印がないもの) を、1 回だけ白黒にする */
export function monochromeFigure(doc) {
  if (doc.monochrome) return doc;
  for (const el of doc.elements) el.style = toMonochromeStyle(el.style);
  doc.monochrome = true;
  return doc;
}

/** 要素を作る. props で初期値を上書きできる */
export function createElement(type, props = {}) {
  const base = { id: uid(), type, name: '', visible: true, locked: false, style: defaultStyle() };
  const defaults = {
    // def.kind: free {x, y} | on {obj, t} | mid {a, b} | intersect {o1, o2, idx} | regular {a, b, n, k}
    point: { def: { kind: 'free', x: 0, y: 0 }, label: '', labelMode: 'auto', labelPos: 'auto', size: 2, hollow: false, dot: true },
    segment: { a: null, b: null, label: '', labelMode: 'auto', labelPos: 'auto', sloped: false },
    // def.kind: through {a, b} | ray {a, b} | perp {ref, p} | parallel {ref, p} | bisector {a, b} | anglebisector {a, o, b} | tangent {circle, p, idx}
    line: { def: { kind: 'through', a: null, b: null }, label: '', labelMode: 'auto' },
    polygon: { points: [], closed: true, smooth: false, edgeLabels: [], labelMode: 'auto' },
    rect: { a: null, b: null, rounded: 0 },
    // def.kind: center {c, p} | three {a, b, c} | radius {c, r}
    circle: { def: { kind: 'center', c: null, p: null } },
    ellipse: { c: null, rx: 1.5, ry: 1 },
    angle: { a: null, o: null, b: null, radius: 0.5, kind: 'arc', label: '', labelMode: 'auto' },
    text: { x: 0, y: 0, text: 'x', mode: 'auto', pos: 'center', size: 'normalsize', rotate: 0 },
  }[type];
  const style = { ...base.style, ...(props.style || {}) };
  return { ...base, ...structuredClone(defaults), ...props, style };
}

/** 自由な点を作る */
export const freePoint = (x, y, props = {}) => createElement('point', { ...props, def: { kind: 'free', x, y } });

/* ---------------- 参照関係 ---------------- */

/** 要素が直接参照している要素の id */
export function refs(el) {
  const d = el.def || {};
  switch (el.type) {
    case 'point':
      return [d.a, d.b, d.obj, d.o1, d.o2].filter(Boolean);
    case 'segment':
    case 'rect':
      return [el.a, el.b].filter(Boolean);
    case 'line':
    case 'circle':
      return [d.a, d.b, d.o, d.p, d.c, d.ref, d.circle].filter(Boolean);
    case 'polygon':
      return el.points.filter(Boolean);
    case 'ellipse':
      return [el.c].filter(Boolean);
    case 'angle':
      return [el.a, el.o, el.b].filter(Boolean);
    default:
      return [];
  }
}

/** ids と、それに (間接的に) 依存する要素の id */
export function withDependents(doc, ids) {
  const out = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const el of doc.elements) {
      if (!out.has(el.id) && refs(el).some((r) => out.has(r))) {
        out.add(el.id);
        grew = true;
      }
    }
  }
  return out;
}

/** ids と、それが (間接的に) 参照している要素の id */
export function withAncestors(doc, ids) {
  const byId = new Map(doc.elements.map((el) => [el.id, el]));
  const out = new Set();
  const visit = (id) => {
    if (out.has(id) || !byId.has(id)) return;
    out.add(id);
    refs(byId.get(id)).forEach(visit);
  };
  [...ids].forEach(visit);
  return out;
}

/** 動かすと ids の図形が平行移動する「自由に動かせるもの」(自由な点と文字) */
export function movableRoots(doc, ids) {
  return doc.elements.filter((el) => withAncestors(doc, ids).has(el.id) && !el.locked && ((el.type === 'point' && el.def.kind === 'free') || el.type === 'text'));
}

/**
 * 円周か半径をつかんで大きさを変えるときの対象.
 * el は円、または円の半径になっている線分 (中心と円周上の点を結ぶもの).
 * 戻り値は { circle, points }: points は中心からの距離を変える自由な点の id (半径の数値で決まる円では空).
 * ほかの図形から決まる円など、大きさを変えられないときは null
 */
export function radiusTarget(doc, el) {
  const byId = (id) => doc.elements.find((x) => x.id === id);
  const onCircle = (circle, id) => circle.def.p === id || (byId(id)?.def?.kind === 'on' && byId(id).def.obj === circle.id);
  const circle =
    el.type === 'circle'
      ? el
      : el.type === 'segment'
        ? doc.elements.find((x) => x.type === 'circle' && x.visible && !x.locked && x.def.c && ((x.def.c === el.a && onCircle(x, el.b)) || (x.def.c === el.b && onCircle(x, el.a))))
        : null;
  if (!circle) return null;
  const d = circle.def;
  if (d.kind === 'radius') return { circle, points: [] };
  let points = [d.p];
  if (d.kind === 'three') points = [d.a, d.b, d.c];
  else {
    // 中心が直径の両端の中点なら、両端を動かして中心を保つ
    const c = byId(d.c);
    if (c?.def.kind === 'mid' && [c.def.a, c.def.b].includes(d.p)) points = [c.def.a, c.def.b];
    else if (withAncestors(doc, [d.c]).has(d.p)) return null;
  }
  return points.every((id) => byId(id)?.def.kind === 'free' && !byId(id).locked) ? { circle, points } : null;
}

/* ---------------- 幾何の計算 ---------------- */

const sub = (p, q) => ({ x: p.x - q.x, y: p.y - q.y });
const add = (p, q) => ({ x: p.x + q.x, y: p.y + q.y });
const mul = (p, k) => ({ x: p.x * k, y: p.y * k });
const dot = (p, q) => p.x * q.x + p.y * q.y;
const cross = (p, q) => p.x * q.y - p.y * q.x;
const rot90 = (p) => ({ x: -p.y, y: p.x });
const unit = (v) => {
  const l = Math.hypot(v.x, v.y);
  return l < 1e-12 ? null : { x: v.x / l, y: v.y / l };
};
const norm = (v) => unit(v) || { x: 1, y: 0 };
const EPS = 1e-9;

/** 直線的な図形 (線分・直線・半直線) の基準点と向き */
export function linearOf(g) {
  if (!g) return null;
  if (g.kind === 'seg') {
    const d = unit(sub(g.p2, g.p1));
    return d && { p: g.p1, d, kind: 'seg', len: dist(g.p1, g.p2) };
  }
  if (g.kind === 'line' || g.kind === 'ray') return g;
  return null;
}

/** 外心 */
function circumcircle(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < EPS) return null;
  const s = (p) => p.x * p.x + p.y * p.y;
  const x = (s(a) * (b.y - c.y) + s(b) * (c.y - a.y) + s(c) * (a.y - b.y)) / d;
  const y = (s(a) * (c.x - b.x) + s(b) * (a.x - c.x) + s(c) * (b.x - a.x)) / d;
  return { c: { x, y }, r: Math.hypot(a.x - x, a.y - y) };
}

/** 図形を「直線の部品」の列にする (交点・図形上の点・当たり判定に使う) */
export function pieces(g) {
  if (!g) return [];
  switch (g.kind) {
    case 'seg':
      return [{ type: 'seg', a: g.p1, b: g.p2 }];
    case 'line':
    case 'ray':
      return [{ type: g.kind, p: g.p, d: g.d }];
    case 'circle':
      return [{ type: 'circle', c: g.c, r: g.r }];
    case 'poly': {
      if (g.smooth) return bezierPieces(g.pts, g.closed);
      const n = g.pts.length;
      const list = [];
      for (let i = 0; i < (g.closed ? n : n - 1); i++) list.push({ type: 'seg', a: g.pts[i], b: g.pts[(i + 1) % n] });
      return list;
    }
    case 'rect': {
      const c = rectCorners(g);
      return c.map((p, i) => ({ type: 'seg', a: p, b: c[(i + 1) % 4] }));
    }
    default:
      return [];
  }
}

/** TikZ の plot[smooth] と同じ 3 次ベジェ曲線の制御点 */
export function smoothControls(pts, closed, tension = 0.5) {
  const n = pts.length;
  const k = 0.2775 * tension;
  const get = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const list = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    // 閉じていない曲線は、TikZ (pgflibraryplothandlers) と同じく最初と最後の制御点を端の点にする
    const c1 = !closed && i === 0 ? { ...p1 } : { x: p1.x + (p2.x - p0.x) * k, y: p1.y + (p2.y - p0.y) * k };
    const c2 = !closed && i === n - 2 ? { ...p2 } : { x: p2.x - (p3.x - p1.x) * k, y: p2.y - (p3.y - p1.y) * k };
    list.push({ p0: p1, c1, c2, p3: p2 });
  }
  return list;
}

/** なめらかな曲線を細かい線分で近似する */
function bezierPieces(pts, closed) {
  if (pts.length < 3) return pts.length === 2 ? [{ type: 'seg', a: pts[0], b: pts[1] }] : [];
  const list = [];
  for (const { p0, c1, c2, p3 } of smoothControls(pts, closed)) {
    let prev = p0;
    for (let s = 1; s <= 16; s++) {
      const t = s / 16;
      const u = 1 - t;
      const q = {
        x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y,
      };
      list.push({ type: 'seg', a: prev, b: q });
      prev = q;
    }
  }
  return list;
}

/** 直線部品の上の点 (s は始点からの比率. 線分は 0..1, 直線・半直線は長さ) */
function linearPoint(pc, s) {
  return pc.type === 'seg' ? add(pc.a, mul(sub(pc.b, pc.a), s)) : add(pc.p, mul(pc.d, s));
}

function linearParts(pc) {
  return pc.type === 'seg' ? { p: pc.a, v: sub(pc.b, pc.a), lo: 0, hi: 1 } : { p: pc.p, v: pc.d, lo: pc.type === 'ray' ? 0 : -Infinity, hi: Infinity };
}

/** 2 つの部品の交点 (順序は向きに沿って安定) */
function pieceIntersections(p1, p2) {
  if (p1.type === 'circle' && p2.type !== 'circle') return pieceIntersections(p2, p1);
  if (p1.type !== 'circle' && p2.type !== 'circle') {
    const A = linearParts(p1);
    const B = linearParts(p2);
    const den = cross(A.v, B.v);
    if (Math.abs(den) < EPS) return [];
    const w = sub(B.p, A.p);
    const s = cross(w, B.v) / den;
    const t = cross(w, A.v) / den;
    const tol = 1e-7;
    if (s < A.lo - tol || s > A.hi + tol || t < B.lo - tol || t > B.hi + tol) return [];
    return [add(A.p, mul(A.v, s))];
  }
  if (p1.type !== 'circle') {
    // 直線と円
    const L = linearParts(p1);
    const f = sub(L.p, p2.c);
    const a = dot(L.v, L.v);
    const b = 2 * dot(f, L.v);
    const c = dot(f, f) - p2.r * p2.r;
    const disc = b * b - 4 * a * c;
    if (disc < -1e-9) return [];
    const sq = Math.sqrt(Math.max(0, disc));
    const ss = disc <= 1e-9 ? [-b / (2 * a)] : [(-b - sq) / (2 * a), (-b + sq) / (2 * a)];
    return ss.filter((s) => s >= L.lo - 1e-7 && s <= L.hi + 1e-7).map((s) => add(L.p, mul(L.v, s)));
  }
  // 円と円
  const d = dist(p1.c, p2.c);
  if (d < EPS || d > p1.r + p2.r + 1e-9 || d < Math.abs(p1.r - p2.r) - 1e-9) return [];
  const a = (p1.r * p1.r - p2.r * p2.r + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, p1.r * p1.r - a * a));
  const u = mul(sub(p2.c, p1.c), 1 / d);
  const m = add(p1.c, mul(u, a));
  if (h < 1e-9) return [m];
  return [add(m, mul(rot90(u), h)), add(m, mul(rot90(u), -h))];
}

/** 2 つの図形の交点の一覧 */
export function intersections(g1, g2) {
  const out = [];
  for (const a of pieces(g1)) {
    for (const b of pieces(g2)) {
      for (const p of pieceIntersections(a, b)) if (!out.some((q) => dist(p, q) < 1e-7)) out.push(p);
    }
  }
  return out;
}

/** 図形上の点: t の意味は図形ごと (線分: 0..1, 直線: 長さ, 円・楕円: 角度, 多角形: 辺番号 + 比率) */
export function pointOn(g, t) {
  if (!g || !Number.isFinite(t)) return null;
  switch (g.kind) {
    case 'seg':
      return add(g.p1, mul(sub(g.p2, g.p1), t));
    case 'line':
    case 'ray':
      return add(g.p, mul(g.d, g.kind === 'ray' ? Math.max(0, t) : t));
    case 'circle':
      return { x: g.c.x + g.r * Math.cos(t), y: g.c.y + g.r * Math.sin(t) };
    case 'ellipse':
      return { x: g.c.x + g.rx * Math.cos(t), y: g.c.y + g.ry * Math.sin(t) };
    default: {
      const ps = pieces(g);
      if (!ps.length) return null;
      const i = Math.max(0, Math.min(ps.length - 1, Math.floor(t)));
      return linearPoint(ps[i], Math.max(0, Math.min(1, t - i)));
    }
  }
}

/** 点 p を図形に射影する: { t, point, d } */
export function project(g, p) {
  if (!g) return null;
  const res = (t) => {
    const point = pointOn(g, t);
    return point && { t, point, d: dist(point, p) };
  };
  switch (g.kind) {
    case 'seg': {
      const v = sub(g.p2, g.p1);
      const l2 = dot(v, v);
      return res(l2 < EPS ? 0 : Math.max(0, Math.min(1, dot(sub(p, g.p1), v) / l2)));
    }
    case 'line':
    case 'ray': {
      const t = dot(sub(p, g.p), g.d);
      return res(g.kind === 'ray' ? Math.max(0, t) : t);
    }
    case 'circle':
      return res(Math.atan2(p.y - g.c.y, p.x - g.c.x));
    case 'ellipse':
      return res(Math.atan2((p.y - g.c.y) / g.ry, (p.x - g.c.x) / g.rx));
    default: {
      let best = null;
      pieces(g).forEach((pc, i) => {
        const v = sub(pc.b, pc.a);
        const l2 = dot(v, v);
        const s = l2 < EPS ? 0 : Math.max(0, Math.min(1, dot(sub(p, pc.a), v) / l2));
        const q = linearPoint(pc, s);
        const d = dist(q, p);
        if (!best || d < best.d) best = { t: i + s, point: q, d };
      });
      return best;
    }
  }
}

/** 正多角形の k 番目の頂点 (A, B から反時計回り) */
function regularVertex(a, b, n, k) {
  let prev = a;
  let cur = b;
  const ang = (2 * Math.PI) / n;
  for (let i = 2; i <= k; i++) {
    const v = sub(cur, prev);
    const next = add(cur, { x: v.x * Math.cos(ang) - v.y * Math.sin(ang), y: v.x * Math.sin(ang) + v.y * Math.cos(ang) });
    prev = cur;
    cur = next;
  }
  return cur;
}

/** 接線の基準点と向き */
function tangentLine(circ, p, idx) {
  const v = sub(p, circ.c);
  const d = Math.hypot(v.x, v.y);
  if (Math.abs(d - circ.r) < 1e-7) return idx === 0 ? { p, d: norm(rot90(v)) } : null;
  if (d < circ.r) return null;
  const base = Math.atan2(v.y, v.x);
  const alpha = Math.acos(circ.r / d) * (idx === 0 ? 1 : -1);
  const t = { x: circ.c.x + circ.r * Math.cos(base + alpha), y: circ.c.y + circ.r * Math.sin(base + alpha) };
  return { p, d: norm(sub(t, p)) };
}

/**
 * 文書のすべての要素の現在の形を計算する.
 * 戻り値: Map(id → 形). 決まらない場合 (平行線の交点など) は null.
 * 形: 点 {x, y}, 線分 {kind:'seg', p1, p2}, 直線 {kind:'line'|'ray', p, d}, 多角形 {kind:'poly', pts, closed, smooth},
 *     長方形 {kind:'rect', p1, p2}, 円 {kind:'circle', c, r}, 楕円 {kind:'ellipse', c, rx, ry}, 角度 {kind:'angle', a, o, b}, 文字 {kind:'text', x, y}
 */
export function resolveFigure(doc) {
  const byId = new Map(doc.elements.map((el) => [el.id, el]));
  const memo = new Map();
  const busy = new Set();
  const get = (id) => {
    if (memo.has(id)) return memo.get(id);
    const el = byId.get(id);
    if (!el || busy.has(id)) return null;
    busy.add(id);
    let g = null;
    try {
      g = compute(el, get);
    } catch {
      g = null;
    }
    busy.delete(id);
    memo.set(id, g);
    return g;
  };
  for (const el of doc.elements) get(el.id);
  return memo;
}

const isPt = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);

function compute(el, get) {
  const d = el.def || {};
  switch (el.type) {
    case 'point':
      switch (d.kind) {
        case 'free':
          return { x: d.x, y: d.y };
        case 'on':
          return pointOn(get(d.obj), d.t);
        case 'mid': {
          const a = get(d.a);
          const b = get(d.b);
          return isPt(a) && isPt(b) ? mul(add(a, b), 0.5) : null;
        }
        case 'intersect':
          return intersections(get(d.o1), get(d.o2))[d.idx] || null;
        case 'regular': {
          const a = get(d.a);
          const b = get(d.b);
          return isPt(a) && isPt(b) ? regularVertex(a, b, d.n, d.k) : null;
        }
        default:
          return null;
      }
    case 'segment': {
      const a = get(el.a);
      const b = get(el.b);
      return isPt(a) && isPt(b) ? { kind: 'seg', p1: a, p2: b } : null;
    }
    case 'line': {
      const line = (p, dir, kind = 'line') => (isPt(p) && dir ? { kind, p, d: dir } : null);
      switch (d.kind) {
        case 'through':
        case 'ray': {
          const a = get(d.a);
          const b = get(d.b);
          return isPt(a) && isPt(b) ? line(a, unit(sub(b, a)), d.kind === 'ray' ? 'ray' : 'line') : null;
        }
        case 'perp':
        case 'parallel': {
          const ref = linearOf(get(d.ref));
          return ref ? line(get(d.p), d.kind === 'perp' ? rot90(ref.d) : ref.d) : null;
        }
        case 'bisector': {
          const a = get(d.a);
          const b = get(d.b);
          return isPt(a) && isPt(b) ? line(mul(add(a, b), 0.5), unit(rot90(sub(b, a)))) : null;
        }
        case 'anglebisector': {
          const a = get(d.a);
          const o = get(d.o);
          const b = get(d.b);
          if (!isPt(a) || !isPt(o) || !isPt(b)) return null;
          const ua = unit(sub(a, o));
          const ub = unit(sub(b, o));
          if (!ua || !ub) return null;
          return line(o, unit(add(ua, ub)) || rot90(ua));
        }
        case 'tangent': {
          const c = get(d.circle);
          const p = get(d.p);
          if (!c || c.kind !== 'circle' || !isPt(p)) return null;
          const t = tangentLine(c, p, d.idx);
          return t && line(t.p, t.d);
        }
        default:
          return null;
      }
    }
    case 'polygon': {
      const pts = el.points.map(get);
      return pts.length >= 2 && pts.every(isPt) ? { kind: 'poly', pts, closed: el.closed, smooth: el.smooth } : null;
    }
    case 'rect': {
      const a = get(el.a);
      const b = get(el.b);
      return isPt(a) && isPt(b) ? { kind: 'rect', p1: a, p2: b } : null;
    }
    case 'circle': {
      if (d.kind === 'three') {
        const [a, b, c] = [get(d.a), get(d.b), get(d.c)];
        if (!isPt(a) || !isPt(b) || !isPt(c)) return null;
        const cc = circumcircle(a, b, c);
        return cc && { kind: 'circle', ...cc };
      }
      const c = get(d.c);
      if (!isPt(c)) return null;
      const r = d.kind === 'radius' ? d.r : isPt(get(d.p)) ? dist(c, get(d.p)) : NaN;
      return r > EPS ? { kind: 'circle', c, r } : null;
    }
    case 'ellipse': {
      const c = get(el.c);
      return isPt(c) ? { kind: 'ellipse', c, rx: el.rx, ry: el.ry } : null;
    }
    case 'angle': {
      const [a, o, b] = [get(el.a), get(el.o), get(el.b)];
      return isPt(a) && isPt(o) && isPt(b) ? { kind: 'angle', a, o, b, radius: el.radius } : null;
    }
    case 'text':
      return { kind: 'text', x: el.x, y: el.y };
    default:
      return null;
  }
}

/* ---------------- 名前・分類 ---------------- */

export const TYPE_LABELS = {
  point: '点',
  segment: '線分',
  line: '直線',
  polygon: '多角形',
  rect: '長方形',
  circle: '円',
  ellipse: '楕円',
  angle: '角度',
  text: 'テキスト',
};

const POINT_KINDS = { free: '点', on: '図形上の点', mid: '中点', intersect: '交点', regular: '正多角形の頂点' };
const LINE_KINDS = { through: '直線', ray: '半直線', perp: '垂線', parallel: '平行線', bisector: '垂直二等分線', anglebisector: '角の二等分線', tangent: '接線' };

export function typeLabel(el) {
  if (el.type === 'point') return POINT_KINDS[el.def.kind] || '点';
  if (el.type === 'line') return LINE_KINDS[el.def.kind] || '直線';
  if (el.type === 'segment' && el.style.arrow !== 'none') return '矢印';
  if (el.type === 'polygon') {
    if (!el.closed) return el.smooth ? '曲線' : '折れ線';
    if (el.smooth) return '閉曲線';
    return { 3: '三角形', 4: '四角形' }[el.points.length] || '多角形';
  }
  if (el.type === 'circle' && el.def.kind === 'three') return '3 点を通る円';
  if (el.type === 'angle' && el.kind === 'right') return '直角';
  return TYPE_LABELS[el.type];
}

/** 点の表示名 (ラベルがなければ空) */
export function pointName(doc, id) {
  const p = doc.elements.find((el) => el.id === id);
  return p?.type === 'point' ? plainText(p.label.trim()) : '';
}

/** 「線分 AB」のように参照している点の名前を並べる */
function pointsText(doc, ids) {
  const names = ids.map((id) => pointName(doc, id));
  return names.every(Boolean) ? names.join('') : '';
}

/** レイヤー一覧や TikZ のコメントに使う表示名 */
export function displayName(el, doc) {
  if (el.name) return el.name;
  const label = typeLabel(el);
  const d = el.def || {};
  const join = (ids) => (doc ? pointsText(doc, ids) : '');
  let detail = '';
  switch (el.type) {
    case 'text':
      return `${resolveTextMode(el.text, el.mode) === 'text' ? 'テキスト' : '数式'} ${plainText(el.text, el.mode)}`;
    case 'point':
      detail = plainText(el.label);
      break;
    case 'segment':
    case 'rect':
      detail = plainText(el.label) || join([el.a, el.b]);
      break;
    case 'line':
      detail = plainText(el.label) || (['through', 'ray', 'bisector'].includes(d.kind) ? join([d.a, d.b]) : '');
      break;
    case 'polygon':
      detail = join(el.points);
      break;
    case 'circle':
      detail = d.kind === 'three' ? join([d.a, d.b, d.c]) : join([d.c]) && `中心 ${join([d.c])}`;
      break;
    case 'angle':
      detail = plainText(el.label) || (join([el.a, el.o, el.b]) && `∠${join([el.a, el.o, el.b])}`);
      break;
    default:
  }
  return detail ? `${label} ${detail}` : label;
}

/**
 * 要素の分類: 図形情報 (shape) か、数式 (math) / 文章 (text) か.
 * ラベル付きの図形は shape+label.
 */
export function category(el) {
  if (el.type === 'text') {
    const m = resolveTextMode(el.text, el.mode);
    return m === 'text' ? 'text' : 'math';
  }
  const hasLabel = (el.label && el.label.trim()) || (el.type === 'polygon' && el.edgeLabels.some(Boolean));
  return hasLabel ? 'shape+label' : 'shape';
}

/** 新しい点の名前: A, B, …, Z, A_1, B_1, … のうち未使用のもの */
export function nextPointLabel(doc, taken = new Set()) {
  const used = new Set([...taken, ...doc.elements.filter((el) => el.type === 'point').map((el) => el.label.trim())]);
  for (let round = 0; ; round++) {
    for (let i = 0; i < 26; i++) {
      const name = String.fromCharCode(65 + i) + (round ? `_${round}` : '');
      if (!used.has(name)) return name;
    }
  }
}

/* ---------------- ラベルの向き ---------------- */

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** 多角形の頂点ラベルの向き (外側) */
export function vertexLabelDirection(pts, i, closed = true) {
  const n = pts.length;
  const v = pts[i];
  const prev = pts[(i - 1 + n) % n];
  const next = pts[(i + 1) % n];
  if (!closed && (i === 0 || i === n - 1)) {
    const other = i === 0 ? next : prev;
    return norm({ x: v.x - other.x, y: v.y - other.y });
  }
  const a = norm({ x: v.x - prev.x, y: v.y - prev.y });
  const b = norm({ x: v.x - next.x, y: v.y - next.y });
  let d = { x: a.x + b.x, y: a.y + b.y };
  if (Math.hypot(d.x, d.y) < 1e-6) d = { x: -a.y, y: a.x };
  if (closed) {
    const orient = Math.sign(polygonArea(pts)) || 1;
    const c = (v.x - prev.x) * (next.y - v.y) - (v.y - prev.y) * (next.x - v.x);
    if (Math.sign(c) !== orient && Math.abs(c) > 1e-9) d = { x: -d.x, y: -d.y };
  }
  return norm(d);
}

/** 多角形の辺 i (点 i → i+1) のラベルの向き (外側の法線) */
export function edgeLabelDirection(pts, i, closed = true) {
  const p = pts[i];
  const q = pts[(i + 1) % pts.length];
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  if (!closed) return segmentLabelDirection(p, q);
  const orient = Math.sign(polygonArea(pts)) || 1;
  return norm(orient > 0 ? { x: dy, y: -dx } : { x: -dy, y: dx });
}

/** 線分のラベルの既定の向き: 上側 (垂直に近い場合は左側) */
export function segmentLabelDirection(p, q) {
  let n = norm({ x: -(q.y - p.y), y: q.x - p.x });
  if (n.y < -1e-6 || (Math.abs(n.y) <= 1e-6 && n.x > 0)) n = { x: -n.x, y: -n.y };
  return n;
}

export const vertexLabelPosition = (pts, i, closed) => {
  const d = vertexLabelDirection(pts, i, closed);
  return directionToPosition(d.x, d.y);
};

export const edgeLabelPosition = (pts, i, closed) => {
  const d = edgeLabelDirection(pts, i, closed);
  return directionToPosition(d.x, d.y);
};

export function segmentLabelPosition(el, g) {
  if (el.labelPos && el.labelPos !== 'auto') return el.labelPos;
  const d = segmentLabelDirection(g.p1, g.p2);
  return directionToPosition(d.x, d.y);
}

/**
 * 点のラベルの位置. 'auto' なら、つながっている図形と反対側 (多角形の頂点なら外側) に置く.
 */
export function pointLabelPosition(doc, geo, el) {
  if (el.labelPos && el.labelPos !== 'auto') return el.labelPos;
  const me = geo.get(el.id);
  if (!me) return 'above right';
  let sum = { x: 0, y: 0 };
  let first = null;
  const toward = (q) => {
    const u = q && unit(sub(q, me));
    if (!u) return;
    sum = add(sum, u);
    first ??= u;
  };
  // 中点は両端の点の間にある
  if (el.def.kind === 'mid') {
    toward(geo.get(el.def.a));
    toward(geo.get(el.def.b));
  }
  for (const other of doc.elements) {
    if (!other.visible || other.id === el.id) continue;
    const g = geo.get(other.id);
    if (!g) continue;
    if (other.type === 'polygon' && other.points.includes(el.id) && other.points.length >= 3) {
      const d = vertexLabelDirection(g.pts, other.points.indexOf(el.id), other.closed);
      return directionToPosition(d.x, d.y);
    }
    const ids = refs(other);
    if (other.type === 'polygon' && ids.includes(el.id)) {
      const i = other.points.indexOf(el.id);
      toward(g.pts[i - 1]);
      toward(g.pts[i + 1]);
    } else if ((other.type === 'segment' || other.type === 'angle' || other.type === 'rect') && ids.includes(el.id)) {
      for (const id of ids) if (id !== el.id) toward(geo.get(id));
    } else if (other.type === 'line' && ids.includes(el.id)) {
      toward(add(me, g.d));
      if (g.kind === 'line') toward(sub(me, g.d));
    } else if (other.type === 'circle' && (other.def.p === el.id || (el.def.kind === 'on' && el.def.obj === other.id))) {
      toward(g.c);
    } else if (el.def.kind === 'on' && el.def.obj === other.id) {
      // 図形上の点: 楕円なら外側、線や辺ならその線の両側を避ける
      if (g.kind === 'ellipse') toward(g.c);
      else {
        const t = el.def.t;
        const eps = g.kind === 'line' || g.kind === 'ray' ? 1 : 0.01;
        toward(pointOn(g, t + eps));
        toward(pointOn(g, t - eps));
      }
    }
  }
  if (!first) return 'above right';
  // 両側に図形がある (直線の途中など) ときは、その線と垂直な上側
  let d = unit(mul(sum, -1));
  if (!d) {
    d = rot90(first);
    if (d.y < 0 || (Math.abs(d.y) < 1e-9 && d.x > 0)) d = mul(d, -1);
  }
  return directionToPosition(d.x, d.y);
}


/** 角度マークの計算: 開始角・終了角 (度, 反時計回り), 半径 */
export function angleGeometry(g) {
  const deg = (v) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
  const start = deg({ x: g.a.x - g.o.x, y: g.a.y - g.o.y });
  let end = deg({ x: g.b.x - g.o.x, y: g.b.y - g.o.y });
  while (end <= start) end += 360;
  while (end - start > 360) end -= 360;
  return { start, end, mid: (start + end) / 2, r: g.radius };
}

/** 角度マークのラベルの位置 (弧の外側) */
export function angleLabelPoint(el, g) {
  const { mid, r } = angleGeometry(g);
  const rad = (mid * Math.PI) / 180;
  const dr = el.kind === 'right' ? r * 1.2 + 0.2 : r + 0.3;
  return { x: g.o.x + dr * Math.cos(rad), y: g.o.y + dr * Math.sin(rad) };
}

/** 直角マークの 3 点 */
export function rightAngleCorners(g) {
  const ua = norm({ x: g.a.x - g.o.x, y: g.a.y - g.o.y });
  const ub = norm({ x: g.b.x - g.o.x, y: g.b.y - g.o.y });
  const r = g.radius * 0.6;
  return [
    { x: g.o.x + ua.x * r, y: g.o.y + ua.y * r },
    { x: g.o.x + (ua.x + ub.x) * r, y: g.o.y + (ua.y + ub.y) * r },
    { x: g.o.x + ub.x * r, y: g.o.y + ub.y * r },
  ];
}

export function rectCorners(g) {
  return [g.p1, { x: g.p2.x, y: g.p1.y }, g.p2, { x: g.p1.x, y: g.p2.y }];
}

/* ---------------- 範囲・当たり判定 ---------------- */

/** 文字列の幅のおおよその見積もり (em 単位) */
export function textWidthEm(text) {
  let w = 0;
  for (const ch of String(text).replace(/\$|\\[A-Za-z]+|[{}^_]/g, (m) => (m.length > 1 ? 'x' : ''))) {
    w += /[^\x00-\x7F]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.62 : 0.5;
  }
  return w;
}

/** 外接矩形 (直線は null) */
export function bounds(el, g) {
  if (!g) return null;
  let pts;
  switch (g.kind) {
    case undefined:
      pts = [g];
      break;
    case 'seg':
    case 'rect':
      pts = [g.p1, g.p2];
      break;
    case 'poly':
      pts = g.pts;
      break;
    case 'circle':
      pts = [{ x: g.c.x - g.r, y: g.c.y - g.r }, { x: g.c.x + g.r, y: g.c.y + g.r }];
      break;
    case 'ellipse':
      pts = [{ x: g.c.x - g.rx, y: g.c.y - g.ry }, { x: g.c.x + g.rx, y: g.c.y + g.ry }];
      break;
    case 'angle':
      pts = [{ x: g.o.x - g.radius, y: g.o.y - g.radius }, { x: g.o.x + g.radius, y: g.o.y + g.radius }];
      break;
    case 'text': {
      const w = Math.max(0.3, textWidthEm(el.text) * 0.35);
      pts = [{ x: g.x - w / 2, y: g.y - 0.2 }, { x: g.x + w / 2, y: g.y + 0.2 }];
      break;
    }
    default:
      return null;
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/**
 * 直線・半直線を描く範囲: 直線以外の図形全体を少し広げた矩形.
 * 画面と TikZ の両方で同じ範囲を使う.
 */
export function figureExtent(doc, geo) {
  let b = null;
  const merge = (c) => {
    if (!c) return;
    b = b ? { minX: Math.min(b.minX, c.minX), minY: Math.min(b.minY, c.minY), maxX: Math.max(b.maxX, c.maxX), maxY: Math.max(b.maxY, c.maxY) } : { ...c };
  };
  for (const el of doc.elements) if (el.visible && el.type !== 'line') merge(bounds(el, geo.get(el.id)));
  if (!b) return { minX: -3, minY: -3, maxX: 3, maxY: 3 };
  const pad = Math.max(0.6, 0.15 * Math.max(b.maxX - b.minX, b.maxY - b.minY));
  return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
}

/** 直線・半直線を矩形で切り取った線分 (両端). 矩形の外なら null */
export function clipLine(g, box) {
  let lo = g.kind === 'ray' ? 0 : -Infinity;
  let hi = Infinity;
  const edges = [
    [g.d.x, box.minX - g.p.x, box.maxX - g.p.x],
    [g.d.y, box.minY - g.p.y, box.maxY - g.p.y],
  ];
  for (const [dv, a, b] of edges) {
    if (Math.abs(dv) < 1e-12) {
      if (a > 0 || b < 0) return null;
      continue;
    }
    const t1 = a / dv;
    const t2 = b / dv;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  if (!(hi > lo)) return null;
  return [add(g.p, mul(g.d, lo)), add(g.p, mul(g.d, hi))];
}

/** クリック判定 (p はワールド座標, tol はワールド単位の許容距離) */
export function hitTest(el, g, p, tol, textBox) {
  if (!g) return false;
  switch (el.type) {
    case 'point':
      return dist(p, g) <= tol + 0.05;
    case 'text': {
      if (textBox) return p.x >= textBox.minX && p.x <= textBox.maxX && p.y >= textBox.minY && p.y <= textBox.maxY;
      const b = bounds(el, g);
      return p.x >= b.minX - tol && p.x <= b.maxX + tol && p.y >= b.minY - tol && p.y <= b.maxY + tol;
    }
    case 'angle':
      return dist(p, g.o) <= g.radius + tol;
    case 'ellipse': {
      const nx = (p.x - g.c.x) / g.rx;
      const ny = (p.y - g.c.y) / g.ry;
      const v = Math.hypot(nx, ny);
      return Math.abs(v - 1) * Math.min(g.rx, g.ry) <= tol || (!!el.style.fill && v <= 1);
    }
    default: {
      const pr = project(g, p);
      if (pr && pr.d <= tol) return true;
      if (!el.style.fill) return false;
      if (g.kind === 'circle') return dist(p, g.c) <= g.r;
      if (g.kind === 'rect') return pointInPolygon(p, rectCorners(g));
      if (g.kind === 'poly' && g.closed) return pointInPolygon(p, g.pts);
      return false;
    }
  }
}

/** 図形上の点・交点を置ける図形か */
export const isPath = (el) => ['segment', 'line', 'polygon', 'rect', 'circle', 'ellipse'].includes(el.type);
export const isLinear = (el) => el.type === 'segment' || el.type === 'line';

/* ---------------- 古い形式 (座標を直接持つ図形) からの変換 ---------------- */

/**
 * 版 1 の文書 (各図形が座標を持つ) を、点を参照する形に変換する.
 * 同じ座標は 1 つの点にまとめる. 変換済みならそのまま返す.
 */
export function migrateFigure(doc) {
  if (doc.version >= FIGURE_VERSION) return doc;
  // グリッド・座標軸の設定はもう使わないので引き継がない
  const out = { version: FIGURE_VERSION, settings: { ...createFigureDoc().settings, scale: doc.settings?.scale ?? 1 }, elements: [] };
  const points = [];
  const pointAt = (p, props = {}) => {
    const same = points.find((q) => Math.abs(q.def.x - p.x) < 1e-9 && Math.abs(q.def.y - p.y) < 1e-9);
    if (same) {
      if (props.label && !same.label) same.label = props.label;
      return same.id;
    }
    const pt = freePoint(p.x, p.y, { dot: false, ...props });
    points.push(pt);
    out.elements.push(pt);
    return pt.id;
  };
  const keep = (old, type, props) => {
    const { p1, p2, c, r, a, o, b, x, y, points: _p, vertexLabels: _v, ...rest } = old;
    out.elements.push({ ...createElement(type), ...rest, ...props, type });
  };
  for (const el of doc.elements || []) {
    switch (el.type) {
      case 'point': {
        const id = pointAt({ x: el.x, y: el.y }, { label: el.label });
        const pt = points.find((q) => q.id === id);
        Object.assign(pt, { dot: true, label: el.label || pt.label, labelMode: el.labelMode, labelPos: el.labelPos, size: el.size, hollow: el.hollow, style: el.style, visible: el.visible, locked: el.locked, name: el.name });
        // 点はレイヤーの位置を元の順に合わせる
        out.elements.splice(out.elements.indexOf(pt), 1);
        out.elements.push(pt);
        break;
      }
      case 'segment':
        keep(el, 'segment', { a: pointAt(el.p1), b: pointAt(el.p2) });
        break;
      case 'polygon':
        keep(el, 'polygon', { points: el.points.map((p, i) => pointAt(p, { label: el.vertexLabels?.[i] || '' })) });
        break;
      case 'rect':
        keep(el, 'rect', { a: pointAt(el.p1), b: pointAt(el.p2) });
        break;
      case 'circle':
        keep(el, 'circle', { def: { kind: 'radius', c: pointAt(el.c), r: el.r } });
        break;
      case 'ellipse':
        keep(el, 'ellipse', { c: pointAt(el.c) });
        break;
      case 'angle':
        keep(el, 'angle', { a: pointAt(el.a), o: pointAt(el.o), b: pointAt(el.b) });
        break;
      default:
        out.elements.push(structuredClone(el));
    }
  }
  return out;
}
