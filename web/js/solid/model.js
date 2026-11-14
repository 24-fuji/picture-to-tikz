// 立体図形モードの要素定義と 3 次元の幾何計算 (DOM 非依存)
//
// 平面図形と同じく、図形は点を参照して作る. 立体の頂点も点なので、名前を付けたり
// 頂点どうしを線分で結んだり (対角線など) できる.
// 画面と TikZ は同じ「描くもの (scene)」から作るので、見えない辺の破線も一致する.

import { uid } from '../util.js';
import { directionToPosition, resolveTextMode, plainText, toMonochromeStyle } from '../tex.js';
import { defaultStyle } from '../figure/model.js';

export const SOLID_VERSION = 1;

export function createSolidDoc() {
  return {
    version: SOLID_VERSION,
    monochrome: true,
    // projection: ortho (正射影, 回転できる) | oblique (斜投影, 教科書の見取図)
    // hidden: 見えない線を dashed (破線) | none (描かない) | solid (実線)
    settings: { projection: 'ortho', azimuth: 25, elevation: 20, hidden: 'dashed', showFloor: true, autoLabel: true },
    elements: [],
  };
}

/** 白黒にする前に作った立体の図を、1 回だけ白黒にする */
export function monochromeSolid(doc) {
  if (doc.monochrome) return doc;
  for (const el of doc.elements) el.style = toMonochromeStyle(el.style);
  doc.monochrome = true;
  return doc;
}

/** 要素を作る. props で初期値を上書きできる */
export function createSolidElement(type, props = {}) {
  const base = { id: uid('s'), type, name: '', visible: true, locked: false, style: defaultStyle() };
  const faceStyle = { fill: 'black', fillTint: 20, fillOpacity: 0.7 };
  const defaults = {
    // def.kind: free {x, y, z} | mid {a, b} | on {a, b, t} (線分 ab 上) | vertex {solid, k} (立体の k 番目の頂点)
    point: { def: { kind: 'free', x: 0, y: 0, z: 0 }, label: '', labelMode: 'auto', labelPos: 'auto', size: 2, dot: true },
    segment: { a: null, b: null, label: '', labelMode: 'auto' },
    polygon: { points: [], closed: true, style: faceStyle },
    cube: { a: null, b: null },
    box: { a: null, c: null, h: 1 },
    prism: { points: [], h: 1 },
    pyramid: { points: [], apex: null },
    tetra: { a: null, b: null },
    sphere: { c: null, r: 1, equator: true },
    cylinder: { c: null, r: 1, h: 2 },
    cone: { c: null, r: 1, h: 2 },
    angle: { a: null, o: null, b: null, radius: 0.4, kind: 'auto', label: '', labelMode: 'auto' },
    text: { x: 0, y: 0, z: 0, text: 'x', mode: 'auto', size: 'normalsize' },
  }[type];
  const style = { ...base.style, ...(defaults.style || {}), ...(props.style || {}) };
  return { ...base, ...structuredClone(defaults), ...props, style };
}

export const SOLID_TYPES = ['cube', 'box', 'prism', 'pyramid', 'tetra', 'sphere', 'cylinder', 'cone'];
export const isSolid = (el) => SOLID_TYPES.includes(el.type);

/* ---------------- ベクトル ---------------- */

const v = (x, y, z) => ({ x, y, z });
export const add = (p, q) => v(p.x + q.x, p.y + q.y, p.z + q.z);
export const sub = (p, q) => v(p.x - q.x, p.y - q.y, p.z - q.z);
export const mul = (p, k) => v(p.x * k, p.y * k, p.z * k);
export const dot = (p, q) => p.x * q.x + p.y * q.y + p.z * q.z;
export const cross = (p, q) => v(p.y * q.z - p.z * q.y, p.z * q.x - p.x * q.z, p.x * q.y - p.y * q.x);
export const len = (p) => Math.hypot(p.x, p.y, p.z);
export const dist3 = (p, q) => len(sub(p, q));
const unit = (p) => {
  const l = len(p);
  return l < 1e-12 ? null : mul(p, 1 / l);
};
const centroid = (pts) => mul(pts.reduce(add, v(0, 0, 0)), 1 / pts.length);
const UP = v(0, 0, 1);
const rad = (deg) => (deg * Math.PI) / 180;

/* ---------------- 視点 (投影) ---------------- */

/**
 * 投影: 3 次元の点 → 画面上の 2 次元 (cm, y 上向き).
 * ex, ey, ez は x, y, z 軸の単位ベクトルの写る先 (TikZ の x={(..)} などにそのまま使う).
 * d は見る人の方向 (この向きに動かしても画面上の位置は変わらない).
 */
export function camera(settings) {
  if (settings.projection === 'oblique') {
    // 斜投影 (キャビネット図): 奥行き (x 軸) を左下 45° に半分の長さで描く
    const k = 0.5 * Math.SQRT1_2;
    const ex = { x: -k, y: -k };
    return { ex, ey: { x: 1, y: 0 }, ez: { x: 0, y: 1 }, d: unit(v(1, -ex.x, -ex.y)), oblique: true };
  }
  const az = rad(settings.azimuth);
  const el = rad(Math.max(-89.9, Math.min(89.9, settings.elevation)));
  const r = v(-Math.sin(az), Math.cos(az), 0);
  const u = v(-Math.sin(el) * Math.cos(az), -Math.sin(el) * Math.sin(az), Math.cos(el));
  return {
    ex: { x: r.x, y: u.x },
    ey: { x: r.y, y: u.y },
    ez: { x: r.z, y: u.z },
    d: v(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)),
    oblique: false,
  };
}

export const project = (cam, p) => ({ x: p.x * cam.ex.x + p.y * cam.ey.x + p.z * cam.ez.x, y: p.x * cam.ex.y + p.y * cam.ey.y + p.z * cam.ez.y });

/** 画面上の点 s (cm) を、高さ z の水平面上の点に戻す */
export function unprojectAtHeight(cam, s, z) {
  const tx = s.x - z * cam.ez.x;
  const ty = s.y - z * cam.ez.y;
  const det = cam.ex.x * cam.ey.y - cam.ey.x * cam.ex.y;
  if (Math.abs(det) < 1e-9) return null;
  return v((tx * cam.ey.y - cam.ey.x * ty) / det, (cam.ex.x * ty - tx * cam.ex.y) / det, z);
}

/** 画面上で ref から s まで動いたときの高さの変化 (z 軸の向きの成分) */
export function heightFromScreen(cam, ref, s) {
  const p = project(cam, ref);
  const l2 = cam.ez.x * cam.ez.x + cam.ez.y * cam.ez.y;
  return ((s.x - p.x) * cam.ez.x + (s.y - p.y) * cam.ez.y) / l2;
}

/* ---------------- 参照関係 ---------------- */

export function refs(el) {
  const d = el.def || {};
  switch (el.type) {
    case 'point':
      return [d.a, d.b, d.solid].filter(Boolean);
    case 'segment':
    case 'cube':
    case 'tetra':
      return [el.a, el.b].filter(Boolean);
    case 'box':
      return [el.a, el.c].filter(Boolean);
    case 'polygon':
    case 'prism':
      return el.points.filter(Boolean);
    case 'pyramid':
      return [...el.points, el.apex].filter(Boolean);
    case 'sphere':
    case 'cylinder':
    case 'cone':
      return [el.c].filter(Boolean);
    case 'angle':
      return [el.a, el.o, el.b].filter(Boolean);
    default:
      return [];
  }
}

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

/** ids を平行移動するときに動かす、自由な点と文字 */
export function movableRoots(doc, ids) {
  const anc = withAncestors(doc, ids);
  return doc.elements.filter((el) => anc.has(el.id) && !el.locked && ((el.type === 'point' && el.def.kind === 'free') || el.type === 'text'));
}

/**
 * 立体の頂点の点 id (k 番目). 立体を決めた点はそのまま、ほかは頂点の点 (def.kind = vertex).
 * 頂点の点が消されていれば undefined.
 */
export function solidVertexIds(doc, el) {
  const vertexPoint = (k) => doc.elements.find((p) => p.type === 'point' && p.def.kind === 'vertex' && p.def.solid === el.id && p.def.k === k)?.id;
  const n = el.points?.length ?? 0;
  switch (el.type) {
    case 'cube':
      return [el.a, el.b, ...[2, 3, 4, 5, 6, 7].map(vertexPoint)];
    case 'box':
      return [el.a, vertexPoint(1), el.c, vertexPoint(3), ...[4, 5, 6, 7].map(vertexPoint)];
    case 'prism':
      return [...el.points, ...el.points.map((_, i) => vertexPoint(n + i))];
    case 'pyramid':
      return [...el.points, el.apex];
    case 'tetra':
      return [el.a, el.b, vertexPoint(2), vertexPoint(3)];
    case 'cylinder':
    case 'cone':
      return [vertexPoint(0)];
    default:
      return [];
  }
}

/* ---------------- 形の計算 ---------------- */

/** 多面体: 頂点・面 (頂点番号の列)・辺. 面は外向きにそろえる */
function polyhedron(verts, faces) {
  const c = centroid(verts);
  const oriented = faces.map((f) => {
    const pts = f.map((i) => verts[i]);
    // Newell 法の法線
    let n = v(0, 0, 0);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      n = add(n, v((p.y - q.y) * (p.z + q.z), (p.z - q.z) * (p.x + q.x), (p.x - q.x) * (p.y + q.y)));
    }
    return dot(n, sub(centroid(pts), c)) < 0 ? [...f].reverse() : f;
  });
  const edges = [];
  const seen = new Set();
  for (const f of oriented) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!seen.has(key)) {
        seen.add(key);
        edges.push([Math.min(a, b), Math.max(a, b)]);
      }
    }
  }
  return { kind: 'poly', verts, faces: oriented, edges, center: c };
}

/** 底面の 2 点 a, b から、その左側に正方形を作るための向き (水平) */
function sideVector(a, b) {
  const e = sub(b, a);
  const w = unit(cross(UP, e)) || v(1, 0, 0);
  return { e, w: mul(w, len(e)) };
}

const isPt = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);

/** 文書のすべての要素の現在の形 (Map id → 形. 決まらなければ null) */
export function resolveSolid(doc) {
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

function compute(el, get) {
  const pts = (ids) => {
    const list = ids.map(get);
    return list.every(isPt) ? list : null;
  };
  switch (el.type) {
    case 'point': {
      const d = el.def;
      if (d.kind === 'free') return v(d.x, d.y, d.z);
      if (d.kind === 'mid' || d.kind === 'on') {
        const ab = pts([d.a, d.b]);
        return ab && add(ab[0], mul(sub(ab[1], ab[0]), d.kind === 'mid' ? 0.5 : d.t));
      }
      if (d.kind === 'vertex') {
        const s = get(d.solid);
        if (!s) return null;
        if (s.kind === 'poly') return s.verts[d.k] || null;
        if (s.kind === 'cylinder' || s.kind === 'cone') return add(s.c, v(0, 0, s.h));
      }
      return null;
    }
    case 'segment': {
      const ab = pts([el.a, el.b]);
      return ab && { kind: 'seg', p1: ab[0], p2: ab[1] };
    }
    case 'polygon': {
      const list = pts(el.points);
      return list && list.length >= 3 ? { kind: 'face', pts: list } : null;
    }
    case 'cube': {
      const ab = pts([el.a, el.b]);
      if (!ab) return null;
      const [A, B] = ab;
      const { e, w } = sideVector(A, B);
      if (len(e) < 1e-9) return null;
      const up = mul(unit(cross(e, w)), len(e));
      const base = [A, B, add(B, w), add(A, w)];
      return polyhedron([...base, ...base.map((p) => add(p, up))], [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]);
    }
    case 'box': {
      const ac = pts([el.a, el.c]);
      if (!ac || Math.abs(el.h) < 1e-9) return null;
      const [A, C] = ac;
      if (Math.abs(A.x - C.x) < 1e-9 || Math.abs(A.y - C.y) < 1e-9) return null;
      const base = [A, v(C.x, A.y, A.z), v(C.x, C.y, A.z), v(A.x, C.y, A.z)];
      return polyhedron([...base, ...base.map((p) => add(p, v(0, 0, el.h)))], [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]);
    }
    case 'prism': {
      const base = pts(el.points);
      if (!base || base.length < 3 || Math.abs(el.h) < 1e-9) return null;
      const n = base.length;
      const sides = base.map((_, i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i]);
      return polyhedron([...base, ...base.map((p) => add(p, v(0, 0, el.h)))], [base.map((_, i) => i), base.map((_, i) => n + i), ...sides]);
    }
    case 'pyramid': {
      const base = pts(el.points);
      const apex = get(el.apex);
      if (!base || base.length < 3 || !isPt(apex)) return null;
      const n = base.length;
      return polyhedron([...base, apex], [base.map((_, i) => i), ...base.map((_, i) => [i, (i + 1) % n, n])]);
    }
    case 'tetra': {
      const ab = pts([el.a, el.b]);
      if (!ab) return null;
      const [A, B] = ab;
      const { e, w } = sideVector(A, B);
      const s = len(e);
      if (s < 1e-9) return null;
      const C = add(add(A, mul(e, 0.5)), mul(w, Math.sqrt(3) / 2));
      const up = unit(cross(e, w));
      const D = add(centroid([A, B, C]), mul(up, s * Math.sqrt(2 / 3)));
      return polyhedron([A, B, C, D], [[0, 1, 2], [0, 1, 3], [1, 2, 3], [2, 0, 3]]);
    }
    case 'sphere':
    case 'cylinder':
    case 'cone': {
      const c = get(el.c);
      if (!isPt(c) || !(el.r > 1e-9)) return null;
      if (el.type !== 'sphere' && Math.abs(el.h) < 1e-9) return null;
      return { kind: el.type, c, r: el.r, h: el.h ?? 0 };
    }
    case 'angle': {
      const list = pts([el.a, el.o, el.b]);
      return list && { kind: 'angle', a: list[0], o: list[1], b: list[2] };
    }
    case 'text':
      return v(el.x, el.y, el.z);
    default:
      return null;
  }
}

/* ---------------- 見えない線の判定 ---------------- */

/** 光線判定用の立体: 凸多面体 (平面の集まり)・球・円柱・円錐 */
function occluderOf(g) {
  switch (g.kind) {
    case 'poly':
      return {
        planes: g.faces.map((f) => {
          const p = f.map((i) => g.verts[i]);
          const n = unit(cross(sub(p[1], p[0]), sub(p[2], p[0])));
          return n && { n, c: dot(n, p[0]) };
        }).filter(Boolean),
      };
    case 'sphere':
    case 'cylinder':
    case 'cone':
      return { [g.kind]: g };
    default:
      return null;
  }
}

/** A t² + B t + C ≤ 0 となる t の区間の列 */
function quadraticIntervals(A, B, C) {
  if (Math.abs(A) < 1e-12) {
    if (Math.abs(B) < 1e-12) return C <= 0 ? [[-Infinity, Infinity]] : [];
    return B > 0 ? [[-Infinity, -C / B]] : [[-C / B, Infinity]];
  }
  const disc = B * B - 4 * A * C;
  if (disc < 0) return A > 0 ? [] : [[-Infinity, Infinity]];
  const sq = Math.sqrt(disc);
  const t1 = (-B - sq) / (2 * A);
  const t2 = (-B + sq) / (2 * A);
  const [lo, hi] = t1 < t2 ? [t1, t2] : [t2, t1];
  return A > 0 ? [[lo, hi]] : [[-Infinity, lo], [hi, Infinity]];
}

/** 直立した円柱・円錐の中を光線が通る長さ (区間の長さの合計) */
function roundInside(p, d, g) {
  const [zmin, zmax] = g.h > 0 ? [g.c.z, g.c.z + g.h] : [g.c.z + g.h, g.c.z];
  // 高さの範囲 (水平な光線なら、点がその範囲にあるかどうか)
  let lo = 0;
  let hi = Infinity;
  if (Math.abs(d.z) < 1e-12) {
    if (p.z < zmin - 1e-9 || p.z > zmax + 1e-9) return 0;
  } else {
    const ta = (zmin - p.z) / d.z;
    const tb = (zmax - p.z) / d.z;
    lo = Math.max(lo, Math.min(ta, tb));
    hi = Math.min(hi, Math.max(ta, tb));
  }
  const fx = p.x - g.c.x;
  const fy = p.y - g.c.y;
  // 半径 R(t) = G0 + G1 t (円柱は一定, 円錐は頂点に向かって 0 になる)
  const G0 = g.kind === 'cone' ? g.r * (1 - (p.z - g.c.z) / g.h) : g.r;
  const G1 = g.kind === 'cone' ? (-g.r * d.z) / g.h : 0;
  const A = d.x * d.x + d.y * d.y - G1 * G1;
  const B = 2 * (fx * d.x + fy * d.y - G0 * G1);
  const C = fx * fx + fy * fy - G0 * G0;
  let total = 0;
  for (const [a, b] of quadraticIntervals(A, B, C)) {
    const s0 = Math.max(a, lo);
    const s1 = Math.min(b, hi);
    if (s1 > s0) total += s1 - s0;
  }
  return total;
}

/** 点 p から見る人の方へ伸ばした光線が、立体の中を通るか (= 隠れている) */
function occluded(p, d, occ, eps) {
  if (occ.sphere) {
    const { c, r } = occ.sphere;
    const f = sub(p, c);
    const b = dot(f, d);
    const disc = b * b - (dot(f, f) - r * r);
    if (disc <= 0) return false;
    const sq = Math.sqrt(disc);
    const t2 = -b + sq;
    return t2 > eps && t2 - Math.max(-b - sq, 0) > eps;
  }
  if (occ.cylinder || occ.cone) return roundInside(p, d, occ.cylinder || occ.cone) > eps;
  let lo = 0;
  let hi = Infinity;
  for (const { n, c } of occ.planes) {
    const nd = dot(n, d);
    const s = c - dot(n, p);
    if (Math.abs(nd) < 1e-12) {
      if (s < -eps) return false;
      continue;
    }
    const t = s / nd;
    if (nd > 0) hi = Math.min(hi, t);
    else lo = Math.max(lo, t);
    if (hi - lo <= eps) return false;
  }
  return hi - lo > eps;
}

/**
 * 曲線 point(t) (t は t0..t1) を、見える部分と隠れた部分に分ける.
 * 戻り値: [{ t0, t1, hidden }]. 境目は二分法で細かく求める.
 */
function visibilityRuns(point, t0, t1, occluders, d, samples, eps) {
  const hiddenAt = (t) => occluders.some((o) => occluded(point(t), d, o, eps));
  const ts = Array.from({ length: samples + 1 }, (_, i) => t0 + ((t1 - t0) * i) / samples);
  const flags = ts.map(hiddenAt);
  const runs = [];
  let start = t0;
  for (let i = 1; i < ts.length; i++) {
    if (flags[i] === flags[i - 1]) continue;
    let a = ts[i - 1];
    let b = ts[i];
    for (let k = 0; k < 24; k++) {
      const m = (a + b) / 2;
      if (hiddenAt(m) === flags[i - 1]) a = m;
      else b = m;
    }
    runs.push({ t0: start, t1: (a + b) / 2, hidden: flags[i - 1] });
    start = (a + b) / 2;
  }
  runs.push({ t0: start, t1, hidden: flags[flags.length - 1] });
  // 端の頂点がちょうど輪郭上にあるときなどにできる、ごく短い区間は隣にまとめる
  const minLen = (t1 - t0) * 1e-3;
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && (last.hidden === r.hidden || r.t1 - r.t0 < minLen)) last.t1 = r.t1;
    else if (last && last.t1 - last.t0 < minLen) Object.assign(last, { t1: r.t1, hidden: r.hidden });
    else merged.push({ ...r });
  }
  return merged;
}

/* ---------------- 描くもの (scene) ---------------- */

/** 水平な円 (中心 c, 半径 r) の t 度の点 */
export const circlePoint = (c, r, e1 = v(1, 0, 0), e2 = v(0, 1, 0)) => (t) => add(c, add(mul(e1, r * Math.cos(rad(t))), mul(e2, r * Math.sin(rad(t)))));

/** 図全体の範囲 (床面の大きさや表示合わせに使う) */
export function solidExtent(doc, geo) {
  const pts = [];
  for (const el of doc.elements) {
    if (!el.visible) continue;
    const g = geo.get(el.id);
    if (!g) continue;
    if (el.type === 'point' || el.type === 'text') pts.push(g);
    else if (g.kind === 'seg') pts.push(g.p1, g.p2);
    else if (g.kind === 'face') pts.push(...g.pts);
    else if (g.kind === 'poly') pts.push(...g.verts);
    else if (g.kind === 'sphere') pts.push(add(g.c, v(-g.r, -g.r, -g.r)), add(g.c, v(g.r, g.r, g.r)));
    else if (g.kind === 'cylinder' || g.kind === 'cone') pts.push(add(g.c, v(-g.r, -g.r, 0)), add(g.c, v(g.r, g.r, g.h)));
  }
  return pts;
}

/**
 * 画面と TikZ で描くものを作る. 要素ごとに
 *   faces: 塗る面 [{ pts, depth }], lines: 線分 [{ p1, p2, ids, runs }], curves: 円 [{ c, r, e1, e2, runs }],
 *   label: 点の名前の位置 など
 * runs は [{ t0, t1, hidden }] (線分は 0..1, 円は度).
 */
export function buildScene(doc, geo, cam) {
  const hiddenMode = doc.settings.hidden || 'dashed';
  const d = cam.d;
  const visibleSolids = doc.elements.filter((el) => el.visible && isSolid(el) && geo.get(el.id));
  const occluders = hiddenMode === 'solid' ? [] : visibleSolids.map((el) => occluderOf(geo.get(el.id))).filter(Boolean);
  const size = Math.max(1, ...solidExtent(doc, geo).map((p) => len(p)));
  const eps = 1e-7 * size;
  const lineRuns = (p1, p2) => visibilityRuns((t) => add(p1, mul(sub(p2, p1), t)), 0, 1, occluders, d, 40, eps);
  const curveRuns = (point, t0 = 0, t1 = 360) => visibilityRuns(point, t0, t1, occluders, d, Math.max(8, Math.round((t1 - t0) / 2)), eps);
  const depth = (p) => dot(p, d);
  const scene = new Map();

  for (const el of doc.elements) {
    const g = geo.get(el.id);
    if (!el.visible || !g) continue;
    const item = { faces: [], lines: [], curves: [] };
    const line = (p1, p2, ids = []) => item.lines.push({ p1, p2, ids, runs: lineRuns(p1, p2) });
    const circle = (c, r, e1, e2, t0 = 0, t1 = 360) => {
      const point = circlePoint(c, r, e1, e2);
      item.curves.push({ c, r, e1: e1 || v(1, 0, 0), e2: e2 || v(0, 1, 0), t0, t1, runs: curveRuns(point, t0, t1) });
    };
    switch (el.type) {
      case 'segment': {
        line(g.p1, g.p2, [el.a, el.b]);
        // ラベルは画面上で線の上側 (垂直に近ければ左側)
        const a = project(cam, g.p1);
        const b = project(cam, g.p2);
        let n = { x: -(b.y - a.y), y: b.x - a.x };
        if (n.y < -1e-6 || (Math.abs(n.y) <= 1e-6 && n.x > 0)) n = { x: -n.x, y: -n.y };
        item.label = directionToPosition(n.x, n.y);
        break;
      }
      case 'polygon':
        item.faces.push({ pts: g.pts, depth: depth(centroid(g.pts)), ids: el.points });
        g.pts.forEach((p, i) => line(p, g.pts[(i + 1) % g.pts.length], [el.points[i], el.points[(i + 1) % g.pts.length]]));
        break;
      case 'cube':
      case 'box':
      case 'prism':
      case 'pyramid':
      case 'tetra': {
        const ids = solidVertexIds(doc, el);
        for (const f of g.faces) {
          const pts = f.map((i) => g.verts[i]);
          const n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
          // 塗るのは見えている面だけ
          if (dot(n, d) > 1e-12) item.faces.push({ pts, depth: depth(centroid(pts)), ids: f.map((i) => ids[i]) });
        }
        for (const [i, j] of g.edges) line(g.verts[i], g.verts[j], [ids[i], ids[j]]);
        break;
      }
      case 'sphere': {
        // 輪郭は見る方向に垂直な大円. 赤道は水平な円
        const e1 = unit(cross(UP, d)) || v(1, 0, 0);
        const e2 = cross(d, e1);
        circle(g.c, g.r, e1, e2);
        if (el.equator) circle(g.c, g.r);
        break;
      }
      case 'cylinder':
      case 'cone': {
        const top = add(g.c, v(0, 0, g.h));
        const ids = solidVertexIds(doc, el);
        circle(g.c, g.r);
        if (el.type === 'cylinder') {
          circle(top, g.r);
          // 輪郭の母線: 側面の法線が見る方向と垂直になる位置
          const base = Math.atan2(d.y, d.x);
          if (Math.hypot(d.x, d.y) > 1e-9) {
            for (const s of [1, -1]) {
              const t = base + (s * Math.PI) / 2;
              const off = v(g.r * Math.cos(t), g.r * Math.sin(t), 0);
              line(add(g.c, off), add(top, off));
            }
          }
        } else {
          // 円錐の側面の法線 (h cosθ, h sinθ, r) が d と垂直になる θ
          const A = g.h * d.x;
          const B = g.h * d.y;
          const C = g.r * d.z;
          const R = Math.hypot(A, B);
          if (R > 1e-12 && Math.abs(C) <= R) {
            const phi = Math.atan2(B, A);
            const delta = Math.acos(-C / R);
            for (const t of [phi + delta, phi - delta]) line(add(g.c, v(g.r * Math.cos(t), g.r * Math.sin(t), 0)), top, [null, ids[0]]);
          }
        }
        break;
      }
      case 'angle': {
        // 角度マークも立体に隠れる部分は破線
        const m = angleMark(el, g);
        item.angle = m;
        if (m?.right) {
          line(m.pts[0], m.pts[1]);
          line(m.pts[1], m.pts[2]);
        } else if (m) circle(m.o, m.r, m.u, m.w, 0, m.angle);
        break;
      }
      default:
    }
    if (el.type === 'point') item.label = pointLabelPosition(doc, geo, cam, el);
    scene.set(el.id, item);
  }
  return scene;
}

/** 角度マーク: 直角なら直角マーク (3 点), それ以外は弧 (平面内の円弧) */
export function angleMark(el, g) {
  const u = unit(sub(g.a, g.o));
  const b = unit(sub(g.b, g.o));
  if (!u || !b) return null;
  const angle = (Math.acos(Math.max(-1, Math.min(1, dot(u, b)))) * 180) / Math.PI;
  const w = unit(sub(b, mul(u, dot(b, u))));
  if (!w) return null;
  const r = el.radius;
  const right = el.kind === 'right' || (el.kind === 'auto' && Math.abs(angle - 90) < 0.5);
  if (right) {
    const s = r * 0.7;
    return { right: true, angle, pts: [add(g.o, mul(u, s)), add(g.o, add(mul(u, s), mul(w, s))), add(g.o, mul(w, s))] };
  }
  const point = circlePoint(g.o, r, u, w);
  const mid = circlePoint(g.o, r + 0.25, u, w)(angle / 2);
  return { right: false, angle, o: g.o, r, u, w, point, labelAt: mid };
}

/**
 * 点の名前の位置. 立体の頂点なら立体の外側、線分の端なら線と反対側 (画面上の向き).
 */
export function pointLabelPosition(doc, geo, cam, el) {
  if (el.labelPos && el.labelPos !== 'auto') return el.labelPos;
  const me = geo.get(el.id);
  if (!me) return 'above right';
  const pm = project(cam, me);
  const away = (q) => {
    const pq = project(cam, q);
    return { x: pm.x - pq.x, y: pm.y - pq.y };
  };
  for (const other of doc.elements) {
    if (!other.visible || !isSolid(other)) continue;
    const g = geo.get(other.id);
    if (g?.kind === 'poly' && solidVertexIds(doc, other).includes(el.id)) {
      const a = away(g.center);
      if (Math.hypot(a.x, a.y) > 1e-9) return directionToPosition(a.x, a.y);
    }
    if ((other.type === 'cone' || other.type === 'cylinder') && g && solidVertexIds(doc, other)[0] === el.id) return 'above';
    // 底面の中心: 楕円の奥の弧と重ならないよう横に置く
    if ((other.type === 'cone' || other.type === 'cylinder') && other.c === el.id) return 'right';
  }
  let sum = { x: 0, y: 0 };
  let first = null;
  const toward = (q) => {
    if (!q) return;
    const a = away(q);
    const l = Math.hypot(a.x, a.y);
    if (l < 1e-9) return;
    sum = { x: sum.x - a.x / l, y: sum.y - a.y / l };
    first ??= { x: -a.x / l, y: -a.y / l };
  };
  for (const other of doc.elements) {
    if (!other.visible || other.id === el.id) continue;
    if (other.type === 'segment' && (other.a === el.id || other.b === el.id)) toward(geo.get(other.a === el.id ? other.b : other.a));
    if (other.type === 'polygon' && other.points.includes(el.id)) {
      const i = other.points.indexOf(el.id);
      const n = other.points.length;
      toward(geo.get(other.points[(i + 1) % n]));
      toward(geo.get(other.points[(i - 1 + n) % n]));
    }
  }
  if (el.def.kind === 'mid' || el.def.kind === 'on') {
    toward(geo.get(el.def.a));
    toward(geo.get(el.def.b));
  }
  if (!first) return 'above right';
  let dx = -sum.x;
  let dy = -sum.y;
  if (Math.hypot(dx, dy) < 1e-6) {
    // 線の途中: 線に垂直な上側
    dx = -first.y;
    dy = first.x;
    if (dy < 0 || (Math.abs(dy) < 1e-9 && dx > 0)) {
      dx = -dx;
      dy = -dy;
    }
  }
  return directionToPosition(dx, dy);
}

/* ---------------- 名前 ---------------- */

const POINT_KINDS = { free: '点', mid: '中点', on: '辺上の点', vertex: '頂点' };

export function typeLabel(el) {
  switch (el.type) {
    case 'point':
      return POINT_KINDS[el.def.kind] || '点';
    case 'segment':
      return el.style.arrow !== 'none' ? '矢印' : '線分';
    case 'polygon':
      return '面';
    case 'prism':
      return { 3: '三角柱', 4: '四角柱' }[el.points.length] || `${el.points.length} 角柱`;
    case 'pyramid':
      return { 3: '三角錐', 4: '四角錐' }[el.points.length] || `${el.points.length} 角錐`;
    default:
      return { cube: '立方体', box: '直方体', tetra: '正四面体', sphere: '球', cylinder: '円柱', cone: '円錐', angle: '角度', text: 'テキスト' }[el.type];
  }
}

const labelOf = (doc, id) => {
  const p = doc.elements.find((x) => x.id === id);
  return p?.type === 'point' ? plainText(p.label.trim()) : '';
};

/** レイヤー一覧や TikZ のコメントに使う表示名 (「立方体 ABCD-EFGH」など) */
export function displayName(el, doc) {
  if (el.name) return el.name;
  const label = typeLabel(el);
  const names = (ids) => {
    const list = ids.map((id) => labelOf(doc, id));
    return list.every(Boolean) ? list.join('') : '';
  };
  let detail = '';
  switch (el.type) {
    case 'text':
      return `${resolveTextMode(el.text, el.mode) === 'text' ? 'テキスト' : '数式'} ${plainText(el.text, el.mode)}`;
    case 'point':
      detail = plainText(el.label);
      break;
    case 'segment':
      detail = plainText(el.label) || names([el.a, el.b]);
      break;
    case 'polygon':
      detail = names(el.points);
      break;
    case 'cube':
    case 'box':
    case 'prism': {
      const ids = solidVertexIds(doc, el);
      const half = ids.length / 2;
      const bottom = names(ids.slice(0, half));
      const top = names(ids.slice(half));
      detail = bottom && top ? `${bottom}-${top}` : bottom;
      break;
    }
    case 'pyramid': {
      const apex = labelOf(doc, el.apex);
      const base = names(el.points);
      detail = apex && base ? `${apex}-${base}` : base;
      break;
    }
    case 'tetra':
      detail = names(solidVertexIds(doc, el));
      break;
    case 'sphere':
    case 'cylinder':
    case 'cone':
      detail = labelOf(doc, el.c) && `中心 ${labelOf(doc, el.c)}`;
      break;
    case 'angle':
      detail = plainText(el.label) || (names([el.a, el.o, el.b]) && `∠${names([el.a, el.o, el.b])}`);
      break;
    default:
  }
  return detail ? `${label} ${detail}` : label;
}

export function category(el) {
  if (el.type === 'text') return resolveTextMode(el.text, el.mode) === 'text' ? 'text' : 'math';
  return el.label && el.label.trim() ? 'shape+label' : 'shape';
}

/** 新しい点の名前: A, B, …, Z, A_1, … のうち未使用のもの */
export function nextLabel(doc, taken = new Set()) {
  const used = new Set([...taken, ...doc.elements.filter((el) => el.type === 'point').map((el) => el.label.trim())]);
  for (let round = 0; ; round++) {
    for (let i = 0; i < 26; i++) {
      const name = String.fromCharCode(65 + i) + (round ? `_${round}` : '');
      if (!used.has(name)) return name;
    }
  }
}

/** 立体を作るときに、頂点の点 (k 番目) を何番目から作るか */
export function derivedVertexIndices(el) {
  const n = el.points?.length ?? 0;
  switch (el.type) {
    case 'cube':
      return [2, 3, 4, 5, 6, 7];
    case 'box':
      return [1, 3, 4, 5, 6, 7];
    case 'prism':
      return el.points.map((_, i) => n + i);
    case 'tetra':
      return [2, 3];
    case 'cylinder':
    case 'cone':
      return [0];
    default:
      return [];
  }
}
