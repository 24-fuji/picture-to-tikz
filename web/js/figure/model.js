// 図モードの要素定義と幾何計算 (DOM 非依存)

import { uid, dist, distToSegment, pointInPolygon } from '../util.js';
import { directionToPosition, resolveTextMode } from '../tex.js';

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

export function createFigureDoc() {
  return {
    settings: { gridSize: 0.5, snap: true, showGrid: true, showAxes: true, scale: 1 },
    elements: [],
  };
}

const P = (x, y) => ({ x, y });

/** 要素を作る. props で初期値を上書きできる */
export function createElement(type, props = {}) {
  const base = { id: uid(), type, name: '', visible: true, locked: false, style: defaultStyle() };
  const defaults = {
    point: { x: 0, y: 0, label: '', labelMode: 'auto', labelPos: 'above right', size: 2, hollow: false },
    segment: { p1: P(0, 0), p2: P(1, 0), label: '', labelMode: 'auto', labelPos: 'auto', sloped: false },
    polygon: { points: [], closed: true, smooth: false, vertexLabels: [], edgeLabels: [], labelMode: 'auto' },
    rect: { p1: P(0, 0), p2: P(1, 1), rounded: 0 },
    circle: { c: P(0, 0), r: 1 },
    ellipse: { c: P(0, 0), rx: 1.5, ry: 1 },
    angle: { a: P(1, 0), o: P(0, 0), b: P(0, 1), radius: 0.5, kind: 'arc', label: '', labelMode: 'auto' },
    text: { x: 0, y: 0, text: 'x', mode: 'auto', pos: 'center', size: 'normalsize', rotate: 0 },
  }[type];
  const style = { ...base.style, ...(props.style || {}) };
  return { ...base, ...structuredClone(defaults), ...props, style };
}

/* ---------------- 名前・分類 ---------------- */

export const TYPE_LABELS = {
  point: '点',
  segment: '線分',
  polygon: '多角形',
  rect: '長方形',
  circle: '円',
  ellipse: '楕円',
  angle: '角度',
  text: 'テキスト',
};

export function typeLabel(el) {
  if (el.type === 'segment' && el.style.arrow !== 'none') return '矢印';
  if (el.type === 'polygon') {
    if (!el.closed) return el.smooth ? '曲線' : '折れ線';
    if (el.smooth) return '閉曲線';
    return { 3: '三角形', 4: '四角形' }[el.points.length] || '多角形';
  }
  if (el.type === 'angle' && el.kind === 'right') return '直角';
  return TYPE_LABELS[el.type];
}

/** レイヤー一覧や TikZ のコメントに使う表示名 */
export function displayName(el) {
  if (el.name) return el.name;
  const label = typeLabel(el);
  if (el.type === 'text') return `${resolveTextMode(el.text, el.mode) === 'text' ? 'テキスト' : '数式'} ${el.text}`;
  if (el.type === 'polygon' && el.vertexLabels.some(Boolean)) return `${label} ${el.vertexLabels.join('')}`;
  if ((el.type === 'point' || el.type === 'segment' || el.type === 'angle') && el.label) return `${label} ${el.label}`;
  return label;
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
  const hasLabel =
    (el.label && el.label.trim()) ||
    (el.type === 'polygon' && (el.vertexLabels.some(Boolean) || el.edgeLabels.some(Boolean)));
  return hasLabel ? 'shape+label' : 'shape';
}

/* ---------------- 幾何 ---------------- */

/** ドラッグ可能な制御点 */
export function handles(el) {
  switch (el.type) {
    case 'point':
    case 'text':
      return [{ key: 'pos', x: el.x, y: el.y }];
    case 'segment':
      return [{ key: 'p1', ...el.p1 }, { key: 'p2', ...el.p2 }];
    case 'polygon':
      return el.points.map((p, i) => ({ key: `v${i}`, ...p }));
    case 'rect': {
      const { p1, p2 } = el;
      return [
        { key: 'c00', x: p1.x, y: p1.y },
        { key: 'c10', x: p2.x, y: p1.y },
        { key: 'c11', x: p2.x, y: p2.y },
        { key: 'c01', x: p1.x, y: p2.y },
      ];
    }
    case 'circle':
      return [{ key: 'c', ...el.c }, { key: 'r', x: el.c.x + el.r, y: el.c.y }];
    case 'ellipse':
      return [{ key: 'c', ...el.c }, { key: 'rx', x: el.c.x + el.rx, y: el.c.y }, { key: 'ry', x: el.c.x, y: el.c.y + el.ry }];
    case 'angle':
      return [{ key: 'a', ...el.a }, { key: 'o', ...el.o }, { key: 'b', ...el.b }];
    default:
      return [];
  }
}

export function moveHandle(el, key, p) {
  switch (el.type) {
    case 'point':
    case 'text':
      el.x = p.x;
      el.y = p.y;
      break;
    case 'segment':
      el[key] = { x: p.x, y: p.y };
      break;
    case 'polygon':
      el.points[Number(key.slice(1))] = { x: p.x, y: p.y };
      break;
    case 'rect':
      if (key[1] === '0') el.p1.x = p.x;
      else el.p2.x = p.x;
      if (key[2] === '0') el.p1.y = p.y;
      else el.p2.y = p.y;
      break;
    case 'circle':
      if (key === 'c') el.c = { x: p.x, y: p.y };
      else el.r = Math.max(0.05, dist(el.c, p));
      break;
    case 'ellipse':
      if (key === 'c') el.c = { x: p.x, y: p.y };
      else if (key === 'rx') el.rx = Math.max(0.05, Math.abs(p.x - el.c.x));
      else el.ry = Math.max(0.05, Math.abs(p.y - el.c.y));
      break;
    case 'angle':
      el[key] = { x: p.x, y: p.y };
      break;
    default:
  }
}

export function translate(el, dx, dy) {
  const mv = (p) => ({ x: p.x + dx, y: p.y + dy });
  switch (el.type) {
    case 'point':
    case 'text':
      el.x += dx;
      el.y += dy;
      break;
    case 'segment':
    case 'rect':
      el.p1 = mv(el.p1);
      el.p2 = mv(el.p2);
      break;
    case 'polygon':
      el.points = el.points.map(mv);
      break;
    case 'circle':
    case 'ellipse':
      el.c = mv(el.c);
      break;
    case 'angle':
      el.a = mv(el.a);
      el.o = mv(el.o);
      el.b = mv(el.b);
      break;
    default:
  }
}

/** 角度マークの計算: 開始角・終了角 (度, 反時計回り), 半径 */
export function angleGeometry(el) {
  const deg = (v) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
  const start = deg({ x: el.a.x - el.o.x, y: el.a.y - el.o.y });
  let end = deg({ x: el.b.x - el.o.x, y: el.b.y - el.o.y });
  while (end <= start) end += 360;
  while (end - start > 360) end -= 360;
  return { start, end, mid: (start + end) / 2, r: el.radius };
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

const norm = (v) => {
  const l = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / l, y: v.y / l };
};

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
    const cross = (v.x - prev.x) * (next.y - v.y) - (v.y - prev.y) * (next.x - v.x);
    if (Math.sign(cross) !== orient && Math.abs(cross) > 1e-9) d = { x: -d.x, y: -d.y };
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

export function segmentLabelPosition(el) {
  if (el.labelPos && el.labelPos !== 'auto') return el.labelPos;
  const d = segmentLabelDirection(el.p1, el.p2);
  return directionToPosition(d.x, d.y);
}

/** 角度マークのラベルの位置 (弧の外側) */
export function angleLabelPoint(el) {
  const { mid, r } = angleGeometry(el);
  const rad = (mid * Math.PI) / 180;
  const dr = el.kind === 'right' ? r * 1.2 + 0.2 : r + 0.3;
  return { x: el.o.x + dr * Math.cos(rad), y: el.o.y + dr * Math.sin(rad) };
}

/** 直角マークの 3 点 */
export function rightAngleCorners(el) {
  const ua = norm({ x: el.a.x - el.o.x, y: el.a.y - el.o.y });
  const ub = norm({ x: el.b.x - el.o.x, y: el.b.y - el.o.y });
  const r = el.radius * 0.6;
  return [
    { x: el.o.x + ua.x * r, y: el.o.y + ua.y * r },
    { x: el.o.x + (ua.x + ub.x) * r, y: el.o.y + (ua.y + ub.y) * r },
    { x: el.o.x + ub.x * r, y: el.o.y + ub.y * r },
  ];
}

/** 外接矩形 (ワールド座標) */
export function bounds(el) {
  let pts;
  switch (el.type) {
    case 'circle':
      pts = [{ x: el.c.x - el.r, y: el.c.y - el.r }, { x: el.c.x + el.r, y: el.c.y + el.r }];
      break;
    case 'ellipse':
      pts = [{ x: el.c.x - el.rx, y: el.c.y - el.ry }, { x: el.c.x + el.rx, y: el.c.y + el.ry }];
      break;
    case 'angle': {
      const r = el.radius;
      pts = [{ x: el.o.x - r, y: el.o.y - r }, { x: el.o.x + r, y: el.o.y + r }];
      break;
    }
    case 'text': {
      const w = Math.max(0.3, textWidthEm(el.text) * 0.35);
      pts = [{ x: el.x - w / 2, y: el.y - 0.2 }, { x: el.x + w / 2, y: el.y + 0.2 }];
      break;
    }
    default:
      pts = handles(el);
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** 文字列の幅のおおよその見積もり (em 単位) */
export function textWidthEm(text) {
  let w = 0;
  for (const ch of String(text).replace(/\$|\\[A-Za-z]+|[{}^_]/g, (m) => (m.length > 1 ? 'x' : ''))) {
    w += /[^\x00-\x7F]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.62 : 0.5;
  }
  return w;
}

export function outlinePoints(el) {
  switch (el.type) {
    case 'segment':
      return [el.p1, el.p2];
    case 'polygon':
      return el.closed ? [...el.points, el.points[0]] : el.points;
    case 'rect': {
      const h = handles(el);
      return [...h, h[0]];
    }
    default:
      return [];
  }
}

/** クリック判定 (p はワールド座標, tol はワールド単位の許容距離) */
export function hitTest(el, p, tol, textBox) {
  switch (el.type) {
    case 'point':
      return dist(p, el) <= tol + 0.05;
    case 'text': {
      if (textBox) return p.x >= textBox.minX && p.x <= textBox.maxX && p.y >= textBox.minY && p.y <= textBox.maxY;
      const b = bounds(el);
      return p.x >= b.minX - tol && p.x <= b.maxX + tol && p.y >= b.minY - tol && p.y <= b.maxY + tol;
    }
    case 'segment':
    case 'polygon':
    case 'rect': {
      const pts = outlinePoints(el);
      for (let i = 0; i + 1 < pts.length; i++) if (distToSegment(p, pts[i], pts[i + 1]) <= tol) return true;
      if (el.style.fill && (el.type === 'rect' || el.closed)) return pointInPolygon(p, pts);
      return false;
    }
    case 'circle': {
      const d = dist(p, el.c);
      return Math.abs(d - el.r) <= tol || (!!el.style.fill && d <= el.r);
    }
    case 'ellipse': {
      const nx = (p.x - el.c.x) / el.rx;
      const ny = (p.y - el.c.y) / el.ry;
      const v = Math.hypot(nx, ny);
      return Math.abs(v - 1) * Math.min(el.rx, el.ry) <= tol || (!!el.style.fill && v <= 1);
    }
    case 'angle': {
      const d = dist(p, el.o);
      return d <= el.radius + tol;
    }
    default:
      return false;
  }
}

/** 吸着 (スナップ) 対象になる点 */
export function snapTargets(el) {
  switch (el.type) {
    case 'point':
      return [{ x: el.x, y: el.y }];
    case 'segment':
      return [el.p1, el.p2];
    case 'polygon':
      return el.points;
    case 'rect':
      return handles(el);
    case 'circle':
    case 'ellipse':
      return [el.c];
    case 'angle':
      return [el.o];
    default:
      return [];
  }
}
