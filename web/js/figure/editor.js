// 図モードのキャンバス (SVG) エディタ: 作図ツール・選択・移動・吸着・ズーム
//
// GeoGebra と同じく、座標は入力せずにクリックで作図する.
// クリックした場所に既存の点があればその点、図形が交わるところなら交点、図形の上なら図形上の点、
// それ以外なら自由な点を使う. 自由な点・図形上の点はドラッグで動かせ、依存する図形が追従する.

import { s, dist, clamp } from '../util.js';
import { View, renderElement } from './render.js';
import {
  createElement,
  resolveFigure,
  figureExtent,
  intersections,
  project,
  hitTest,
  bounds,
  isPath,
  isLinear,
  withDependents,
  withAncestors,
  movableRoots,
  radiusTarget,
  nextPointLabel,
  angleGeometry,
} from './model.js';

const TWO_POINTS = [['point'], ['point']];
const THREE_POINTS = [['point'], ['point'], ['point']];

/**
 * ツール. steps は各クリックで受け付けるもの:
 *   point: 点 (既存の点 / 交点 / 図形上の点 / 自由な点), pos: ただの位置,
 *   segment / linear (線分・直線) / circle / path (点を置ける図形): 既存の図形
 * open: 点を好きなだけ置ける (Enter / ダブルクリック / 最初の点で確定), drag: ドラッグでも 2 点目を決められる
 */
export const TOOLS = [
  { id: 'select', label: '選択・移動', key: 'V', hint: '点や図形をドラッグで動かす。円は円周か半径をドラッグで大きさが変わり、選んでから内側をドラッグで移動。空白をドラッグで範囲選択' },
  { id: 'point', label: '点', key: 'D', steps: [['point']], hint: 'クリックで点を置く。図形の上なら図形上の点、交わるところなら交点になります' },
  { id: 'midpoint', label: '中点', key: 'M', steps: [['point', 'segment'], ['point']], hint: '2 点か線分をクリック' },
  { id: 'intersect', label: '交点', key: 'I', steps: [['path'], ['path']], hint: '交わる 2 つの図形をクリック' },
  { id: 'segment', label: '線分', key: 'L', steps: TWO_POINTS, drag: true, hint: '2 点をクリック (ドラッグでも可)' },
  { id: 'arrow', label: '矢印 (ベクトル)', key: 'A', steps: TWO_POINTS, drag: true, hint: '始点と終点をクリック (ドラッグでも可)' },
  { id: 'ray', label: '半直線', key: 'Y', steps: TWO_POINTS, drag: true, hint: '始点と、通る点をクリック' },
  { id: 'line', label: '直線', key: 'K', steps: TWO_POINTS, drag: true, hint: '通る 2 点をクリック' },
  { id: 'perp', label: '垂線', key: 'U', steps: [['linear', 'point'], ['linear', 'point']], distinct: true, hint: '線と、通る点をクリック (順不同)' },
  { id: 'parallel', label: '平行線', key: 'H', steps: [['linear', 'point'], ['linear', 'point']], distinct: true, hint: '線と、通る点をクリック (順不同)' },
  { id: 'bisector', label: '垂直二等分線', key: 'B', steps: [['point', 'segment'], ['point']], hint: '2 点か線分をクリック' },
  { id: 'anglebisector', label: '角の二等分線', key: 'W', steps: THREE_POINTS, hint: '∠AOB の順に A → 頂点 O → B をクリック' },
  { id: 'tangent', label: '接線', key: 'J', steps: [['point', 'circle'], ['point', 'circle']], distinct: true, hint: '点と円をクリック (順不同)' },
  { id: 'triangle', label: '三角形', key: 'T', steps: THREE_POINTS, hint: '3 つの頂点を順にクリック' },
  { id: 'polygon', label: '多角形', key: 'G', open: true, hint: '頂点を順にクリック。最初の点をクリック / ダブルクリック / Enter で確定' },
  { id: 'regular', label: '正多角形', key: 'Q', steps: TWO_POINTS, hint: '1 辺の両端を順にクリックし、頂点の数を入力 (反時計回りにできます)' },
  { id: 'rect', label: '長方形', key: 'R', steps: TWO_POINTS, drag: true, hint: '対角の 2 点をクリック (ドラッグでも可)' },
  { id: 'polyline', label: '折れ線', key: 'P', open: true, hint: '点を順にクリック。ダブルクリック / Enter で確定' },
  { id: 'curve', label: '曲線', key: 'S', open: true, hint: '通過点を順にクリック。ダブルクリック / Enter で確定 (なめらかな曲線になります)' },
  { id: 'circle', label: '円 (中心と通る点)', key: 'C', steps: TWO_POINTS, drag: true, hint: '中心 → 円が通る点の順にクリック (ドラッグでも可)' },
  { id: 'circle3', label: '3 点を通る円', key: 'O', steps: THREE_POINTS, hint: '円が通る 3 点をクリック' },
  { id: 'ellipse', label: '楕円', key: 'E', steps: [['point'], ['pos']], drag: true, hint: '中心をクリックし、もう一度クリックで大きさを決める' },
  { id: 'angle', label: '角度マーク', key: 'N', steps: THREE_POINTS, hint: '∠AOB の順に A → 頂点 O → B をクリック' },
  { id: 'text', label: '文字・数式', key: 'X', steps: [['pos']], hint: 'クリックした位置に文字や数式を置く' },
];

/** ツールバーのまとまり (GeoGebra のツールボックスと同じく、1 つのボタンにまとめる) */
export const TOOL_GROUPS = [
  { label: '選択', tools: ['select'] },
  { label: '点', tools: ['point', 'midpoint', 'intersect'] },
  { label: '線', tools: ['segment', 'arrow', 'ray', 'line'] },
  { label: '作図', tools: ['perp', 'parallel', 'bisector', 'anglebisector', 'tangent'] },
  { label: '多角形', tools: ['triangle', 'polygon', 'regular', 'rect'] },
  { label: '曲線', tools: ['polyline', 'curve'] },
  { label: '円', tools: ['circle', 'circle3', 'ellipse'] },
  { label: '角度・文字', tools: ['angle', 'text'] },
];

const STEP_NAMES = { point: '点', segment: '線分', linear: '線', circle: '円', path: '図形', pos: '位置' };
const HANDLE_PX = 5;
const HIT_PX = 6;
const SNAP_PX = 10;

/** 入力が受け付ける種類に合う図形か */
function objectMatches(el, kinds) {
  return kinds.some((k) => (k === 'segment' && el.type === 'segment') || (k === 'linear' && isLinear(el)) || (k === 'circle' && el.type === 'circle') || (k === 'path' && isPath(el)));
}

/** 中心から見た向きに合う、大きさを変えるカーソル */
function resizeCursor(c, p) {
  const i = Math.round((Math.atan2(p.y - c.y, p.x - c.x) / Math.PI) * 4 + 8) % 4;
  return ['ew-resize', 'nesw-resize', 'ns-resize', 'nwse-resize'][i];
}

export class FigureEditor {
  constructor(container, store, { onSelect, onToolChange, onStatus, onRequestFocus } = {}) {
    this.container = container;
    this.store = store;
    this.onSelect = onSelect || (() => {});
    this.onToolChange = onToolChange || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onRequestFocus = onRequestFocus || (() => {});

    this.view = new View(50, 0, 0);
    this.tool = 'select';
    this.selection = new Set();
    this.draft = null; // 作図中: { tool, inputs, cursor, downAt }
    this.op = null; // 進行中のドラッグ操作
    this.hoverId = null;
    this.snapMark = null;
    this.message = '';
    this.labelBoxes = new Map(); // id → ワールド座標のラベル矩形の配列
    this.clipboard = [];
    this.spaceDown = false;
    this.geo = new Map();

    this.svg = s('svg', { class: 'canvas', tabindex: 0 });
    this.gPaper = s('g', { class: 'paper-layer' });
    this.gContent = s('g', { class: 'content' });
    this.gOverlay = s('g', { class: 'overlay' });
    this.svg.append(this.gPaper, this.gContent, this.gOverlay);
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
      if (this.draft) this.draft.cursor = null;
      this.snapMark = null;
      this.render();
    });
    this.svg.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get doc() {
    return this.store.state.figure;
  }

  get settings() {
    return this.doc.settings;
  }

  element(id) {
    return this.doc.elements.find((el) => el.id === id);
  }

  selectedElements() {
    return this.doc.elements.filter((el) => this.selection.has(el.id));
  }

  get toolInfo() {
    return TOOLS.find((t) => t.id === this.tool);
  }

  /* ---------------- 表示 ---------------- */

  resize(initial = false) {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(100, rect.width);
    const h = Math.max(100, rect.height);
    if (initial || !this.width) {
      this.view.ox = Math.round(w * 0.3);
      this.view.oy = Math.round(h * 0.7);
    } else {
      // 中心を保ったままリサイズ
      this.view.ox += (w - this.width) / 2;
      this.view.oy += (h - this.height) / 2;
    }
    this.width = w;
    this.height = h;
    this.svg.setAttribute('width', w);
    this.svg.setAttribute('height', h);
    this.render();
  }

  zoomAt(factor, sx = this.width / 2, sy = this.height / 2) {
    const before = this.view.toWorld({ x: sx, y: sy });
    this.view.ppu = clamp(this.view.ppu * factor, 8, 600);
    const after = this.view.toScreen(before);
    this.view.ox += sx - after.x;
    this.view.oy += sy - after.y;
    this.render();
    this.status();
  }

  resetZoom() {
    this.zoomAt(50 / this.view.ppu);
  }

  /** 全体が見えるように表示を合わせる */
  fit() {
    const geo = resolveFigure(this.doc);
    const list = this.doc.elements.filter((el) => el.visible).map((el) => bounds(el, geo.get(el.id))).filter(Boolean);
    if (!list.length) {
      this.view.ppu = 50;
      this.resize(true);
      return;
    }
    const b = list.reduce((a, c) => ({
      minX: Math.min(a.minX, c.minX),
      minY: Math.min(a.minY, c.minY),
      maxX: Math.max(a.maxX, c.maxX),
      maxY: Math.max(a.maxY, c.maxY),
    }));
    const pad = 80;
    const w = Math.max(b.maxX - b.minX, 1);
    const h = Math.max(b.maxY - b.minY, 1);
    this.view.ppu = clamp(Math.min((this.width - 2 * pad) / w, (this.height - 2 * pad) / h), 8, 200);
    this.view.ox = this.width / 2 - ((b.minX + b.maxX) / 2) * this.view.ppu;
    this.view.oy = this.height / 2 + ((b.minY + b.maxY) / 2) * this.view.ppu;
    this.render();
    this.status();
  }

  /** 図を描く平面 (グリッドや座標軸は描かない) */
  renderPaper() {
    this.gPaper.replaceChildren(s('rect', { x: 0, y: 0, width: this.width, height: this.height, class: 'paper' }));
  }

  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.renderNow();
    });
  }

  renderNow() {
    this.view.scale = Number(this.settings.scale) > 0 ? Number(this.settings.scale) : 1;
    this.geo = resolveFigure(this.doc);
    const fig = { doc: this.doc, geo: this.geo, extent: figureExtent(this.doc, this.geo) };
    this.renderPaper();
    this.gContent.replaceChildren();
    this.labelBoxes.clear();
    for (const el of this.doc.elements) {
      const { node, boxes } = renderElement(el, this.geo.get(el.id), this.view, fig);
      this.gContent.append(node);
      this.labelBoxes.set(
        el.id,
        boxes.map((b) => {
          const p1 = this.view.toWorld({ x: b.x, y: b.y + b.h });
          const p2 = this.view.toWorld({ x: b.x + b.w, y: b.y });
          return { minX: p1.x, minY: p1.y, maxX: p2.x, maxY: p2.y, key: b.key };
        }),
      );
    }
    this.renderOverlay(fig);
  }

  /** 図形を強調表示する (選択中・ポインタの下) */
  highlight(g, el, cls, fig) {
    const { node } = renderElement({ ...el, visible: true }, this.geo.get(el.id), this.view, fig);
    node.classList.add(cls);
    node.querySelectorAll('text').forEach((t) => t.remove());
    g.append(node);
  }

  renderOverlay(fig) {
    const g = this.gOverlay;
    g.replaceChildren();
    if (this.hoverId && !this.selection.has(this.hoverId) && !this.op) {
      const el = this.element(this.hoverId);
      if (el?.visible) this.highlight(g, el, 'hover-obj', fig);
    }
    const selected = this.selectedElements().filter((el) => el.visible);
    for (const el of selected) this.highlight(g, el, 'sel-obj', fig);
    // 選択中の文字やラベルは枠で示す
    for (const el of selected) {
      for (const b of this.labelBoxes.get(el.id) || []) {
        const a = this.view.toScreen({ x: b.minX, y: b.maxY });
        const c = this.view.toScreen({ x: b.maxX, y: b.minY });
        g.append(s('rect', { x: a.x - 2, y: a.y - 2, width: c.x - a.x + 4, height: c.y - a.y + 4, class: 'sel-box' }));
      }
    }
    if (selected.length === 1 && !selected[0].locked && this.tool === 'select') {
      for (const hd of this.handles(selected[0])) {
        const p = this.view.toScreen(hd);
        g.append(s('rect', { x: p.x - HANDLE_PX, y: p.y - HANDLE_PX, width: HANDLE_PX * 2, height: HANDLE_PX * 2, class: 'handle' }));
      }
    }
    if (this.draft) this.renderDraft(g);
    if (this.op?.kind === 'box') {
      const a = this.view.toScreen(this.op.start);
      const c = this.view.toScreen(this.op.current);
      g.append(s('rect', { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), width: Math.abs(a.x - c.x), height: Math.abs(a.y - c.y), class: 'rubber' }));
    }
    if (this.snapMark) {
      const p = this.view.toScreen(this.snapMark);
      g.append(s('circle', { cx: p.x, cy: p.y, r: 6, class: `snap snap-${this.snapMark.kind}` }));
    }
  }

  /** 作図中の図形 (確定前のプレビュー) */
  renderDraft(g) {
    const d = this.draft;
    for (const inp of d.inputs) {
      if (inp.kind === 'obj') this.highlight(g, this.element(inp.id), 'sel-obj', { doc: this.doc, geo: this.geo, extent: figureExtent(this.doc, this.geo) });
    }
    const preview = this.build(this.previewInputs(), { preview: true });
    if (!preview) return;
    const doc = { ...this.doc, elements: [...this.doc.elements, ...preview.created, ...preview.shapes] };
    const geo = resolveFigure(doc);
    const fig = { doc, geo, extent: figureExtent(this.doc, this.geo) };
    for (const el of [...preview.shapes, ...preview.created]) {
      const { node } = renderElement(el, geo.get(el.id), this.view, fig);
      node.classList.add('draft');
      g.append(node);
    }
    this.draftMeasure = this.measure(preview.shapes[0], geo);
  }

  /** 作図中の長さ・半径・角度 (ステータスバーに出す) */
  measure(el, geo) {
    const g = el && geo.get(el.id);
    if (!g) return '';
    if (g.kind === 'seg') return `長さ ${dist(g.p1, g.p2).toFixed(2)}`;
    if (g.kind === 'circle') return `半径 ${g.r.toFixed(2)}`;
    if (g.kind === 'angle') {
      const a = angleGeometry(g);
      return `${(a.end - a.start).toFixed(1)}°`;
    }
    return '';
  }

  status() {
    const d = this.draft;
    this.onStatus({
      coords: d ? this.draftMeasure || '' : '',
      zoom: `${Math.round((this.view.ppu / 50) * 100)}%`,
      hint: this.message || this.draftHint() || this.toolInfo.hint,
    });
  }

  draftHint() {
    const d = this.draft;
    const t = this.toolInfo;
    if (!d || !d.inputs.length) return '';
    if (t.open) return `${d.inputs.length} 点配置済み — ダブルクリック / Enter で確定、Backspace で 1 点戻す、Esc で中止`;
    const step = this.stepKinds(d.inputs.length);
    return `${t.label}: 次の${step.map((k) => STEP_NAMES[k]).join('か')}をクリック (Esc で中止)`;
  }

  /** 一時的なメッセージ (次の操作で消える) */
  flash(message) {
    this.message = message;
    this.status();
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.message = '';
      this.status();
    }, 2500);
  }

  /* ---------------- 選択・ツール ---------------- */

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

  /** 操作中のツールが i 番目の入力で受け付ける種類 */
  stepKinds(i) {
    const t = this.toolInfo;
    if (t.open) return ['point'];
    let kinds = t.steps[Math.min(i, t.steps.length - 1)];
    // 垂線など「線と点」を順不同で受け取るツールは、2 つ目は 1 つ目と違う種類だけ
    if (t.distinct && i > 0 && this.draft) {
      const first = this.draft.inputs[0];
      kinds = kinds.filter((k) => (first.kind === 'point' ? k !== 'point' : k === 'point'));
    }
    return kinds;
  }

  /* ---------------- 座標と吸着 ---------------- */

  localPoint(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** その位置にある既存の点 (近いもの) */
  pointAt(world, exclude = new Set()) {
    const tol = SNAP_PX / this.view.ppu;
    let best = null;
    let bestD = tol;
    for (const el of this.doc.elements) {
      if (el.type !== 'point' || !el.visible || exclude.has(el.id)) continue;
      const g = this.geo.get(el.id);
      if (!g) continue;
      const d = dist(g, world);
      if (d < bestD) {
        bestD = d;
        best = el;
      }
    }
    return best;
  }

  /** その位置にある図形 (点以外). kinds で種類を絞る */
  objectAt(world, kinds, exclude = new Set()) {
    const tol = HIT_PX / this.view.ppu;
    let best = null;
    let bestD = tol;
    for (const el of this.doc.elements) {
      if (!el.visible || el.type === 'point' || exclude.has(el.id) || !objectMatches(el, kinds)) continue;
      const pr = project(this.geo.get(el.id), world);
      if (pr && pr.d < bestD) {
        bestD = pr.d;
        best = el;
      }
    }
    return best;
  }

  /**
   * クリック位置の点の候補: 既存の点 → 作図中の点 → 交点 → 図形上の点 → 自由な点.
   * 戻り値: { id } (既存) | { draft: i } | { def } (新しく作る点) に x, y と吸着の種類 mark を付けたもの.
   */
  pointCandidate(world, e, exclude = new Set()) {
    const existing = this.pointAt(world, exclude);
    if (existing) return { id: existing.id, ...this.geo.get(existing.id), mark: 'vertex' };
    const tol = SNAP_PX / this.view.ppu;
    const pending = (this.draft?.inputs || []).findIndex((inp) => inp.kind === 'point' && inp.cand.def && dist(inp.cand, world) < tol);
    if (pending >= 0) return { ...this.draft.inputs[pending].cand, draft: pending, mark: 'vertex' };
    if (!e?.altKey) {
      const near = this.doc.elements.filter((el) => el.visible && isPath(el) && !exclude.has(el.id) && (project(this.geo.get(el.id), world)?.d ?? Infinity) < tol);
      let best = null;
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) {
          intersections(this.geo.get(near[i].id), this.geo.get(near[j].id)).forEach((p, idx) => {
            const d = dist(p, world);
            if (d < tol && (!best || d < best.d)) best = { d, def: { kind: 'intersect', o1: near[i].id, o2: near[j].id, idx }, x: p.x, y: p.y, mark: 'intersect' };
          });
        }
      }
      if (best) return best;
      let on = null;
      for (const el of near) {
        const pr = project(this.geo.get(el.id), world);
        if (!on || pr.d < on.d) on = { d: pr.d, def: { kind: 'on', obj: el.id, t: pr.t }, x: pr.point.x, y: pr.point.y, mark: 'on' };
      }
      if (on) return on;
    }
    return { def: { kind: 'free', x: world.x, y: world.y }, x: world.x, y: world.y, mark: 'free' };
  }

  /** クリック位置を、操作中のツールの次の入力として解釈する (受け付けないなら null) */
  readInput(world, e) {
    const kinds = this.stepKinds(this.draft?.inputs.length || 0);
    if (kinds.includes('pos')) return { kind: 'pos', x: world.x, y: world.y };
    const objKinds = kinds.filter((k) => k !== 'point');
    if (kinds.includes('point')) {
      const pt = this.pointAt(world);
      if (pt) return { kind: 'point', cand: { id: pt.id, ...this.geo.get(pt.id) } };
    }
    if (objKinds.length) {
      const obj = this.objectAt(world, objKinds);
      if (obj) return { kind: 'obj', id: obj.id, type: obj.type };
    }
    if (kinds.includes('point')) return { kind: 'point', cand: this.pointCandidate(world, e) };
    return null;
  }

  /**
   * その位置にある、ドラッグで動かせるラベル { el, key }. 点のすぐ上 (点の印) は点を優先する
   */
  labelAt(world, screen) {
    const pt = this.pointAt(world);
    if (pt && dist(this.view.toScreen(this.geo.get(pt.id)), screen) <= 6) return null;
    const els = this.doc.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      if (!el.visible || el.locked) continue;
      const b = (this.labelBoxes.get(el.id) || []).find((x) => x.key && world.x >= x.minX && world.x <= x.maxX && world.y >= x.minY && world.y <= x.maxY);
      if (b) return { el, key: b.key };
    }
    return null;
  }

  /** 画面上のその位置にある一番上の要素 (点を優先) */
  hit(world) {
    const pt = this.pointAt(world);
    if (pt) return pt;
    const tol = HIT_PX / this.view.ppu;
    const els = this.doc.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      if (!el.visible || el.type === 'point') continue;
      const boxes = this.labelBoxes.get(el.id) || [];
      const inLabel = boxes.some((b) => world.x >= b.minX && world.x <= b.maxX && world.y >= b.minY && world.y <= b.maxY);
      if (inLabel || hitTest(el, this.geo.get(el.id), world, tol, el.type === 'text' ? boxes[0] : null)) return el;
    }
    // 点のラベルをクリックした場合
    for (const el of els) {
      if (el.type !== 'point' || !el.visible) continue;
      if ((this.labelBoxes.get(el.id) || []).some((b) => world.x >= b.minX && world.x <= b.maxX && world.y >= b.minY && world.y <= b.maxY)) return el;
    }
    return null;
  }

  /** 選択中の図形の大きさを変える□ (半径で決めた円・楕円だけ. それ以外は点を動かす) */
  handles(el) {
    const g = this.geo.get(el.id);
    if (!g) return [];
    if (el.type === 'circle' && el.def.kind === 'radius') return [{ key: 'r', x: g.c.x + g.r, y: g.c.y }];
    if (el.type === 'ellipse') return [{ key: 'rx', x: g.c.x + g.rx, y: g.c.y }, { key: 'ry', x: g.c.x, y: g.c.y + g.ry }];
    return [];
  }

  hitHandle(screen) {
    const sel = this.selectedElements();
    if (sel.length !== 1 || sel[0].locked || !sel[0].visible) return null;
    for (const hd of this.handles(sel[0])) {
      const p = this.view.toScreen(hd);
      if (Math.abs(p.x - screen.x) <= HANDLE_PX + 2 && Math.abs(p.y - screen.y) <= HANDLE_PX + 2) return { id: sel[0].id, key: hd.key };
    }
    return null;
  }

  /**
   * その図形をつかんで動かすと大きさが変わるなら、その操作 (op). 円周・円の半径・楕円の周・角度マーク.
   * 複数選択しているときは、まとめて動かす方を優先する
   */
  resizeOp(el, world) {
    if (el.locked || (this.selection.size > 1 && this.selection.has(el.id))) return null;
    const g = this.geo.get(el.id);
    if (!g) return null;
    const tol = HIT_PX / this.view.ppu;
    const base = { kind: 'resize', type: el.type, start: world, moved: false };
    if (el.type === 'angle') return { ...base, id: el.id, c: g.o, r0: g.radius };
    if (el.type === 'ellipse') {
      const v = Math.hypot((world.x - g.c.x) / g.rx, (world.y - g.c.y) / g.ry);
      return Math.abs(v - 1) * Math.min(g.rx, g.ry) <= tol ? { ...base, id: el.id, c: g.c, rx: g.rx, ry: g.ry } : null;
    }
    const target = radiusTarget(this.doc, el);
    const circle = target && this.geo.get(target.circle.id);
    if (!circle || (el.type === 'circle' && Math.abs(dist(world, circle.c) - circle.r) > tol)) return null;
    return { ...base, type: 'circle', id: target.circle.id, c: { ...circle.c }, r0: circle.r, points: new Map(target.points.map((id) => [id, { ...this.geo.get(id) }])) };
  }

  /** 選択中の円・楕円の内側か (つかむと、大きさを変えずに動かせる) */
  insideSelected(world) {
    const [el, ...rest] = this.selectedElements();
    if (!el || rest.length || el.locked || !el.visible) return null;
    const g = this.geo.get(el.id);
    if (!g || !['circle', 'ellipse'].includes(el.type)) return null;
    return Math.hypot((world.x - g.c.x) / (g.rx ?? g.r), (world.y - g.c.y) / (g.ry ?? g.r)) < 1 ? el : null;
  }

  /* ---------------- 作図 ---------------- */

  /** プレビュー用の入力: これまでの入力 + ポインタの位置 (次が点か位置のとき) */
  previewInputs() {
    const d = this.draft;
    const inputs = [...d.inputs];
    const kinds = this.stepKinds(inputs.length);
    if (d.cursor && (kinds.includes('point') || kinds.includes('pos')) && (this.toolInfo.open || inputs.length < this.toolInfo.steps.length)) {
      inputs.push(kinds.includes('pos') ? { kind: 'pos', x: d.cursor.x, y: d.cursor.y } : { kind: 'point', cand: d.cursor });
    }
    return inputs;
  }

  /** 入力がそろったか */
  isComplete(inputs) {
    const t = this.toolInfo;
    if (t.open) return false;
    if ((t.id === 'midpoint' || t.id === 'bisector') && inputs[0]?.kind === 'obj') return true;
    return inputs.length >= t.steps.length;
  }

  /**
   * 入力から新しい要素を作る. 戻り値 { created: 新しい点, shapes: 図形, select: 選択する id } (作れなければ null).
   * preview なら名前を付けず、ダイアログも出さない.
   */
  build(inputs, { preview = false } = {}) {
    const t = this.toolInfo;
    const created = [];
    const taken = new Set();
    const autoLabel = !preview && this.settings.autoLabel !== false && t.id !== 'rect' && t.id !== 'text';
    // 入力の点を id にする (新しい点はここで作る)
    const ids = [];
    for (const inp of inputs) {
      if (inp.kind !== 'point') {
        ids.push(inp.kind === 'obj' ? inp.id : null);
        continue;
      }
      const c = inp.cand;
      if (c.id) ids.push(c.id);
      else if (c.draft !== undefined) ids.push(ids[c.draft]);
      else {
        const label = autoLabel ? nextPointLabel(this.doc, taken) : '';
        taken.add(label);
        const pt = createElement('point', { def: structuredClone(c.def), dot: t.id === 'point', label });
        created.push(pt);
        ids.push(pt.id);
      }
    }
    const pointIds = ids.filter((id, i) => inputs[i].kind === 'point');
    const objOf = (type) => inputs.find((inp) => inp.kind === 'obj' && (!type || inp.type === type));
    const shapes = [];
    const arrow = t.id === 'arrow' ? { style: { arrow: '->' } } : {};
    const endpoints = () => {
      const seg = objOf('segment');
      return seg ? [this.element(seg.id).a, this.element(seg.id).b] : pointIds;
    };
    const newPoint = (def) => {
      const label = autoLabel ? nextPointLabel(this.doc, taken) : '';
      taken.add(label);
      return createElement('point', { def, label });
    };
    switch (t.id) {
      case 'point':
        if (!created.length) return { created, shapes, select: pointIds };
        break;
      case 'midpoint': {
        const [a, b] = endpoints();
        if (!a || !b) return null;
        shapes.push(newPoint({ kind: 'mid', a, b }));
        break;
      }
      case 'intersect': {
        const [o1, o2] = inputs.map((inp) => inp.id);
        if (!o1 || !o2 || o1 === o2) return null;
        const n = intersections(this.geo.get(o1), this.geo.get(o2)).length;
        for (let idx = 0; idx < n; idx++) shapes.push(newPoint({ kind: 'intersect', o1, o2, idx }));
        if (!n && !preview) this.flash('この 2 つは交わっていません');
        break;
      }
      case 'segment':
      case 'arrow':
        if (pointIds.length < 2) return null;
        shapes.push(createElement('segment', { a: pointIds[0], b: pointIds[1], ...arrow }));
        break;
      case 'ray':
      case 'line':
        if (pointIds.length < 2) return null;
        shapes.push(createElement('line', { def: { kind: t.id === 'ray' ? 'ray' : 'through', a: pointIds[0], b: pointIds[1] } }));
        break;
      case 'perp':
      case 'parallel': {
        const ref = objOf();
        if (!ref || !pointIds[0]) return null;
        shapes.push(createElement('line', { def: { kind: t.id, ref: ref.id, p: pointIds[0] } }));
        break;
      }
      case 'bisector': {
        const [a, b] = endpoints();
        if (!a || !b) return null;
        shapes.push(createElement('line', { def: { kind: 'bisector', a, b } }));
        break;
      }
      case 'anglebisector':
        if (pointIds.length < 3) return null;
        shapes.push(createElement('line', { def: { kind: 'anglebisector', a: pointIds[0], o: pointIds[1], b: pointIds[2] } }));
        break;
      case 'tangent': {
        const circ = objOf('circle');
        if (!circ || !pointIds[0]) return null;
        for (const idx of [0, 1]) shapes.push(createElement('line', { def: { kind: 'tangent', circle: circ.id, p: pointIds[0], idx } }));
        break;
      }
      case 'triangle':
      case 'polygon':
      case 'polyline':
      case 'curve': {
        const closed = t.id === 'triangle' || t.id === 'polygon';
        if (pointIds.length < 2) return null;
        if (pointIds.length === 2 && closed && !preview) {
          shapes.push(createElement('segment', { a: pointIds[0], b: pointIds[1] }));
          break;
        }
        shapes.push(createElement('polygon', { points: pointIds, closed: closed && pointIds.length >= 3, smooth: t.id === 'curve' }));
        break;
      }
      case 'regular': {
        if (pointIds.length < 2) return null;
        let n = 5;
        if (!preview) {
          n = Number.parseInt(prompt('頂点の数 (3〜20)', String(this.lastRegular || 5)), 10);
          if (!(n >= 3 && n <= 20)) return null;
          this.lastRegular = n;
        }
        const [a, b] = pointIds;
        const vertices = [a, b];
        for (let k = 2; k < n; k++) {
          const v = newPoint({ kind: 'regular', a, b, n, k });
          created.push(v);
          vertices.push(v.id);
        }
        shapes.push(createElement('polygon', { points: vertices }));
        break;
      }
      case 'rect':
        if (pointIds.length < 2) return null;
        shapes.push(createElement('rect', { a: pointIds[0], b: pointIds[1] }));
        break;
      case 'circle':
        if (pointIds.length < 2) return null;
        shapes.push(createElement('circle', { def: { kind: 'center', c: pointIds[0], p: pointIds[1] } }));
        break;
      case 'circle3':
        if (pointIds.length < 3) return null;
        shapes.push(createElement('circle', { def: { kind: 'three', a: pointIds[0], b: pointIds[1], c: pointIds[2] } }));
        break;
      case 'ellipse': {
        const pos = inputs[1];
        const c = inputs[0]?.cand;
        if (!c || !pos) return null;
        shapes.push(createElement('ellipse', { c: pointIds[0], rx: Math.max(0.05, Math.abs(pos.x - c.x)), ry: Math.max(0.05, Math.abs(pos.y - c.y)) }));
        break;
      }
      case 'angle':
        if (pointIds.length < 3) return null;
        shapes.push(createElement('angle', { a: pointIds[0], o: pointIds[1], b: pointIds[2] }));
        break;
      case 'text':
        if (!inputs[0]) return null;
        shapes.push(createElement('text', { x: inputs[0].x, y: inputs[0].y }));
        break;
      default:
        return null;
    }
    const main = shapes.length ? shapes : created;
    return { created, shapes, select: main.map((el) => el.id) };
  }

  cancelDraft() {
    this.draft = null;
    this.draftMeasure = '';
    this.op = null;
    this.render();
    this.status();
  }

  /** 作図を確定して文書に追加する */
  commitDraft() {
    const d = this.draft;
    if (!d) return;
    this.draft = null;
    this.draftMeasure = '';
    const result = this.build(d.inputs);
    this.lastCommit = Date.now();
    if (result && (result.created.length || result.shapes.length)) {
      // 点は図形より手前に描く
      this.store.update((st) => st.figure.elements.push(...result.shapes, ...result.created));
      this.setSelection(result.select);
      if (this.tool === 'text') {
        this.setTool('select');
        this.onRequestFocus('text');
        return;
      }
    } else if (result?.select) {
      this.setSelection(result.select);
    }
    // GeoGebra と同じく、ツールは続けて使える (Esc で選択に戻る)
    this.render();
    this.status();
  }

  /** 作図中のクリック */
  addInput(world, e, screen) {
    const inp = this.readInput(world, e);
    if (!inp) {
      const kinds = this.stepKinds(this.draft?.inputs.length || 0);
      this.flash(`${kinds.map((k) => STEP_NAMES[k]).join('か')}をクリックしてください`);
      return;
    }
    this.message = '';
    this.draft ??= { tool: this.tool, inputs: [], cursor: null, downAt: null };
    const d = this.draft;
    const t = this.toolInfo;
    if (t.open && inp.kind === 'point' && d.inputs.length) {
      const same = (a, b) => (a.cand.id && a.cand.id === b.cand.id) || (b.cand.draft !== undefined && d.inputs[b.cand.draft] === a);
      // 最初の点をもう一度クリック → 多角形を閉じる. 直前の点 → 確定
      if (same(d.inputs[0], inp) && d.inputs.length >= 3) {
        this.commitDraft();
        return;
      }
      if (same(d.inputs[d.inputs.length - 1], inp)) {
        if (d.inputs.length >= 2) this.commitDraft();
        return;
      }
    }
    d.inputs.push(inp);
    if (d.inputs.length === 1 && t.drag) d.downAt = screen;
    if (this.isComplete(d.inputs)) this.commitDraft();
  }

  /* ---------------- ポインタ操作 ---------------- */

  pointerDown(e) {
    this.svg.focus({ preventScroll: true });
    const screen = this.localPoint(e);
    const world = this.view.toWorld(screen);
    this.geo = resolveFigure(this.doc);

    if (e.button === 1 || e.button === 2 || this.spaceDown) {
      this.op = { kind: 'pan', last: screen };
      this.svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    this.svg.setPointerCapture(e.pointerId);
    if (this.tool === 'select') this.selectDown(e, screen, world);
    else this.addInput(world, e, screen);
    this.render();
    this.status();
  }

  selectDown(e, screen, world) {
    const handle = this.hitHandle(screen);
    if (handle) {
      this.store.checkpoint();
      this.op = { kind: 'handle', ...handle };
      return;
    }
    // ラベル (点の名前・辺の長さなど) はドラッグで位置を変える
    const lab = !(e.shiftKey || e.ctrlKey || e.metaKey) && this.labelAt(world, screen);
    if (lab) {
      if (!this.selection.has(lab.el.id)) this.setSelection([lab.el.id]);
      const sh = lab.el.labelShift?.[lab.key] || { x: 0, y: 0 };
      this.op = { kind: 'label', id: lab.el.id, key: lab.key, start: screen, orig: { x: sh.x || 0, y: sh.y || 0 }, moved: false };
      return;
    }
    const hit = this.hit(world);
    const inside = !hit && !(e.shiftKey || e.ctrlKey || e.metaKey) && this.insideSelected(world);
    const el = hit || inside;
    if (!el) {
      if (!(e.shiftKey || e.ctrlKey || e.metaKey)) this.setSelection([]);
      this.op = { kind: 'box', start: world, current: world, additive: e.shiftKey || e.ctrlKey || e.metaKey, base: new Set(this.selection) };
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const next = new Set(this.selection);
      if (next.has(el.id)) next.delete(el.id);
      else next.add(el.id);
      this.setSelection(next);
    } else if (!this.selection.has(el.id)) {
      this.setSelection([el.id]);
    }
    if (el.locked) return;
    const resize = !inside && !(e.shiftKey || e.ctrlKey || e.metaKey) && this.resizeOp(el, world);
    if (resize) {
      this.op = resize;
      return;
    }
    if (el.type === 'point' && el.def.kind === 'on') {
      // 図形上の点は図形に沿って動かす
      this.op = { kind: 'slide', id: el.id, moved: false };
      return;
    }
    // 自由な点と文字 (選択中の図形の元になっているもの) をまとめて平行移動する
    const ids = this.selection.has(el.id) ? this.selection : new Set([el.id]);
    const roots = movableRoots(this.doc, ids);
    if (!roots.length) {
      if (inside) this.setSelection([]);
      if (el.type === 'point') this.flash('この点はほかの図形から決まるので、元の点を動かしてください');
      return;
    }
    this.op = {
      kind: 'move',
      inside: !!inside,
      start: world,
      moved: false,
      originals: new Map(roots.map((x) => [x.id, x.type === 'text' ? { x: x.x, y: x.y } : { x: x.def.x, y: x.def.y }])),
    };
  }

  pointerMove(e) {
    const screen = this.localPoint(e);
    const world = this.view.toWorld(screen);
    const op = this.op;

    if (op?.kind === 'pan') {
      this.view.ox += screen.x - op.last.x;
      this.view.oy += screen.y - op.last.y;
      op.last = screen;
      this.render();
      return;
    }

    if (op?.kind === 'handle') {
      this.store.update((st) => {
        const el = st.figure.elements.find((x) => x.id === op.id);
        const g = this.geo.get(op.id);
        if (!el || !g) return;
        if (op.key === 'r') el.def.r = Math.max(0.05, dist(g.c, world));
        else if (op.key === 'rx') el.rx = Math.max(0.05, Math.abs(world.x - g.c.x));
        else el.ry = Math.max(0.05, Math.abs(world.y - g.c.y));
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'resize') {
      if (!op.moved && dist(world, op.start) * this.view.ppu < 3) return;
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
      }
      // 中心からの距離が変わった分だけ、大きさを変える
      const delta = dist(world, op.c) - dist(op.start, op.c);
      this.store.update((st) => {
        const find = (id) => st.figure.elements.find((x) => x.id === id);
        const el = find(op.id);
        if (!el) return;
        if (op.type === 'angle') el.radius = Math.max(0.1, op.r0 + delta);
        else if (op.type === 'ellipse') {
          const size = (p) => Math.hypot((p.x - op.c.x) / op.rx, (p.y - op.c.y) / op.ry);
          const k = Math.max(size(world) / size(op.start), 0.05 / Math.min(op.rx, op.ry));
          el.rx = op.rx * k;
          el.ry = op.ry * k;
        } else {
          const r = Math.max(0.05, op.r0 + delta);
          if (el.def.kind === 'radius') el.def.r = r;
          for (const [id, p] of op.points) Object.assign(find(id).def, { x: op.c.x + ((p.x - op.c.x) * r) / op.r0, y: op.c.y + ((p.y - op.c.y) * r) / op.r0 });
        }
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'slide') {
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
      }
      this.store.update((st) => {
        const el = st.figure.elements.find((x) => x.id === op.id);
        const pr = project(this.geo.get(el.def.obj), world);
        if (pr) el.def.t = pr.t;
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'label') {
      const dx = screen.x - op.start.x;
      const dy = screen.y - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) < 3) return;
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
      }
      // 画面の移動量 → pt (0.5pt 刻み、Alt で刻まない)
      const k = this.view.ptPx;
      const snap = (v) => (e.altKey ? Math.round(v * 10) / 10 : Math.round(v * 2) / 2);
      this.store.update((st) => {
        const el = st.figure.elements.find((x) => x.id === op.id);
        if (!el) return;
        el.labelShift = { ...(el.labelShift || {}), [op.key]: { x: snap(op.orig.x + dx / k), y: snap(op.orig.y - dy / k) } };
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'move') {
      const dx = world.x - op.start.x;
      const dy = world.y - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) * this.view.ppu < 3) return;
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
      }
      this.store.update((st) => {
        for (const el of st.figure.elements) {
          const o = op.originals.get(el.id);
          if (!o) continue;
          const target = el.type === 'text' ? el : el.def;
          target.x = o.x + dx;
          target.y = o.y + dy;
        }
      }, { history: false, reason: 'drag' });
    } else if (op?.kind === 'box') {
      op.current = world;
      const x1 = Math.min(op.start.x, world.x);
      const x2 = Math.max(op.start.x, world.x);
      const y1 = Math.min(op.start.y, world.y);
      const y2 = Math.max(op.start.y, world.y);
      const ids = new Set(op.additive ? op.base : []);
      for (const el of this.doc.elements) {
        if (!el.visible) continue;
        const b = bounds(el, this.geo.get(el.id));
        if (b && b.minX >= x1 && b.maxX <= x2 && b.minY >= y1 && b.maxY <= y2) ids.add(el.id);
      }
      this.selection = ids;
      this.onSelect([...ids]);
    } else if (this.tool !== 'select') {
      this.hover(world, e);
    } else {
      const lab = this.labelAt(world, screen);
      const el = lab?.el || this.hit(world);
      this.hoverId = el?.id || null;
      this.snapMark = null;
      const draggable = lab || (el && !el.locked && (el.type !== 'point' || el.def.kind === 'free' || el.def.kind === 'on'));
      this.svg.style.cursor = this.hitHandle(screen) ? 'crosshair' : !lab && el && this.resizeOp(el, world) ? resizeCursor(this.resizeOp(el, world).c, world) : draggable || (!el && this.insideSelected(world)) ? 'move' : el ? 'pointer' : '';
    }
    this.render();
    this.status();
  }

  /** 作図ツールでポインタを動かしたとき: 吸着先の表示とプレビュー */
  hover(world, e) {
    this.hoverId = null;
    this.snapMark = null;
    const kinds = this.stepKinds(this.draft?.inputs.length || 0);
    const objKinds = kinds.filter((k) => k !== 'point' && k !== 'pos');
    const pt = kinds.includes('point') && this.pointAt(world);
    if (!pt && objKinds.length) {
      const obj = this.objectAt(world, objKinds);
      if (obj) {
        this.hoverId = obj.id;
        if (this.draft) this.draft.cursor = null;
        return;
      }
    }
    if (kinds.includes('point')) {
      const cand = this.pointCandidate(world, e);
      this.snapMark = cand.mark === 'free' ? null : { x: cand.x, y: cand.y, kind: cand.mark };
      if (this.draft) this.draft.cursor = cand;
    } else if (kinds.includes('pos') && this.draft) {
      this.draft.cursor = { ...world };
    }
  }

  pointerUp(e) {
    const op = this.op;
    this.op = null;
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    // 選択中の円の内側を、動かさずにクリックした: 空白のクリックと同じく選択を外す
    if (op?.inside && !op.moved) this.setSelection([]);
    if (op?.kind === 'box') {
      this.render();
      return;
    }
    if (op && op.kind !== 'pan') {
      this.snapMark = null;
      this.store.emit('drag-end');
      this.render();
      return;
    }
    const d = this.draft;
    if (d?.downAt && d.inputs.length === 1) {
      // ドラッグして離した → 2 点目もそこに決める. その場で離した → 2 回目のクリック待ち
      const screen = this.localPoint(e);
      const moved = dist(d.downAt, screen) > 4;
      d.downAt = null;
      if (moved) this.addInput(this.view.toWorld(screen), e, screen);
      this.render();
      this.status();
    }
  }

  doubleClick(e) {
    const d = this.draft;
    if (d && this.toolInfo.open) {
      if (d.inputs.length >= 2) this.commitDraft();
      return;
    }
    if (this.tool === 'select' && Date.now() - (this.lastCommit || 0) > 400) {
      const el = this.hit(this.view.toWorld(this.localPoint(e)));
      if (el) this.onRequestFocus(el.type === 'text' ? 'text' : 'label');
    }
  }

  wheel(e) {
    e.preventDefault();
    const screen = this.localPoint(e);
    if (e.ctrlKey || e.metaKey || !e.shiftKey) {
      this.zoomAt(Math.exp(-e.deltaY * 0.0015), screen.x, screen.y);
    } else {
      this.view.ox -= e.deltaX || e.deltaY;
      this.render();
    }
  }

  /* ---------------- 編集コマンド ---------------- */

  /** キーボード操作. 処理したら true */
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
      this.commitDraft();
      return true;
    }
    if (key === 'Backspace' && this.draft) {
      this.draft.inputs.pop();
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
    if (mod && key.toLowerCase() === 'c') {
      this.copy();
      return true;
    }
    if (mod && key.toLowerCase() === 'x') {
      this.copy();
      this.deleteSelection();
      return true;
    }
    if (mod && key.toLowerCase() === 'v') {
      this.paste();
      return true;
    }
    if (mod && key.toLowerCase() === 'd') {
      this.copy();
      this.paste();
      return true;
    }
    if (key.startsWith('Arrow') && this.selection.size) {
      const step = e.shiftKey ? 0.5 : 0.1;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[key];
      const ids = new Set(movableRoots(this.doc, this.selection).map((el) => el.id));
      this.store.update((st) => {
        for (const el of st.figure.elements) {
          if (!ids.has(el.id)) continue;
          const target = el.type === 'text' ? el : el.def;
          target.x += dx;
          target.y += dy;
        }
      }, { key: 'nudge' });
      return true;
    }
    // Shift を押すと key は { } になるので物理キーで判定する
    if (e.code === 'BracketRight' || e.code === 'BracketLeft') {
      const up = e.code === 'BracketRight';
      this.reorder(up ? (e.shiftKey ? 'front' : 'forward') : e.shiftKey ? 'back' : 'backward');
      return true;
    }
    if (!mod && !e.altKey && key.length === 1) {
      const tool = TOOLS.find((t) => t.key === key.toUpperCase());
      if (tool) {
        this.setTool(tool.id);
        return true;
      }
    }
    return false;
  }

  /** 選択中の要素と、それに依存する図形を消す */
  deleteSelection() {
    const unlocked = [...this.selection].filter((id) => !this.element(id)?.locked);
    if (!unlocked.length) return;
    const ids = withDependents(this.doc, unlocked);
    const extra = ids.size - unlocked.length;
    this.store.update((st) => {
      st.figure.elements = st.figure.elements.filter((el) => !ids.has(el.id));
    });
    this.setSelection([]);
    if (extra > 0) this.flash(`依存する ${extra} 個の図形も削除しました (Ctrl+Z で元に戻せます)`);
  }

  /** 選択中の要素を、元になる点ごとコピーする */
  copy() {
    if (!this.selection.size) return;
    const ids = withAncestors(this.doc, this.selection);
    this.clipboard = { elements: structuredClone(this.doc.elements.filter((el) => ids.has(el.id))), selected: [...this.selection] };
  }

  paste() {
    if (!this.clipboard.elements?.length) return;
    const map = new Map(this.clipboard.elements.map((el) => [el.id, createElement(el.type).id]));
    const taken = new Set();
    const copies = this.clipboard.elements.map((el) => {
      const c = structuredClone(el);
      const remap = (obj) => {
        for (const k of Object.keys(obj)) if (typeof obj[k] === 'string' && map.has(obj[k])) obj[k] = map.get(obj[k]);
      };
      remap(c);
      if (c.def) remap(c.def);
      if (c.points) c.points = c.points.map((id) => map.get(id) ?? id);
      c.locked = false;
      // 自由な点と文字を少しずらし、点には新しい名前を付ける
      if (c.type === 'text') {
        c.x += 0.5;
        c.y -= 0.5;
      } else if (c.type === 'point') {
        if (c.def.kind === 'free') {
          c.def.x += 0.5;
          c.def.y -= 0.5;
        }
        if (c.label) {
          c.label = nextPointLabel(this.doc, taken);
          taken.add(c.label);
        }
      }
      return c;
    });
    this.store.update((st) => st.figure.elements.push(...copies));
    this.setSelection(this.clipboard.selected.map((id) => map.get(id)));
  }

  /** 重なり順 (レイヤー) の変更 */
  reorder(how) {
    if (!this.selection.size) return;
    this.store.update((st) => {
      const els = st.figure.elements;
      const sel = els.filter((el) => this.selection.has(el.id));
      const rest = els.filter((el) => !this.selection.has(el.id));
      if (how === 'front') st.figure.elements = [...rest, ...sel];
      else if (how === 'back') st.figure.elements = [...sel, ...rest];
      else if (how === 'forward') {
        for (let i = els.length - 2; i >= 0; i--) {
          if (this.selection.has(els[i].id) && !this.selection.has(els[i + 1].id)) [els[i], els[i + 1]] = [els[i + 1], els[i]];
        }
      } else if (how === 'backward') {
        for (let i = 1; i < els.length; i++) {
          if (this.selection.has(els[i].id) && !this.selection.has(els[i - 1].id)) [els[i], els[i - 1]] = [els[i - 1], els[i]];
        }
      }
    });
  }
}
