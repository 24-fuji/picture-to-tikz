// 立体図形モードのキャンバス (SVG) エディタ
//
// GeoGebra 3D と同じく、床面 (z = 0) をクリックして点を置き、点を使って立体を作る.
// 何もない所をドラッグすると視点が回り、点をドラッグすると水平に (Shift で上下に) 動く.

import { s, clamp, fmt } from '../util.js';
import { labelToTeX, fontSizePt, cssColor, labelShift } from '../tex.js';
import { renderLabel, strokeAttrs, fillAttrs, arrowEnds, PT_PER_UNIT } from '../figure/render.js';
import { runArrow, chainPieces } from './tikz.js';
import {
  createSolidElement,
  resolveSolid,
  camera,
  project,
  unprojectAtHeight,
  heightFromScreen,
  buildScene,
  solidExtent,
  solidVertexIds,
  derivedVertexIndices,
  withDependents,
  movableRoots,
  nextLabel,
  isSolid,
  circlePoint,
  add,
  sub,
  mul,
  dist3,
} from './model.js';

export const SOLID_TOOLS = [
  { id: 'select', label: '選択・回転', key: 'V', hint: '点をドラッグで水平に移動 (Shift で上下)。図形の内側をドラッグで平行移動。球・円柱・円錐は輪郭をドラッグで半径が変わる。何もない所をドラッグで視点を回転' },
  { id: 'point', label: '点', key: 'D', hint: '床面か、辺・既存の点の上をクリックして点を置く' },
  { id: 'midpoint', label: '中点', key: 'M', hint: '2 点か、辺をクリック' },
  { id: 'segment', label: '線分', key: 'L', hint: '2 点をクリック (立体の頂点どうしを結ぶと対角線などになります)' },
  { id: 'arrow', label: '矢印 (ベクトル)', key: 'A', hint: '始点と終点をクリック' },
  { id: 'polygon', label: '面 (切り口など)', key: 'G', hint: '頂点を順にクリックし、最初の点をクリック / Enter で確定' },
  { id: 'cube', label: '立方体', key: 'C', hint: '底面の 1 辺の両端をクリック (その左側に立方体ができます)' },
  { id: 'box', label: '直方体', key: 'B', hint: '底面の対角の 2 点をクリック → 上下に動かして高さをクリック' },
  { id: 'prism', label: '角柱', key: 'P', hint: '底面の頂点を順にクリック (最初の点で閉じる) → 高さをクリック' },
  { id: 'pyramid', label: '角錐', key: 'Y', hint: '底面の頂点を順にクリック (最初の点で閉じる) → 頂点の高さをクリック' },
  { id: 'tetra', label: '正四面体', key: 'T', hint: '底面の 1 辺の両端をクリック' },
  { id: 'sphere', label: '球', key: 'S', hint: '中心 → 半径の位置の順にクリック' },
  { id: 'cylinder', label: '円柱', key: 'Z', hint: '底面の中心 → 半径の位置 → 高さの順にクリック' },
  { id: 'cone', label: '円錐', key: 'K', hint: '底面の中心 → 半径の位置 → 頂点の高さの順にクリック' },
  { id: 'angle', label: '角度マーク', key: 'N', hint: '∠AOB の順に A → 頂点 O → B をクリック (直角なら直角マーク)' },
  { id: 'text', label: '文字・数式', key: 'X', hint: '床面のクリックした位置に文字を置く' },
];

export const SOLID_TOOL_GROUPS = [
  { label: '選択', tools: ['select'] },
  { label: '点', tools: ['point', 'midpoint'] },
  { label: '線', tools: ['segment', 'arrow'] },
  { label: '面', tools: ['polygon'] },
  { label: '多面体', tools: ['cube', 'box', 'prism', 'pyramid', 'tetra'] },
  { label: '曲面の立体', tools: ['sphere', 'cylinder', 'cone'] },
  { label: '角度・文字', tools: ['angle', 'text'] },
];

/** 決まった順に入力するツールの、各クリックで受け付けるもの */
const STEPS = {
  point: ['point'],
  midpoint: ['pointOrEdge', 'point'],
  segment: ['point', 'point'],
  arrow: ['point', 'point'],
  cube: ['point', 'point'],
  tetra: ['point', 'point'],
  box: ['point', 'point', 'height'],
  sphere: ['point', 'radius'],
  cylinder: ['point', 'radius', 'height'],
  cone: ['point', 'radius', 'height'],
  angle: ['point', 'point', 'point'],
  text: ['pos'],
};
/** 底面の点を好きなだけ置くツール (閉じたあとに受け付けるもの) */
const OPEN = { polygon: null, prism: 'height', pyramid: 'height' };
const STEP_NAMES = { point: '点', pointOrEdge: '点か辺', height: '高さ', radius: '半径の位置', pos: '位置' };

const POINT_PX = 9;
const EDGE_PX = 6;

const inPolygon = (p, pts) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/** 画面上の点 p と線分 ab の距離, その位置 t */
function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-12 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1);
  return { d: Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)), t };
}

/** 凸包 (画面上の立体の範囲の当たり判定) */
function hull(pts) {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const crossZ = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && crossZ(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && crossZ(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export class SolidEditor {
  constructor(container, store, { onSelect, onToolChange, onStatus, onRequestFocus } = {}) {
    this.container = container;
    this.store = store;
    this.onSelect = onSelect || (() => {});
    this.onToolChange = onToolChange || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onRequestFocus = onRequestFocus || (() => {});
    this.view = { ppu: 50, ox: 0, oy: 0 };
    this.tool = 'select';
    this.selection = new Set();
    this.draft = null; // { inputs, closed, cursor }
    this.op = null;
    this.hoverId = null;
    this.snapMark = null;
    this.message = '';
    this.spaceDown = false;
    this.geo = new Map();
    this.scene = new Map();

    this.svg = s('svg', { class: 'canvas solid-canvas', tabindex: 0 });
    this.gFloor = s('g');
    this.gContent = s('g');
    this.gOverlay = s('g', { class: 'overlay' });
    this.svg.append(this.gFloor, this.gContent, this.gOverlay);
    container.append(this.svg);
    this.width = 0;
    this.height = 0;
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize(true);

    this.svg.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.svg.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.svg.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.svg.addEventListener('dblclick', (e) => this.doubleClick(e));
    this.svg.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    this.svg.addEventListener('pointerleave', () => {
      this.hoverId = null;
      this.snapMark = null;
      if (this.draft) this.draft.cursor = null;
      this.render();
    });
    this.svg.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get doc() {
    return this.store.state.solid;
  }

  get settings() {
    return this.doc.settings;
  }

  get toolInfo() {
    return SOLID_TOOLS.find((t) => t.id === this.tool);
  }

  element(id) {
    return this.doc.elements.find((el) => el.id === id);
  }

  selectedElements() {
    return this.doc.elements.filter((el) => this.selection.has(el.id));
  }

  /* ---------------- 表示 ---------------- */

  resize(initial = false) {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(100, rect.width);
    const h = Math.max(100, rect.height);
    if (initial || !this.width) {
      this.view.ox = w / 2;
      this.view.oy = h * 0.6;
    } else {
      this.view.ox += (w - this.width) / 2;
      this.view.oy += (h - this.height) / 2;
    }
    this.width = w;
    this.height = h;
    this.svg.setAttribute('width', w);
    this.svg.setAttribute('height', h);
    this.render();
  }

  get cam() {
    return camera(this.settings);
  }

  /** 3 次元の点 → 画面 (px) */
  toScreen(p, cam = this.cam) {
    const q = project(cam, p);
    return { x: this.view.ox + q.x * this.view.ppu, y: this.view.oy - q.y * this.view.ppu };
  }

  /** 画面 (px) → 投影面の座標 (cm) */
  toPlane(screen) {
    return { x: (screen.x - this.view.ox) / this.view.ppu, y: (this.view.oy - screen.y) / this.view.ppu };
  }

  zoomAt(factor, sx = this.width / 2, sy = this.height / 2) {
    const before = this.toPlane({ x: sx, y: sy });
    this.view.ppu = clamp(this.view.ppu * factor, 8, 600);
    this.view.ox = sx - before.x * this.view.ppu;
    this.view.oy = sy + before.y * this.view.ppu;
    this.render();
    this.status();
  }

  resetZoom() {
    this.zoomAt(50 / this.view.ppu);
  }

  /** 全体が見えるように表示を合わせる */
  fit() {
    const cam = this.cam;
    const pts = solidExtent(this.doc, resolveSolid(this.doc)).map((p) => project(cam, p));
    if (!pts.length) {
      this.view.ppu = 50;
      this.resize(true);
      return;
    }
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const pad = 70;
    const w = Math.max(Math.max(...xs) - Math.min(...xs), 1);
    const h = Math.max(Math.max(...ys) - Math.min(...ys), 1);
    this.view.ppu = clamp(Math.min((this.width - 2 * pad) / w, (this.height - 2 * pad) / h), 8, 200);
    this.view.ox = this.width / 2 - ((Math.min(...xs) + Math.max(...xs)) / 2) * this.view.ppu;
    this.view.oy = this.height / 2 + ((Math.min(...ys) + Math.max(...ys)) / 2) * this.view.ppu;
    this.render();
    this.status();
  }

  /** 視点を初期の向きに戻す */
  resetView() {
    this.store.update((st) => Object.assign(st.solid.settings, { azimuth: 25, elevation: 20 }));
  }

  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.renderNow();
    });
  }

  renderNow() {
    const cam = this.cam;
    this.geo = resolveSolid(this.doc);
    this.scene = buildScene(this.doc, this.geo, cam);
    this.renderFloor(cam);
    this.labelBoxes = [];
    this.gContent.replaceChildren(...this.drawScene(this.doc, this.geo, this.scene, cam, '', this.labelBoxes));
    this.renderOverlay(cam);
  }

  /** 床面 (z = 0) を薄い面として描く. グリッドは描かない */
  renderFloor(cam) {
    this.gFloor.replaceChildren(s('rect', { x: 0, y: 0, width: this.width, height: this.height, class: 'paper' }));
    if (this.settings.showFloor === false) return;
    const pts = solidExtent(this.doc, this.geo);
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const cx = pts.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
    const cy = pts.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;
    const hx = Math.max(3, pts.length ? (Math.max(...xs) - Math.min(...xs)) / 2 + 1.5 : 0);
    const hy = Math.max(3, pts.length ? (Math.max(...ys) - Math.min(...ys)) / 2 + 1.5 : 0);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => this.toScreen({ x: cx + sx * hx, y: cy + sy * hy, z: 0 }, cam));
    this.gFloor.append(s('path', { d: `M${corners.map((p) => `${p.x},${p.y}`).join(' L')} Z`, class: 'floor' }));
  }

  /** scene を SVG にする (面 → 見えない線 → 見える線 → 点と文字の順) */
  drawScene(doc, geo, scene, cam, cls = '', boxes = null) {
    const nodes = [];
    const ptPx = this.view.ppu / PT_PER_UNIT;
    const view = { ptPx };
    const scr = (p) => this.toScreen(p, cam);
    const hiddenMode = doc.settings.hidden || 'dashed';
    const fontPx = fontSizePt('normalsize') * ptPx;
    const faces = [];
    for (const el of doc.elements) {
      const item = scene.get(el.id);
      if (item && el.style.fill) for (const f of item.faces) faces.push({ el, f });
    }
    faces.sort((a, b) => a.f.depth - b.f.depth);
    for (const { el, f } of faces) {
      const pts = f.pts.map(scr);
      nodes.push(s('path', { d: `M${pts.map((p) => `${p.x},${p.y}`).join(' L')} Z`, ...fillAttrs(el.style), stroke: 'none', 'data-id': el.id, class: cls }));
    }
    for (const hidden of [true, false]) {
      if (hidden && hiddenMode === 'none') continue;
      for (const el of doc.elements) {
        const item = scene.get(el.id);
        if (!item || !el.style.stroke) continue;
        const style = hidden ? { ...el.style, dash: 'dashed' } : el.style;
        const g = s('g', { 'data-id': el.id, class: `el ${cls}` });
        const lineAttrs = { fill: 'none', ...strokeAttrs(style, view), 'stroke-linejoin': 'round' };
        const at = (line, t) => add(line.p1, mul(sub(line.p2, line.p1), t));
        if (el.type === 'segment' && el.style.arrow && el.style.arrow !== 'none') {
          for (const line of item.lines) {
            for (const r of line.runs) {
              if (r.hidden !== hidden) continue;
              // 矢印は線分の端を含む部分にだけ付ける
              const arr = arrowEnds([scr(at(line, r.t0)), scr(at(line, r.t1))], { ...style, arrow: runArrow(el.style.arrow, r) }, view);
              g.append(s('path', { d: `M${arr.pts[0].x},${arr.pts[0].y} L${arr.pts[1].x},${arr.pts[1].y}`, ...lineAttrs }), ...arr.nodes);
            }
          }
        } else {
          // 出力 (tikz.js) と同じく、つながる線を 1 本の折れ線にまとめて描く
          const where = new Map();
          const key = (p) => {
            const k = `${fmt(p.x, 2)},${fmt(p.y, 2)},${fmt(p.z, 2)}`;
            if (!where.has(k)) where.set(k, p);
            return k;
          };
          const pieces = item.lines.flatMap((line) => line.runs.filter((r) => r.hidden === hidden).map((r) => ({ from: key(at(line, r.t0)), to: key(at(line, r.t1)) })));
          for (const { path, closed } of chainPieces(pieces)) {
            const pts = path.map((k) => scr(where.get(k)));
            g.append(s('path', { d: `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}${closed ? ' Z' : ''}`, ...lineAttrs }));
          }
        }
        for (const curve of item.curves) {
          for (const r of curve.runs) {
            if (r.hidden !== hidden) continue;
            const point = circlePoint(curve.c, curve.r, curve.e1, curve.e2);
            const n = Math.max(4, Math.ceil((r.t1 - r.t0) / 3));
            const pts = Array.from({ length: n + 1 }, (_, i) => scr(point(r.t0 + ((r.t1 - r.t0) * i) / n)));
            g.append(s('path', { d: `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}`, ...lineAttrs }));
          }
        }
        if (g.childNodes.length) nodes.push(g);
      }
    }
    // 点・文字・ラベル
    for (const el of doc.elements) {
      const item = scene.get(el.id);
      const g3 = geo.get(el.id);
      if (!item || !g3) continue;
      const color = el.style.stroke ? cssColor(el.style.stroke, el.style.strokeTint) : '#000';
      const g = s('g', { 'data-id': el.id, class: `el ${cls}` });
      // 点・線分・角のラベルはドラッグで動かせる (el.labelShift の分だけずらす)
      const label = (tex, at, pos, px = fontPx, movable = true) => {
        if (!tex) return;
        const sh = movable ? labelShift(el) : null;
        const a = sh ? { x: at.x + sh.x * ptPx, y: at.y - sh.y * ptPx } : at;
        const lbl = renderLabel(tex, a, pos, px, color, { ptPx });
        g.append(lbl.node);
        if (movable) boxes?.push({ id: el.id, ...lbl.box });
      };
      if (el.type === 'point') {
        const c = scr(g3);
        if (el.dot) g.append(s('circle', { cx: c.x, cy: c.y, r: Math.max(2, el.size * ptPx), fill: color }));
        else g.append(s('circle', { cx: c.x, cy: c.y, r: 3, class: `ghost-point${el.def.kind === 'free' || el.def.kind === 'on' ? '' : ' dependent'}` }));
        label(labelToTeX(el.label, el.labelMode), c, item.label);
      } else if (el.type === 'segment') {
        label(labelToTeX(el.label, el.labelMode), scr(mul(add(g3.p1, g3.p2), 0.5)), item.label);
      } else if (el.type === 'angle' && item.angle) {
        const m = item.angle;
        label(labelToTeX(el.label, el.labelMode), scr(m.right ? add(m.pts[1], mul(sub(m.pts[1], g3.o), 0.6)) : m.labelAt), 'center');
      } else if (el.type === 'text') {
        const tex = labelToTeX(el.text, el.mode);
        label(tex || ' ', scr(g3), 'center', fontSizePt(el.size) * ptPx, false);
        if (!tex) g.append(s('circle', { ...scr(g3), r: 3, fill: '#aaa' }));
      }
      if (g.childNodes.length) nodes.push(g);
    }
    return nodes;
  }

  renderOverlay(cam) {
    const g = this.gOverlay;
    g.replaceChildren();
    const highlight = (id, cls) => {
      const el = this.element(id);
      if (!el?.visible) return;
      const item = this.scene.get(id);
      const g3 = this.geo.get(id);
      if (!item || !g3) return;
      const scr = (p) => this.toScreen(p, cam);
      const paths = [];
      for (const line of item.lines) paths.push([scr(line.p1), scr(line.p2)]);
      for (const curve of item.curves) paths.push(this.curveScreen(curve));
      for (const f of item.faces) paths.push([...f.pts, f.pts[0]].map(scr));
      for (const pts of paths) g.append(s('path', { d: `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}`, class: cls }));
      if (el.type === 'point' || el.type === 'text') {
        const c = scr(g3);
        g.append(s('circle', { cx: c.x, cy: c.y, r: 7, class: cls }));
      }
    };
    if (this.hoverId && !this.selection.has(this.hoverId) && !this.op) highlight(this.hoverId, 'hover-line');
    for (const id of this.selection) highlight(id, 'sel-line');
    if (this.draft) this.renderDraft(g, cam);
    if (this.snapMark) g.append(s('circle', { cx: this.snapMark.x, cy: this.snapMark.y, r: 6, class: `snap snap-${this.snapMark.kind}` }));
  }

  renderDraft(g, cam) {
    const preview = this.build(this.previewInputs(), { preview: true });
    for (const inp of this.draft.inputs) {
      if (inp.kind === 'point') {
        const c = this.toScreen(inp.cand.p, cam);
        g.append(s('circle', { cx: c.x, cy: c.y, r: 3.5, class: 'draft-point' }));
      }
    }
    if (!preview) {
      this.draftMeasure = '';
      return;
    }
    const doc = { ...this.doc, elements: [...this.doc.elements, ...preview.shapes, ...preview.created] };
    const geo = resolveSolid(doc);
    const scene = buildScene(doc, geo, cam);
    for (const id of [...this.doc.elements.map((el) => el.id)]) scene.delete(id);
    g.append(...this.drawScene(doc, geo, scene, cam, 'draft'));
    this.draftMeasure = this.measure(preview.shapes[0], geo);
  }

  /** 作図中の大きさ (ステータスバーに出す) */
  measure(el, geo) {
    const g = el && geo.get(el.id);
    if (!g) return '';
    if (g.kind === 'seg') return `長さ ${dist3(g.p1, g.p2).toFixed(2)}`;
    if (el.type === 'cube' || el.type === 'tetra') return `1 辺 ${dist3(g.verts[0], g.verts[1]).toFixed(2)}`;
    if (el.type === 'sphere') return `半径 ${g.r.toFixed(2)}`;
    if (el.type === 'cylinder' || el.type === 'cone') return `半径 ${g.r.toFixed(2)}・高さ ${Math.abs(g.h).toFixed(2)}`;
    if (el.type === 'box' || el.type === 'prism') return `高さ ${Math.abs(el.h).toFixed(2)}`;
    return '';
  }

  status() {
    this.onStatus({
      coords: this.draft ? this.draftMeasure || '' : '',
      zoom: `${Math.round((this.view.ppu / 50) * 100)}%`,
      hint: this.message || this.draftHint() || this.toolInfo.hint,
    });
  }

  draftHint() {
    const d = this.draft;
    if (!d || !d.inputs.length) return '';
    const step = this.stepKind();
    if (!step) return '';
    if (step === 'point' && this.tool in OPEN && !d.closed) return `${d.inputs.length} 点 — 最初の点をクリック / Enter で底面を閉じる、Backspace で 1 点戻す、Esc で中止`;
    return `${this.toolInfo.label}: 次の${STEP_NAMES[step]}をクリック (Esc で中止)`;
  }

  flash(message) {
    this.message = message;
    this.status();
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.message = '';
      this.status();
    }, 2500);
  }

  setSelection(ids) {
    this.selection = new Set(ids);
    this.render();
    this.onSelect([...this.selection]);
  }

  setTool(tool) {
    this.cancelDraft();
    this.tool = tool;
    this.svg.dataset.tool = tool;
    this.onToolChange(tool);
    this.status();
    this.render();
  }

  /* ---------------- 入力の解釈 ---------------- */

  localPoint(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** 次のクリックで受け付けるもの (そろっていれば null) */
  stepKind(inputs = this.draft?.inputs || [], closed = this.draft?.closed) {
    if (this.tool in OPEN) return closed ? (inputs.at(-1)?.kind === 'height' ? null : OPEN[this.tool]) : 'point';
    const steps = STEPS[this.tool] || [];
    if (this.tool === 'midpoint' && inputs[0]?.kind === 'edge') return null;
    return steps[inputs.length] || null;
  }

  pointAt(screen, exclude = new Set()) {
    let best = null;
    let bestD = POINT_PX;
    for (const el of this.doc.elements) {
      if (el.type !== 'point' || !el.visible || exclude.has(el.id)) continue;
      const g = this.geo.get(el.id);
      if (!g) continue;
      const c = this.toScreen(g);
      const d = Math.hypot(c.x - screen.x, c.y - screen.y);
      if (d < bestD) {
        bestD = d;
        best = { id: el.id, p: g };
      }
    }
    return best;
  }

  /** その位置にある辺 (両端が点のもの): { a, b, t, p, p1, p2 } */
  edgeAt(screen) {
    let best = null;
    let bestD = EDGE_PX;
    for (const [, item] of this.scene) {
      for (const line of item.lines) {
        if (!line.ids[0] || !line.ids[1]) continue;
        const { d, t } = segDist(screen, this.toScreen(line.p1), this.toScreen(line.p2));
        if (d < bestD) {
          bestD = d;
          best = { a: line.ids[0], b: line.ids[1], t, p: add(line.p1, mul(sub(line.p2, line.p1), t)), p1: line.p1, p2: line.p2 };
        }
      }
    }
    return best;
  }

  /** クリック位置の点: 既存の点 → 作図中の点 → 辺の上の点 → 床面の点 */
  pointCandidate(screen, e) {
    const existing = this.pointAt(screen);
    if (existing) return { ...existing, mark: 'vertex' };
    const i = (this.draft?.inputs || []).findIndex((inp) => inp.kind === 'point' && !inp.cand.id && Math.hypot(this.toScreen(inp.cand.p).x - screen.x, this.toScreen(inp.cand.p).y - screen.y) < POINT_PX);
    if (i >= 0) return { ...this.draft.inputs[i].cand, draft: i, mark: 'vertex' };
    if (!e?.altKey) {
      const edge = this.edgeAt(screen);
      if (edge) return { def: { kind: 'on', a: edge.a, b: edge.b, t: edge.t }, p: edge.p, mark: 'on' };
    }
    const p = unprojectAtHeight(this.cam, this.toPlane(screen), 0);
    return p && { def: { kind: 'free', ...p }, p, mark: 'ground' };
  }

  /** 高さの基準 (底面の中心など) */
  heightRef(inputs) {
    const pts = inputs.filter((inp) => inp.kind === 'point').map((inp) => inp.cand.p);
    if (this.tool === 'cylinder' || this.tool === 'cone') return pts[0];
    return mul(pts.reduce(add, { x: 0, y: 0, z: 0 }), 1 / pts.length);
  }

  /** クリックを、次の入力として解釈する */
  readInput(screen, e, inputs = this.draft?.inputs || [], closed = this.draft?.closed) {
    const kind = this.stepKind(inputs, closed);
    if (!kind) return null;
    if (kind === 'pos') {
      const p = unprojectAtHeight(this.cam, this.toPlane(screen), 0);
      return p && { kind: 'pos', p };
    }
    if (kind === 'height') {
      const ref = this.heightRef(inputs);
      const snap = this.pointAt(screen);
      const h = snap ? snap.p.z - ref.z : heightFromScreen(this.cam, ref, this.toPlane(screen));
      return { kind: 'height', h };
    }
    if (kind === 'radius') {
      const c = inputs[0].cand.p;
      const snap = this.pointAt(screen);
      const p = snap ? snap.p : unprojectAtHeight(this.cam, this.toPlane(screen), c.z);
      return p && { kind: 'radius', r: Math.hypot(p.x - c.x, p.y - c.y) };
    }
    if (kind === 'pointOrEdge' && !this.pointAt(screen)) {
      const edge = this.edgeAt(screen);
      if (edge) return { kind: 'edge', ...edge };
    }
    const cand = this.pointCandidate(screen, e);
    return cand && { kind: 'point', cand };
  }

  previewInputs() {
    const d = this.draft;
    if (!d.cursor) return d.inputs;
    const next = this.readInput(d.cursor.screen, d.cursor.e);
    return next && next.kind !== 'edge' ? [...d.inputs, next] : d.inputs;
  }

  /* ---------------- 作図 ---------------- */

  /**
   * 入力から新しい要素を作る. 戻り値 { created: 点, shapes: 図形, select } (作れなければ null).
   * 新しい点の名前は、立体なら頂点の順 (ABCD-EFGH) に付ける.
   */
  build(inputs, { preview = false } = {}) {
    const t = this.tool;
    const created = [];
    const ids = [];
    for (const inp of inputs) {
      if (inp.kind !== 'point') continue;
      const c = inp.cand;
      if (c.id) ids.push(c.id);
      else if (c.draft !== undefined) ids.push(ids[inputs.slice(0, c.draft).filter((x) => x.kind === 'point').length]);
      else {
        const pt = createSolidElement('point', { def: structuredClone(c.def), dot: t === 'point' });
        created.push(pt);
        ids.push(pt.id);
      }
    }
    const value = (kind) => inputs.find((inp) => inp.kind === kind);
    const shapes = [];
    const arrow = t === 'arrow' ? { style: { arrow: '->' } } : {};
    let solid = null;
    switch (t) {
      case 'point':
        if (!created.length) return ids.length ? { created, shapes, select: ids } : null;
        break;
      case 'midpoint': {
        const edge = value('edge');
        const [a, b] = edge ? [edge.a, edge.b] : ids;
        if (!a || !b) return null;
        shapes.push(createSolidElement('point', { def: { kind: 'mid', a, b } }));
        break;
      }
      case 'segment':
      case 'arrow':
        if (ids.length < 2) return null;
        shapes.push(createSolidElement('segment', { a: ids[0], b: ids[1], ...arrow }));
        break;
      case 'polygon':
        if (ids.length < 2) return null;
        shapes.push(ids.length === 2 ? createSolidElement('segment', { a: ids[0], b: ids[1] }) : createSolidElement('polygon', { points: ids }));
        break;
      case 'cube':
      case 'tetra':
        if (ids.length < 2) return null;
        solid = createSolidElement(t, { a: ids[0], b: ids[1] });
        break;
      case 'box': {
        const h = value('height')?.h ?? (preview ? 1 : null);
        if (ids.length < 2 || !h) return null;
        solid = createSolidElement('box', { a: ids[0], c: ids[1], h });
        break;
      }
      case 'prism': {
        const h = value('height')?.h;
        if (ids.length < 3 || !h) return ids.length >= 2 && preview ? { created, shapes: [createSolidElement('polygon', { points: ids, style: { fill: null } })], select: [] } : null;
        solid = createSolidElement('prism', { points: ids, h });
        break;
      }
      case 'pyramid': {
        const h = value('height')?.h;
        if (ids.length < 3 || !h) return ids.length >= 2 && preview ? { created, shapes: [createSolidElement('polygon', { points: ids, style: { fill: null } })], select: [] } : null;
        const base = inputs.filter((inp) => inp.kind === 'point').map((inp) => inp.cand.p);
        const c = mul(base.reduce(add, { x: 0, y: 0, z: 0 }), 1 / base.length);
        const apex = createSolidElement('point', { def: { kind: 'free', x: c.x, y: c.y, z: c.z + h }, dot: false });
        created.push(apex);
        solid = createSolidElement('pyramid', { points: ids, apex: apex.id });
        break;
      }
      case 'sphere': {
        const r = value('radius')?.r;
        if (!ids[0] || !(r > 1e-6)) return null;
        solid = createSolidElement('sphere', { c: ids[0], r });
        break;
      }
      case 'cylinder':
      case 'cone': {
        const r = value('radius')?.r;
        const h = value('height')?.h ?? (preview && r ? (t === 'cone' ? 2 * r : 2 * r) : null);
        if (!ids[0] || !(r > 1e-6) || !h) return null;
        solid = createSolidElement(t, { c: ids[0], r, h });
        break;
      }
      case 'angle':
        if (ids.length < 3) return null;
        shapes.push(createSolidElement('angle', { a: ids[0], o: ids[1], b: ids[2] }));
        break;
      case 'text': {
        const pos = value('pos');
        if (!pos) return null;
        shapes.push(createSolidElement('text', { ...pos.p }));
        break;
      }
      default:
        return null;
    }
    // 立体の頂点の点を作る
    const vertexPoints = [];
    if (solid) {
      shapes.push(solid);
      for (const k of derivedVertexIndices(solid)) {
        const vp = createSolidElement('point', { def: { kind: 'vertex', solid: solid.id, k }, dot: false });
        vertexPoints.push(vp);
      }
      created.push(...vertexPoints);
    }
    if (!preview && this.settings.autoLabel !== false && t !== 'text') {
      // 立体は頂点の順 (底面 → 上面) に名前を付ける. 円柱の上面の中心には付けない
      let order = created;
      if (solid) {
        const tmp = { ...this.doc, elements: [...this.doc.elements, ...created, solid] };
        const vids = solidVertexIds(tmp, solid);
        order = [...vids.map((id) => created.find((p) => p.id === id)).filter(Boolean), ...created.filter((p) => !vids.includes(p.id))];
        if (t === 'cylinder') order = order.filter((p) => !vertexPoints.includes(p));
      }
      const taken = new Set();
      for (const p of [...order, ...shapes.filter((x) => x.type === 'point')]) {
        p.label = nextLabel(this.doc, taken);
        taken.add(p.label);
      }
    }
    const main = shapes.length ? shapes.filter((x) => x.type !== 'point' || !solid) : created;
    return { created, shapes, select: (solid ? [solid] : main).map((x) => x.id) };
  }

  cancelDraft() {
    this.draft = null;
    this.draftMeasure = '';
    this.op = null;
    this.render();
    this.status();
  }

  commitDraft() {
    const d = this.draft;
    if (!d) return;
    this.draft = null;
    this.draftMeasure = '';
    const result = this.build(d.inputs);
    if (result && (result.created.length || result.shapes.length)) {
      this.store.update((st) => st.solid.elements.push(...result.shapes, ...result.created));
      this.setSelection(result.select);
      if (this.tool === 'text') {
        this.setTool('select');
        this.onRequestFocus('text');
        return;
      }
    } else if (result?.select) this.setSelection(result.select);
    this.render();
    this.status();
  }

  /** 底面を閉じる (角柱・角錐は次に高さを決める) */
  closeBase() {
    const d = this.draft;
    if (!d || d.closed) return;
    if (d.inputs.length < (this.tool === 'polygon' ? 2 : 3)) {
      this.flash('点が足りません');
      return;
    }
    d.closed = true;
    if (!OPEN[this.tool]) this.commitDraft();
  }

  addInput(screen, e) {
    this.draft ??= { inputs: [], closed: false, cursor: null };
    const d = this.draft;
    const inp = this.readInput(screen, e);
    if (!inp) {
      this.flash(`${STEP_NAMES[this.stepKind()] || '点'}をクリックしてください`);
      return;
    }
    this.message = '';
    if (this.tool in OPEN && !d.closed && inp.kind === 'point' && d.inputs.length) {
      const first = d.inputs[0];
      if ((inp.cand.id && inp.cand.id === first.cand.id) || inp.cand.draft === 0) {
        this.closeBase();
        return;
      }
      const last = d.inputs.at(-1);
      if ((inp.cand.id && inp.cand.id === last.cand.id) || inp.cand.draft === d.inputs.length - 1) return;
    }
    d.inputs.push(inp);
    if (!this.stepKind()) this.commitDraft();
  }

  /* ---------------- ポインタ操作 ---------------- */

  pointerDown(e) {
    this.svg.focus({ preventScroll: true });
    const screen = this.localPoint(e);
    if (e.button === 1 || e.button === 2 || this.spaceDown) {
      this.op = { kind: 'pan', last: screen };
      this.svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    this.svg.setPointerCapture(e.pointerId);
    if (this.tool === 'select') this.selectDown(e, screen);
    else this.addInput(screen, e);
    this.render();
    this.status();
  }

  /** 画面上のその位置にある線・辺 { id, curve }. curve は円 (円周・弧) のとき */
  lineAt(screen) {
    let best = null;
    let bestD = EDGE_PX;
    for (const [id, item] of this.scene) {
      const lines = item.lines.map((l) => [this.toScreen(l.p1), this.toScreen(l.p2), null]);
      for (const curve of item.curves) {
        const pts = this.curveScreen(curve);
        pts.slice(1).forEach((p, i) => lines.push([pts[i], p, curve]));
      }
      for (const [a, b, curve] of lines) {
        const { d } = segDist(screen, a, b);
        if (d < bestD) {
          bestD = d;
          best = { id, curve };
        }
      }
    }
    return best;
  }

  /** その位置をつかんで動かすと半径が変わるなら、その操作 (op). 球・円柱・円錐の輪郭と角度マーク */
  resizeOp(screen) {
    const line = !this.pointAt(screen) && this.lineAt(screen);
    const el = line && this.element(line.id);
    if (!el || el.locked || !['sphere', 'cylinder', 'cone', 'angle'].includes(el.type) || (this.selection.size > 1 && this.selection.has(el.id))) return null;
    const g = this.geo.get(el.id);
    const key = el.type === 'angle' ? 'radius' : 'r';
    const c = this.toScreen(el.type === 'angle' ? g.o : line.curve ? line.curve.c : g.c);
    // 円柱・円錐の母線は横方向の距離、ほかは中心からの距離に比例させる
    const side = !line.curve && el.type !== 'angle';
    return { kind: 'resize', id: el.id, key, side, c, r0: el[key], start: screen, moved: false };
  }

  /** 画面上のその位置の要素: 点 → 線・辺 → 立体・面の内側 */
  hit(screen) {
    const pt = this.pointAt(screen);
    if (pt) return this.element(pt.id);
    const line = this.lineAt(screen);
    if (line) return this.element(line.id);
    // 面・立体の内側 (小さいものを優先)
    let inside = null;
    let area = Infinity;
    for (const el of this.doc.elements) {
      const item = this.scene.get(el.id);
      if (!item || !(isSolid(el) || el.type === 'polygon')) continue;
      const g = this.geo.get(el.id);
      let pts = [];
      if (g.kind === 'poly') pts = g.verts;
      else if (g.kind === 'face') pts = g.pts;
      else {
        for (const curve of item.curves) pts.push(...Array.from({ length: 36 }, (_, i) => circlePoint(curve.c, curve.r, curve.e1, curve.e2)(i * 10)));
        if (el.type === 'cone') pts.push(add(g.c, { x: 0, y: 0, z: g.h }));
      }
      const hp = hull(pts.map((p) => this.toScreen(p)));
      if (hp.length < 3 || !inPolygon(screen, hp)) continue;
      const a = Math.abs(hp.reduce((acc, p, i) => acc + p.x * hp[(i + 1) % hp.length].y - hp[(i + 1) % hp.length].x * p.y, 0));
      if (a < area) {
        area = a;
        inside = el;
      }
    }
    return inside;
  }

  /** 円 (角度マークの弧も) を画面上の折れ線にする */
  curveScreen(curve) {
    const point = circlePoint(curve.c, curve.r, curve.e1, curve.e2);
    const n = Math.max(4, Math.ceil((curve.t1 - curve.t0) / 5));
    return Array.from({ length: n + 1 }, (_, i) => this.toScreen(point(curve.t0 + ((curve.t1 - curve.t0) * i) / n)));
  }

  /** 立体の高さを決める頂点か (上面の頂点・円柱の上面の中心・円錐の頂点) */
  heightVertex(pt) {
    if (pt.def.kind !== 'vertex') return null;
    const solid = this.element(pt.def.solid);
    if (!solid || !('h' in solid)) return null;
    const top = solid.type === 'prism' ? pt.def.k >= solid.points.length : solid.type === 'box' ? pt.def.k >= 4 : true;
    return top ? solid : null;
  }

  /** その位置にある、ドラッグで動かせるラベルの要素. 点の印のすぐ上は点を優先する */
  labelAt(screen) {
    const pt = this.pointAt(screen);
    if (pt && Math.hypot(this.toScreen(this.geo.get(pt.id)).x - screen.x, this.toScreen(this.geo.get(pt.id)).y - screen.y) <= 6) return null;
    for (const b of [...(this.labelBoxes || [])].reverse()) {
      const el = this.element(b.id);
      if (el && !el.locked && screen.x >= b.x && screen.x <= b.x + b.w && screen.y >= b.y && screen.y <= b.y + b.h) return el;
    }
    return null;
  }

  selectDown(e, screen) {
    // ラベル (点の名前・辺の長さなど) はドラッグで位置を変える
    const lab = !(e.ctrlKey || e.metaKey || e.shiftKey) && this.labelAt(screen);
    if (lab) {
      if (!this.selection.has(lab.id)) this.setSelection([lab.id]);
      const sh = lab.labelShift?.main || { x: 0, y: 0 };
      this.op = { kind: 'label', id: lab.id, start: screen, orig: { x: sh.x || 0, y: sh.y || 0 }, moved: false };
      return;
    }
    const el = this.hit(screen);
    if (!el) {
      if (!(e.shiftKey || e.ctrlKey || e.metaKey)) this.setSelection([]);
      // 何もない所のドラッグ: 視点を回す (斜投影では移動)
      this.op = this.settings.projection === 'oblique' ? { kind: 'pan', last: screen } : { kind: 'rotate', start: screen, az: this.settings.azimuth, el: this.settings.elevation, moved: false };
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(this.selection);
      if (next.has(el.id)) next.delete(el.id);
      else next.add(el.id);
      this.setSelection(next);
    } else if (!this.selection.has(el.id)) this.setSelection([el.id]);
    if (el.locked) return;
    const resize = !(e.ctrlKey || e.metaKey || e.shiftKey) && this.resizeOp(screen);
    if (resize) {
      this.op = resize;
      return;
    }
    const start = this.toPlane(screen);
    if (el.type === 'point') {
      if (el.def.kind === 'on') {
        this.op = { kind: 'slide', id: el.id, moved: false };
        return;
      }
      const solid = this.heightVertex(el);
      if (solid) {
        this.op = { kind: 'height', id: solid.id, h0: solid.h, ref: this.geo.get(el.id), start, moved: false };
        return;
      }
    }
    const roots = movableRoots(this.doc, this.selection.has(el.id) ? this.selection : new Set([el.id]));
    if (!roots.length) {
      if (el.type === 'point') this.flash('この点はほかの図形から決まるので、元の点を動かしてください');
      return;
    }
    this.op = {
      kind: 'move',
      start,
      vertical: e.shiftKey,
      moved: false,
      originals: new Map(roots.map((x) => [x.id, x.type === 'text' ? { x: x.x, y: x.y, z: x.z } : { x: x.def.x, y: x.def.y, z: x.def.z }])),
      ref: el.type === 'point' ? this.geo.get(el.id) : roots[0].type === 'text' ? roots[0] : { ...roots[0].def },
    };
  }

  pointerMove(e) {
    const screen = this.localPoint(e);
    const op = this.op;
    const begin = () => {
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
      }
    };
    if (op?.kind === 'pan') {
      this.view.ox += screen.x - op.last.x;
      this.view.oy += screen.y - op.last.y;
      op.last = screen;
      this.render();
      return;
    }
    if (op?.kind === 'rotate') {
      const dx = screen.x - op.start.x;
      const dy = screen.y - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) < 3) return;
      begin();
      this.store.update((st) => {
        st.solid.settings.azimuth = Math.round(((((op.az - dx * 0.4) % 360) + 540) % 360) - 180);
        st.solid.settings.elevation = Math.round(clamp(op.el + dy * 0.4, -85, 85));
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'label') {
      const dx = screen.x - op.start.x;
      const dy = screen.y - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) < 3) return;
      begin();
      // 画面の移動量 → pt (0.5pt 刻み、Alt で刻まない)
      const k = this.view.ppu / PT_PER_UNIT;
      const snap = (v) => (e.altKey ? Math.round(v * 10) / 10 : Math.round(v * 2) / 2);
      this.store.update((st) => {
        const el = st.solid.elements.find((x) => x.id === op.id);
        if (el) el.labelShift = { ...(el.labelShift || {}), main: { x: snap(op.orig.x + dx / k), y: snap(op.orig.y - dy / k) } };
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'resize') {
      if (!op.moved && Math.hypot(screen.x - op.start.x, screen.y - op.start.y) < 3) return;
      begin();
      const size = (p) => (op.side ? Math.abs(p.x - op.c.x) : Math.hypot(p.x - op.c.x, p.y - op.c.y));
      this.store.update((st) => {
        const el = st.solid.elements.find((x) => x.id === op.id);
        if (el) el[op.key] = Math.max(op.key === 'r' ? 0.05 : 0.1, (op.r0 * size(screen)) / Math.max(size(op.start), 8));
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'slide') {
      begin();
      this.store.update((st) => {
        const el = st.solid.elements.find((x) => x.id === op.id);
        const a = this.geo.get(el.def.a);
        const b = this.geo.get(el.def.b);
        if (a && b) el.def.t = segDist(screen, this.toScreen(a), this.toScreen(b)).t;
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'height') {
      begin();
      const cam = this.cam;
      const dz = heightFromScreen(cam, op.ref, this.toPlane(screen)) - heightFromScreen(cam, op.ref, op.start);
      this.store.update((st) => {
        const el = st.solid.elements.find((x) => x.id === op.id);
        const h = op.h0 + dz;
        if (Math.abs(h) > 0.05) el.h = h;
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'move') {
      const cam = this.cam;
      const cur = this.toPlane(screen);
      if (!op.moved && Math.hypot(cur.x - op.start.x, cur.y - op.start.y) * this.view.ppu < 3) return;
      begin();
      let delta;
      if (op.vertical || e.shiftKey) {
        delta = { x: 0, y: 0, z: heightFromScreen(cam, op.ref, cur) - heightFromScreen(cam, op.ref, op.start) };
      } else {
        const p0 = unprojectAtHeight(cam, op.start, op.ref.z);
        const p1 = unprojectAtHeight(cam, cur, op.ref.z);
        if (!p0 || !p1) return;
        delta = sub(p1, p0);
      }
      this.store.update((st) => {
        for (const el of st.solid.elements) {
          const o = op.originals.get(el.id);
          if (!o) continue;
          Object.assign(el.type === 'text' ? el : el.def, add(o, delta));
        }
      }, { history: false, reason: 'drag' });
    } else if (this.tool !== 'select') {
      this.hover(screen, e);
    } else {
      const lab = this.labelAt(screen);
      const el = lab || this.hit(screen);
      const resize = !lab && this.resizeOp(screen);
      this.hoverId = el?.id || null;
      this.svg.style.cursor = resize ? (Math.abs(screen.x - resize.c.x) >= Math.abs(screen.y - resize.c.y) ? 'ew-resize' : 'ns-resize') : el ? 'move' : 'grab';
    }
    this.render();
    this.status();
  }

  /** 作図中のポインタ: 吸着先の印とプレビュー */
  hover(screen, e) {
    this.hoverId = null;
    this.snapMark = null;
    const kind = this.stepKind();
    if (this.draft) this.draft.cursor = { screen, e: { altKey: e.altKey } };
    if (kind === 'point' || kind === 'pointOrEdge') {
      if (kind === 'pointOrEdge' && !this.pointAt(screen)) {
        const edge = this.edgeAt(screen);
        if (edge) {
          const a = this.toScreen(edge.p1);
          const b = this.toScreen(edge.p2);
          this.snapMark = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, kind: 'on' };
          return;
        }
      }
      const cand = this.pointCandidate(screen, e);
      if (cand && cand.mark !== 'ground') this.snapMark = { ...this.toScreen(cand.p), kind: cand.mark === 'on' ? 'on' : 'vertex' };
    }
  }

  pointerUp(e) {
    const op = this.op;
    this.op = null;
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    if (op && op.kind !== 'pan' && op.moved) {
      this.store.emit('drag-end');
      this.render();
    }
  }

  doubleClick() {
    if (this.draft && this.tool in OPEN && !this.draft.closed) {
      // ダブルクリックの 2 回目で入った点を除いて閉じる
      this.draft.inputs.pop();
      this.closeBase();
      this.render();
      this.status();
    } else if (this.tool === 'select' && this.selection.size === 1) this.onRequestFocus('label');
  }

  wheel(e) {
    e.preventDefault();
    const screen = this.localPoint(e);
    this.zoomAt(Math.exp(-e.deltaY * 0.0015), screen.x, screen.y);
  }

  /* ---------------- キーボード ---------------- */

  handleKey(e) {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    if (key === 'Escape') {
      if (this.draft) this.cancelDraft();
      else if (this.tool !== 'select') this.setTool('select');
      else this.setSelection([]);
      return true;
    }
    if (key === 'Enter' && this.draft) {
      if (this.tool in OPEN && !this.draft.closed) this.closeBase();
      else this.commitDraft();
      this.render();
      this.status();
      return true;
    }
    if (key === 'Backspace' && this.draft) {
      if (this.draft.closed) this.draft.closed = false;
      else this.draft.inputs.pop();
      if (!this.draft.inputs.length) this.cancelDraft();
      this.render();
      this.status();
      return true;
    }
    if ((key === 'Delete' || key === 'Backspace') && this.selection.size) {
      this.deleteSelection();
      return true;
    }
    if (mod && key.toLowerCase() === 'a') {
      this.setSelection(this.doc.elements.filter((el) => el.visible).map((el) => el.id));
      return true;
    }
    if (!mod && !e.altKey && key.length === 1) {
      const tool = SOLID_TOOLS.find((t) => t.key === key.toUpperCase());
      if (tool) {
        this.setTool(tool.id);
        return true;
      }
    }
    return false;
  }

  deleteSelection() {
    const unlocked = [...this.selection].filter((id) => !this.element(id)?.locked);
    if (!unlocked.length) return;
    // 立体を消すときは、その立体の頂点の点も消える
    const ids = withDependents(this.doc, unlocked);
    const extra = ids.size - unlocked.length;
    this.store.update((st) => {
      st.solid.elements = st.solid.elements.filter((el) => !ids.has(el.id));
    });
    this.setSelection([]);
    if (extra > 0) this.flash(`依存する ${extra} 個の要素も削除しました (Ctrl+Z で元に戻せます)`);
  }

  reorder(how) {
    if (!this.selection.size) return;
    this.store.update((st) => {
      const els = st.solid.elements;
      const sel = els.filter((el) => this.selection.has(el.id));
      const rest = els.filter((el) => !this.selection.has(el.id));
      if (how === 'front') st.solid.elements = [...rest, ...sel];
      else if (how === 'back') st.solid.elements = [...sel, ...rest];
    });
  }
}
