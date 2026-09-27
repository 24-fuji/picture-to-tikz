// 図モードのキャンバス (SVG) エディタ: 描画ツール・選択・移動・スナップ・ズーム

import { s, dist, clamp } from '../util.js';
import { View, renderElement } from './render.js';
import { createElement, handles, moveHandle, translate, hitTest, snapTargets, bounds } from './model.js';

export const TOOLS = [
  { id: 'select', label: '選択・移動', key: 'V', hint: 'クリックで選択、ドラッグで移動。頂点の□をドラッグで変形。空白をドラッグで範囲選択' },
  { id: 'point', label: '点', key: 'D', hint: 'クリックで点を置く' },
  { id: 'segment', label: '線分', key: 'L', hint: 'ドラッグ (または 2 回クリック) で線分を引く' },
  { id: 'arrow', label: '矢印', key: 'A', hint: 'ドラッグ (または 2 回クリック) で矢印を引く' },
  { id: 'triangle', label: '三角形', key: 'T', hint: '3 つの頂点を順にクリック' },
  { id: 'polygon', label: '多角形', key: 'G', hint: '頂点を順にクリック。最初の点をクリック / ダブルクリック / Enter で確定' },
  { id: 'polyline', label: '折れ線', key: 'P', hint: '点を順にクリック。ダブルクリック / Enter で確定' },
  { id: 'curve', label: '曲線', key: 'S', hint: '通過点を順にクリック。ダブルクリック / Enter で確定 (なめらかな曲線になります)' },
  { id: 'rect', label: '長方形', key: 'R', hint: 'ドラッグで長方形' },
  { id: 'circle', label: '円', key: 'C', hint: '中心からドラッグして半径を決める' },
  { id: 'ellipse', label: '楕円', key: 'E', hint: '中心からドラッグして大きさを決める' },
  { id: 'angle', label: '角度マーク', key: 'N', hint: '∠AOB の順に A → 頂点 O → B をクリック (頂点に吸着します)' },
  { id: 'text', label: '文字・数式', key: 'X', hint: 'クリックした位置に文字や数式を置く' },
];

const HANDLE_PX = 5;
const HIT_PX = 6;
const SNAP_PX = 10;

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
    this.draft = null; // 作成中の図形
    this.op = null; // 進行中のドラッグ操作
    this.hoverId = null;
    this.snapMark = null;
    this.cursor = null;
    this.labelBoxes = new Map(); // id → ワールド座標のラベル矩形の配列
    this.clipboard = [];
    this.spaceDown = false;

    this.svg = s('svg', { class: 'canvas', tabindex: 0 });
    this.gGrid = s('g', { class: 'grid' });
    this.gContent = s('g', { class: 'content' });
    this.gOverlay = s('g', { class: 'overlay' });
    this.svg.append(this.gGrid, this.gContent, this.gOverlay);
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
      this.cursor = null;
      this.hoverId = null;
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
    const els = this.doc.elements.filter((el) => el.visible);
    if (!els.length) {
      this.view.ppu = 50;
      this.resize(true);
      return;
    }
    const b = els.map(bounds).reduce((a, c) => ({
      minX: Math.min(a.minX, c.minX),
      minY: Math.min(a.minY, c.minY),
      maxX: Math.max(a.maxX, c.maxX),
      maxY: Math.max(a.maxY, c.maxY),
    }));
    const pad = 60;
    const w = Math.max(b.maxX - b.minX, 1);
    const h = Math.max(b.maxY - b.minY, 1);
    this.view.ppu = clamp(Math.min((this.width - 2 * pad) / w, (this.height - 2 * pad) / h), 8, 200);
    this.view.ox = this.width / 2 - ((b.minX + b.maxX) / 2) * this.view.ppu;
    this.view.oy = this.height / 2 + ((b.minY + b.maxY) / 2) * this.view.ppu;
    this.render();
    this.status();
  }

  renderGrid() {
    const g = this.gGrid;
    g.replaceChildren();
    const { ppu } = this.view;
    const tl = this.view.toWorld({ x: 0, y: 0 });
    const br = this.view.toWorld({ x: this.width, y: this.height });
    g.append(s('rect', { x: 0, y: 0, width: this.width, height: this.height, class: 'paper' }));
    if (this.settings.showGrid) {
      let step = Number(this.settings.gridSize) || 0.5;
      while (step * ppu < 8) step *= 2;
      const minor = [];
      const major = [];
      for (let x = Math.ceil(tl.x / step) * step; x <= br.x; x += step) {
        const sx = this.view.toScreen({ x, y: 0 }).x;
        (Math.abs(x - Math.round(x)) < 1e-6 ? major : minor).push(`M${sx},0 V${this.height}`);
      }
      for (let y = Math.ceil(br.y / step) * step; y <= tl.y; y += step) {
        const sy = this.view.toScreen({ x: 0, y }).y;
        (Math.abs(y - Math.round(y)) < 1e-6 ? major : minor).push(`M0,${sy} H${this.width}`);
      }
      g.append(s('path', { d: minor.join(' '), class: 'grid-minor' }));
      g.append(s('path', { d: major.join(' '), class: 'grid-major' }));
    }
    if (this.settings.showAxes) {
      const o = this.view.toScreen({ x: 0, y: 0 });
      g.append(s('path', { d: `M0,${o.y} H${this.width} M${o.x},0 V${this.height}`, class: 'grid-axis' }));
      // 目盛りの数字 (1cm ごと、混み合う場合は間引く)
      let step = 1;
      while (step * ppu < 36) step *= 2;
      const ty = clamp(o.y + 12, 12, this.height - 4);
      const tx = clamp(o.x - 4, 14, this.width - 4);
      for (let x = Math.ceil(tl.x / step) * step; x <= br.x; x += step) {
        if (Math.abs(x) < 1e-9) continue;
        g.append(s('text', { x: this.view.toScreen({ x, y: 0 }).x, y: ty, class: 'tick', 'text-anchor': 'middle' }, String(+x.toFixed(2))));
      }
      for (let y = Math.ceil(br.y / step) * step; y <= tl.y; y += step) {
        if (Math.abs(y) < 1e-9) continue;
        g.append(s('text', { x: tx, y: this.view.toScreen({ x: 0, y }).y + 4, class: 'tick', 'text-anchor': 'end' }, String(+y.toFixed(2))));
      }
      g.append(s('text', { x: o.x - 4, y: o.y + 12, class: 'tick', 'text-anchor': 'end' }, '0'));
    }
  }

  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.renderNow();
    });
  }

  renderNow() {
    this.renderGrid();
    this.gContent.replaceChildren();
    this.labelBoxes.clear();
    for (const el of this.doc.elements) {
      const { node, boxes } = renderElement(el, this.view);
      this.gContent.append(node);
      this.labelBoxes.set(
        el.id,
        boxes.map((b) => {
          const p1 = this.view.toWorld({ x: b.x, y: b.y + b.h });
          const p2 = this.view.toWorld({ x: b.x + b.w, y: b.y });
          return { minX: p1.x, minY: p1.y, maxX: p2.x, maxY: p2.y };
        }),
      );
    }
    this.renderOverlay();
  }

  renderOverlay() {
    const g = this.gOverlay;
    g.replaceChildren();
    const box = (b, cls) => {
      const a = this.view.toScreen({ x: b.minX, y: b.maxY });
      const c = this.view.toScreen({ x: b.maxX, y: b.minY });
      g.append(s('rect', { x: a.x - 4, y: a.y - 4, width: c.x - a.x + 8, height: c.y - a.y + 8, class: cls }));
    };
    const elementBox = (el) => {
      const list = [bounds(el), ...(this.labelBoxes.get(el.id) || [])];
      return list.reduce((a, c) => ({
        minX: Math.min(a.minX, c.minX),
        minY: Math.min(a.minY, c.minY),
        maxX: Math.max(a.maxX, c.maxX),
        maxY: Math.max(a.maxY, c.maxY),
      }));
    };

    if (this.hoverId && !this.selection.has(this.hoverId) && this.tool === 'select' && !this.op) {
      const el = this.element(this.hoverId);
      if (el) box(elementBox(el), 'hover-box');
    }
    const selected = this.selectedElements().filter((el) => el.visible);
    for (const el of selected) box(elementBox(el), 'sel-box');
    if (selected.length === 1 && !selected[0].locked && this.tool === 'select') {
      for (const hd of handles(selected[0])) {
        const p = this.view.toScreen(hd);
        g.append(s('rect', { x: p.x - HANDLE_PX, y: p.y - HANDLE_PX, width: HANDLE_PX * 2, height: HANDLE_PX * 2, class: 'handle' }));
      }
    }
    if (this.draft) {
      const { node } = renderElement(this.draftElement(), this.view);
      node.classList.add('draft');
      g.append(node);
      for (const p of this.draft.points || []) {
        const sp = this.view.toScreen(p);
        g.append(s('circle', { cx: sp.x, cy: sp.y, r: 3.5, class: 'draft-point' }));
      }
    }
    if (this.op?.kind === 'box') {
      const a = this.view.toScreen(this.op.start);
      const c = this.view.toScreen(this.op.current);
      g.append(
        s('rect', {
          x: Math.min(a.x, c.x),
          y: Math.min(a.y, c.y),
          width: Math.abs(a.x - c.x),
          height: Math.abs(a.y - c.y),
          class: 'rubber',
        }),
      );
    }
    if (this.snapMark) {
      const p = this.view.toScreen(this.snapMark);
      g.append(s('circle', { cx: p.x, cy: p.y, r: 6, class: `snap snap-${this.snapMark.kind}` }));
    }
  }

  status() {
    const c = this.cursor;
    const tool = TOOLS.find((t) => t.id === this.tool);
    this.onStatus({
      coords: c ? `(${c.x.toFixed(2)}, ${c.y.toFixed(2)})` : '',
      zoom: `${Math.round((this.view.ppu / 50) * 100)}%`,
      hint: this.draftHint() || tool.hint,
    });
  }

  draftHint() {
    if (!this.draft) return '';
    const n = this.draft.points.length;
    switch (this.draft.tool) {
      case 'triangle':
        return `三角形: ${n + 1} 点目をクリック (Esc で中止)`;
      case 'angle':
        return ['角度: 1 点目 (辺上の点 A) をクリック', '角度: 頂点 O をクリック', '角度: もう一方の辺上の点 B をクリック'][n];
      case 'polygon':
      case 'polyline':
      case 'curve':
        return `${n} 点配置済み — ダブルクリック / Enter で確定、Backspace で 1 点戻す、Esc で中止`;
      default:
        return 'もう一度クリックで確定 (Esc で中止)';
    }
  }

  /* ---------------- 選択 ---------------- */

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

  /* ---------------- 座標とスナップ ---------------- */

  localPoint(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** スナップ: 既存の頂点 → グリッドの順に吸着する. Alt を押している間は無効 */
  snap(world, e, exclude = new Set()) {
    this.snapMark = null;
    if (e?.altKey) return { ...world };
    const tol = SNAP_PX / this.view.ppu;
    let best = null;
    let bestD = tol;
    const consider = (p) => {
      const d = dist(p, world);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    };
    for (const el of this.doc.elements) {
      if (!el.visible || exclude.has(el.id)) continue;
      snapTargets(el).forEach(consider);
    }
    if (this.draft) this.draft.points.forEach(consider);
    if (best) {
      this.snapMark = { x: best.x, y: best.y, kind: 'vertex' };
      return { x: best.x, y: best.y };
    }
    if (this.settings.snap) {
      const g = Number(this.settings.gridSize) || 0.5;
      const p = { x: Math.round(world.x / g) * g, y: Math.round(world.y / g) * g };
      this.snapMark = { ...p, kind: 'grid' };
      return p;
    }
    return { ...world };
  }

  /** 画面上のその位置にある一番上の要素 */
  hit(world) {
    const tol = HIT_PX / this.view.ppu;
    const els = this.doc.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      if (!el.visible) continue;
      const boxes = this.labelBoxes.get(el.id) || [];
      const inLabel = boxes.some((b) => world.x >= b.minX && world.x <= b.maxX && world.y >= b.minY && world.y <= b.maxY);
      if (inLabel || hitTest(el, world, tol, el.type === 'text' ? boxes[0] : null)) return el;
    }
    return null;
  }

  hitHandle(screen) {
    const sel = this.selectedElements();
    if (sel.length !== 1 || sel[0].locked || !sel[0].visible) return null;
    for (const hd of handles(sel[0]).reverse()) {
      const p = this.view.toScreen(hd);
      if (Math.abs(p.x - screen.x) <= HANDLE_PX + 2 && Math.abs(p.y - screen.y) <= HANDLE_PX + 2) {
        return { id: sel[0].id, key: hd.key };
      }
    }
    return null;
  }

  /* ---------------- 作成中の図形 ---------------- */

  draftElement() {
    const d = this.draft;
    const cur = d.cursor || d.points[d.points.length - 1] || { x: 0, y: 0 };
    const pts = [...d.points, cur];
    switch (d.tool) {
      case 'segment':
      case 'arrow':
        return createElement('segment', { p1: pts[0], p2: cur, style: d.tool === 'arrow' ? { arrow: '->' } : {} });
      case 'rect':
        return createElement('rect', { p1: pts[0], p2: cur });
      case 'circle':
        return createElement('circle', { c: pts[0], r: Math.max(0.01, dist(pts[0], cur)) });
      case 'ellipse':
        return createElement('ellipse', {
          c: pts[0],
          rx: Math.max(0.01, Math.abs(cur.x - pts[0].x)),
          ry: Math.max(0.01, Math.abs(cur.y - pts[0].y)),
        });
      case 'triangle':
      case 'polygon':
        return createElement('polygon', { points: pts, closed: pts.length >= 3 });
      case 'polyline':
        return createElement('polygon', { points: pts, closed: false });
      case 'curve':
        return createElement('polygon', { points: pts, closed: false, smooth: true });
      case 'angle':
        if (pts.length < 3) return createElement('polygon', { points: pts, closed: false, style: { dash: 'dashed', stroke: 'gray' } });
        return createElement('angle', { a: pts[0], o: pts[1], b: pts[2] });
      default:
        return createElement('point', { ...cur });
    }
  }

  cancelDraft() {
    this.draft = null;
    this.op = null;
    this.render();
    this.status();
  }

  /** 作成中の図形を確定して文書に追加する */
  commitDraft() {
    const d = this.draft;
    if (!d) return;
    let el = null;
    const pts = d.points;
    switch (d.tool) {
      case 'segment':
      case 'arrow':
      case 'rect':
      case 'circle':
      case 'ellipse':
        if (pts.length >= 1 && d.cursor && dist(pts[0], d.cursor) > 1e-6) el = this.draftElement();
        break;
      case 'triangle':
      case 'polygon':
        if (pts.length >= 3) el = createElement('polygon', { points: pts, closed: true });
        else if (pts.length === 2) el = createElement('segment', { p1: pts[0], p2: pts[1] });
        break;
      case 'polyline':
      case 'curve':
        if (pts.length >= 2) el = createElement('polygon', { points: pts, closed: false, smooth: d.tool === 'curve' });
        break;
      case 'angle':
        if (pts.length === 3) el = createElement('angle', { a: pts[0], o: pts[1], b: pts[2] });
        break;
      default:
    }
    this.draft = null;
    this.op = null;
    this.lastCommit = Date.now();
    if (el) this.addElement(el);
    this.setTool('select');
  }

  addElement(el) {
    this.store.update((st) => st.figure.elements.push(el));
    this.setSelection([el.id]);
  }

  /* ---------------- ポインタ操作 ---------------- */

  pointerDown(e) {
    this.svg.focus({ preventScroll: true });
    const screen = this.localPoint(e);
    const world = this.view.toWorld(screen);

    if (e.button === 1 || e.button === 2 || this.spaceDown) {
      this.op = { kind: 'pan', last: screen };
      this.svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    this.svg.setPointerCapture(e.pointerId);

    if (this.tool === 'select') return this.selectDown(e, screen, world);

    const p = this.snap(world, e);
    const d = this.draft;
    switch (this.tool) {
      case 'point':
        this.addElement(createElement('point', { x: p.x, y: p.y }));
        this.setTool('select');
        return;
      case 'text': {
        const el = createElement('text', { x: p.x, y: p.y });
        this.addElement(el);
        this.setTool('select');
        this.onRequestFocus('text');
        return;
      }
      case 'segment':
      case 'arrow':
      case 'rect':
      case 'circle':
      case 'ellipse':
        if (d) {
          d.cursor = p;
          this.commitDraft();
        } else {
          this.draft = { tool: this.tool, points: [p], cursor: p, downAt: screen };
        }
        break;
      case 'triangle':
      case 'polygon':
      case 'polyline':
      case 'curve':
      case 'angle': {
        if (!d) {
          this.draft = { tool: this.tool, points: [p], cursor: p };
          break;
        }
        const first = d.points[0];
        const last = d.points[d.points.length - 1];
        if (this.tool === 'polygon' && d.points.length >= 3 && dist(first, p) < 1e-9) {
          this.commitDraft();
          return;
        }
        if (last && dist(last, p) < 1e-9) {
          // 同じ点をもう一度クリック → 折れ線などは確定
          if (this.tool === 'polyline' || this.tool === 'curve' || this.tool === 'polygon') this.commitDraft();
          return;
        }
        d.points.push(p);
        d.cursor = p;
        const limit = { triangle: 3, angle: 3 }[this.tool];
        if (limit && d.points.length >= limit) this.commitDraft();
        break;
      }
      default:
    }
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
    const el = this.hit(world);
    if (el) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        const next = new Set(this.selection);
        if (next.has(el.id)) next.delete(el.id);
        else next.add(el.id);
        this.setSelection(next);
      } else if (!this.selection.has(el.id)) {
        this.setSelection([el.id]);
      }
      const movable = this.selectedElements().filter((x) => !x.locked);
      if (!movable.length) return;
      this.op = {
        kind: 'move',
        start: world,
        moved: false,
        originals: new Map(movable.map((x) => [x.id, structuredClone(x)])),
        anchor: handles(el)[0] || world,
      };
      return;
    }
    if (!(e.shiftKey || e.ctrlKey || e.metaKey)) this.setSelection([]);
    this.op = { kind: 'box', start: world, current: world, additive: e.shiftKey || e.ctrlKey || e.metaKey, base: new Set(this.selection) };
  }

  pointerMove(e) {
    const screen = this.localPoint(e);
    const world = this.view.toWorld(screen);
    this.cursor = world;
    const op = this.op;

    if (op?.kind === 'pan') {
      this.view.ox += screen.x - op.last.x;
      this.view.oy += screen.y - op.last.y;
      op.last = screen;
      this.render();
      return;
    }

    if (op?.kind === 'handle') {
      const p = this.snap(world, e, new Set([op.id]));
      this.store.update((st) => {
        const el = st.figure.elements.find((x) => x.id === op.id);
        if (el) moveHandle(el, op.key, p);
      }, { history: false, reason: 'drag' });
      this.cursor = p;
    } else if (op?.kind === 'move') {
      let dx = world.x - op.start.x;
      let dy = world.y - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) * this.view.ppu < 3) return;
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
      }
      // 掴んだ図形の最初の制御点がスナップするように移動量を補正
      const target = this.snap({ x: op.anchor.x + dx, y: op.anchor.y + dy }, e, new Set(op.originals.keys()));
      dx = target.x - op.anchor.x;
      dy = target.y - op.anchor.y;
      this.store.update((st) => {
        st.figure.elements.forEach((el, i) => {
          const orig = op.originals.get(el.id);
          if (!orig) return;
          const moved = structuredClone(orig);
          translate(moved, dx, dy);
          st.figure.elements[i] = moved;
        });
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
        const b = bounds(el);
        if (b.minX >= x1 && b.maxX <= x2 && b.minY >= y1 && b.maxY <= y2) ids.add(el.id);
      }
      this.selection = ids;
      this.onSelect([...ids]);
    } else if (this.draft) {
      this.draft.cursor = this.snap(world, e);
    } else if (this.tool !== 'select') {
      this.snap(world, e);
    } else {
      const el = this.hit(world);
      this.hoverId = el?.id || null;
      this.snapMark = null;
      this.svg.style.cursor = this.hitHandle(screen) ? 'crosshair' : el && !el.locked ? 'move' : '';
    }
    this.render();
    this.status();
  }

  pointerUp(e) {
    const op = this.op;
    this.op = null;
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    if (op?.kind === 'box') {
      this.render();
      return;
    }
    if (op?.kind === 'handle' || op?.kind === 'move') {
      this.snapMark = null;
      this.store.emit('drag-end');
      this.render();
      return;
    }
    const d = this.draft;
    if (d && ['segment', 'arrow', 'rect', 'circle', 'ellipse'].includes(d.tool) && d.downAt) {
      // ドラッグして離した → 確定. その場で離した → 2 回目のクリック待ち
      const moved = dist(d.downAt, this.localPoint(e)) > 4;
      d.downAt = null;
      if (moved) this.commitDraft();
    }
  }

  doubleClick(e) {
    const d = this.draft;
    if (d && ['polygon', 'polyline', 'curve'].includes(d.tool)) {
      // ダブルクリックの 2 回目のクリックで入った重複点を除く
      const n = d.points.length;
      if (n >= 2 && dist(d.points[n - 1], d.points[n - 2]) * this.view.ppu < 4) d.points.pop();
      this.commitDraft();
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
      this.draft.points.pop();
      if (!this.draft.points.length) this.cancelDraft();
      this.render();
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
      const step = e.shiftKey ? 1 : Number(this.settings.gridSize) || 0.5;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[key];
      this.store.update((st) => {
        for (const el of st.figure.elements) if (this.selection.has(el.id) && !el.locked) translate(el, dx, dy);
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

  deleteSelection() {
    const ids = new Set([...this.selection].filter((id) => !this.element(id)?.locked));
    if (!ids.size) return;
    this.store.update((st) => {
      st.figure.elements = st.figure.elements.filter((el) => !ids.has(el.id));
    });
    this.setSelection([]);
  }

  copy() {
    this.clipboard = structuredClone(this.selectedElements());
  }

  paste() {
    if (!this.clipboard.length) return;
    const g = Number(this.settings.gridSize) || 0.5;
    const copies = this.clipboard.map((el) => {
      const c = structuredClone(el);
      c.id = createElement(el.type).id;
      c.locked = false;
      translate(c, g, -g);
      return c;
    });
    this.clipboard = structuredClone(copies);
    this.store.update((st) => st.figure.elements.push(...copies));
    this.setSelection(copies.map((c) => c.id));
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
