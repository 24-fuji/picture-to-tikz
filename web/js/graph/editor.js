// グラフモードのキャンバス: pgfplots の見た目を SVG で再現し、点のドラッグ・追加ができる

import { s, clamp } from '../util.js';
import { cssColor, lineWidthPt, DASHES, labelToTeX } from '../tex.js';
import { renderLabel, PT_PER_UNIT } from '../figure/render.js';
import { sampleSeries, ticks, tickStep } from './model.js';
import { legendText } from './pgfplots.js';

const MARGIN = { left: 56, right: 40, top: 40, bottom: 48 };

export class GraphEditor {
  constructor(container, store, { onSelect, onStatus } = {}) {
    this.container = container;
    this.store = store;
    this.onSelect = onSelect || (() => {});
    this.onStatus = onStatus || (() => {});
    this.selectedId = null;
    this.op = null;
    this.hover = null;

    this.svg = s('svg', { class: 'canvas graph-canvas', tabindex: 0 });
    container.append(this.svg);
    new ResizeObserver(() => this.render()).observe(container);

    this.svg.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.svg.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.svg.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.svg.addEventListener('dblclick', (e) => this.doubleClick(e));
    this.svg.addEventListener('pointerleave', () => {
      this.hover = null;
      this.status();
    });
  }

  get doc() {
    return this.store.state.graph;
  }

  select(id) {
    this.selectedId = id;
    this.onSelect(id);
    this.render();
  }

  /* ---------------- 座標変換 ---------------- */

  layout() {
    const rect = this.container.getBoundingClientRect();
    const W = Math.max(200, rect.width);
    const H = Math.max(200, rect.height);
    const ax = this.doc.axis;
    const availW = W - MARGIN.left - MARGIN.right - (ax.legend === 'outer north east' ? 120 : 0);
    const availH = H - MARGIN.top - MARGIN.bottom;
    const xr = ax.xmax - ax.xmin || 1;
    const yr = ax.ymax - ax.ymin || 1;
    // 描画領域の縦横比: pgfplots の width/height (または axis equal image)
    const aspect = ax.equal ? yr / xr : (ax.height - 1.2) / (ax.width - 1.4 || 1);
    let pw = availW;
    let ph = pw * aspect;
    if (ph > availH) {
      ph = availH;
      pw = ph / aspect;
    }
    const left = MARGIN.left + (availW - pw) / 2;
    const top = MARGIN.top + (availH - ph) / 2;
    // 文字の大きさ: 実寸 (width cm) に対する画面の拡大率に合わせる
    const pxPerCm = pw / Math.max(1, ax.width - 1.4);
    return { W, H, left, top, pw, ph, xr, yr, ptPx: clamp(pxPerCm / PT_PER_UNIT, 1.2, 2.4) };
  }

  sx(x) {
    const L = this.L;
    return L.left + ((x - this.doc.axis.xmin) / L.xr) * L.pw;
  }

  sy(y) {
    const L = this.L;
    return L.top + ((this.doc.axis.ymax - y) / L.yr) * L.ph;
  }

  toData(p) {
    const L = this.L;
    const ax = this.doc.axis;
    return { x: ax.xmin + ((p.x - L.left) / L.pw) * L.xr, y: ax.ymax - ((p.y - L.top) / L.ph) * L.yr };
  }

  snapData(p, e) {
    if (e?.altKey) return p;
    const ax = this.doc.axis;
    // 目盛り 1 → 0.5 刻み, 2 → 0.5 刻み, 5 → 1 刻み で吸着
    const sub = (t) => t / ({ 1: 2, 2: 4, 5: 5 }[Math.round(t / 10 ** Math.floor(Math.log10(t)))] || 2);
    const gx = sub(tickStep(ax, 'x'));
    const gy = sub(tickStep(ax, 'y'));
    return { x: +(Math.round(p.x / gx) * gx).toFixed(6), y: +(Math.round(p.y / gy) * gy).toFixed(6) };
  }

  /* ---------------- 描画 ---------------- */

  render() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.renderNow();
    });
  }

  strokeAttrs(series, ptPx) {
    const lw = lineWidthPt(series.width);
    const dash = DASHES.find((d) => d.value === series.dash);
    return {
      stroke: cssColor(series.color),
      'stroke-width': Math.max(1, lw * ptPx),
      'stroke-dasharray': dash?.pattern ? dash.pattern(lw).map((v) => Math.max(1, v * ptPx)).join(' ') : null,
      fill: 'none',
      'stroke-linejoin': 'round',
    };
  }

  renderNow() {
    const L = (this.L = this.layout());
    const ax = this.doc.axis;
    const svg = this.svg;
    svg.setAttribute('width', L.W);
    svg.setAttribute('height', L.H);
    svg.replaceChildren();
    const fontPx = 10 * L.ptPx;
    const tickFont = 9 * L.ptPx;

    svg.append(s('rect', { x: 0, y: 0, width: L.W, height: L.H, class: 'paper' }));
    const clipId = 'graph-clip';
    svg.append(s('defs', null, s('clipPath', { id: clipId }, s('rect', { x: L.left, y: L.top, width: L.pw, height: L.ph }))));

    const xs = tickStep(ax, 'x');
    const ys = tickStep(ax, 'y');
    const xt = ticks(ax.xmin, ax.xmax, xs);
    const yt = ticks(ax.ymin, ax.ymax, ys);

    // グリッド
    const grid = s('g', { class: 'plot-grid' });
    if (ax.grid === 'both') {
      const minor = [];
      ticks(ax.xmin, ax.xmax, xs / 2).forEach((x) => minor.push(`M${this.sx(x)},${L.top} V${L.top + L.ph}`));
      ticks(ax.ymin, ax.ymax, ys / 2).forEach((y) => minor.push(`M${L.left},${this.sy(y)} H${L.left + L.pw}`));
      grid.append(s('path', { d: minor.join(' '), class: 'plot-grid-minor' }));
    }
    if (ax.grid === 'major' || ax.grid === 'both') {
      const major = [];
      xt.forEach((x) => major.push(`M${this.sx(x)},${L.top} V${L.top + L.ph}`));
      yt.forEach((y) => major.push(`M${L.left},${this.sy(y)} H${L.left + L.pw}`));
      grid.append(s('path', { d: major.join(' '), class: 'plot-grid-major' }));
    }
    svg.append(grid);

    // 系列 (描画領域で切り抜く)
    const plots = s('g', { 'clip-path': `url(#${clipId})` });
    const overlays = s('g');
    this.hitTargets = [];
    for (const series of this.doc.series) {
      if (!series.visible) continue;
      this.renderSeries(series, plots, overlays, L, fontPx);
    }

    // 軸
    const axes = s('g', { class: 'plot-axes' });
    const x0 = clamp(this.sx(0), L.left, L.left + L.pw);
    const y0 = clamp(this.sy(0), L.top, L.top + L.ph);
    let xAxisY = L.top + L.ph;
    let yAxisX = L.left;
    const arrow = (x, y, dir) => {
      const k = 6;
      const d = dir === 'right' ? `M${x - k},${y - k * 0.6} L${x},${y} L${x - k},${y + k * 0.6}` : `M${x - k * 0.6},${y + k} L${x},${y} L${x + k * 0.6},${y + k}`;
      return s('path', { d, class: 'axis-arrow' });
    };
    if (ax.lines === 'middle') {
      xAxisY = y0;
      yAxisX = x0;
      axes.append(s('path', { d: `M${L.left},${y0} H${L.left + L.pw + 8} M${x0},${L.top + L.ph} V${L.top - 8}`, class: 'axis-line' }));
      axes.append(arrow(L.left + L.pw + 8, y0, 'right'), arrow(x0, L.top - 8, 'up'));
    } else if (ax.lines === 'left') {
      axes.append(s('path', { d: `M${L.left},${L.top + L.ph} H${L.left + L.pw + 8} M${L.left},${L.top + L.ph} V${L.top - 8}`, class: 'axis-line' }));
      axes.append(arrow(L.left + L.pw + 8, L.top + L.ph, 'right'), arrow(L.left, L.top - 8, 'up'));
    } else {
      axes.append(s('rect', { x: L.left, y: L.top, width: L.pw, height: L.ph, class: 'axis-line', fill: 'none' }));
    }
    // 目盛りと数字
    const tickPath = [];
    xt.forEach((x) => {
      if (ax.lines === 'middle' && Math.abs(x) < 1e-12) return;
      const px = this.sx(x);
      tickPath.push(`M${px},${xAxisY - 3} V${xAxisY + 3}`);
      axes.append(s('text', { x: px, y: xAxisY + 5 + tickFont, 'font-size': tickFont, class: 'tick-label', 'text-anchor': 'middle' }, fmtTick(x)));
    });
    yt.forEach((y) => {
      if (ax.lines === 'middle' && Math.abs(y) < 1e-12) return;
      const py = this.sy(y);
      tickPath.push(`M${yAxisX - 3},${py} H${yAxisX + 3}`);
      axes.append(s('text', { x: yAxisX - 6, y: py + tickFont * 0.35, 'font-size': tickFont, class: 'tick-label', 'text-anchor': 'end' }, fmtTick(y)));
    });
    axes.append(s('path', { d: tickPath.join(' '), class: 'axis-line' }));

    // 軸ラベル・タイトル
    const xl = labelToTeX(ax.xlabel, 'auto');
    const yl = labelToTeX(ax.ylabel, 'auto');
    if (ax.lines === 'middle') {
      if (xl) axes.append(renderLabel(xl, { x: L.left + L.pw + 10, y: y0 }, 'right', fontPx, '#000').node);
      if (yl) axes.append(renderLabel(yl, { x: x0, y: L.top - 10 }, 'above', fontPx, '#000').node);
      if (ax.origin && ax.xmin < 0 && ax.xmax > 0 && ax.ymin < 0 && ax.ymax > 0) {
        axes.append(renderLabel('$O$', { x: this.sx(0), y: this.sy(0) }, 'below left', fontPx, '#000').node);
      }
    } else {
      if (xl) axes.append(renderLabel(xl, { x: L.left + L.pw / 2, y: L.top + L.ph + tickFont + 10 }, 'below', fontPx, '#000').node);
      if (yl) axes.append(renderLabel(yl, { x: L.left - 38, y: L.top + L.ph / 2 }, 'center', fontPx, '#000', { rotate: 90 }).node);
    }
    const title = labelToTeX(ax.title, 'auto');
    if (title) axes.append(renderLabel(title, { x: L.left + L.pw / 2, y: L.top - (ax.lines === 'middle' && yl ? 28 : 8) }, 'above', fontPx, '#000').node);

    svg.append(plots, axes, overlays);
    this.renderLegend(L, fontPx);
  }

  renderSeries(series, plots, overlays, L, fontPx) {
    const selected = series.id === this.selectedId;
    const ax = this.doc.axis;
    const group = s('g', { class: `series${selected ? ' selected' : ''}`, 'data-id': series.id });
    const path = (runs) => runs.map((run) => `M${run.map((p) => `${this.sx(p.x)},${this.sy(p.y)}`).join(' L')}`).join(' ');
    switch (series.type) {
      case 'function':
      case 'parametric': {
        const { runs } = sampleSeries(series, ax);
        const d = path(runs);
        if (selected) group.append(s('path', { d, class: 'sel-halo' }));
        group.append(s('path', { d, ...this.strokeAttrs(series, L.ptPx) }));
        this.hitTargets.push({ id: series.id, kind: 'curve', runs });
        break;
      }
      case 'area': {
        const { runs } = sampleSeries(series, ax);
        const pts = runs.flat();
        if (pts.length > 1) {
          const zero = this.sy(0);
          const d = `M${this.sx(pts[0].x)},${zero} L${pts.map((p) => `${this.sx(p.x)},${this.sy(p.y)}`).join(' L')} L${this.sx(pts[pts.length - 1].x)},${zero} Z`;
          group.append(s('path', { d, fill: cssColor(series.color), 'fill-opacity': series.opacity, stroke: selected ? 'var(--accent)' : 'none', 'stroke-dasharray': '4 3' }));
          this.hitTargets.push({ id: series.id, kind: 'curve', runs });
        }
        break;
      }
      case 'data': {
        const pts = series.points;
        if (series.mode !== 'markers' && pts.length > 1) {
          const d = series.smooth ? smooth(pts.map((p) => ({ x: this.sx(p.x), y: this.sy(p.y) }))) : path([pts]);
          if (selected) group.append(s('path', { d, class: 'sel-halo' }));
          group.append(s('path', { d, ...this.strokeAttrs(series, L.ptPx) }));
        }
        const markLayer = s('g');
        pts.forEach((p, i) => {
          const c = { x: this.sx(p.x), y: this.sy(p.y) };
          if (series.mode !== 'lines') markLayer.append(marker(series.mark, c, cssColor(series.color), 2 * L.ptPx));
          if (selected) markLayer.append(s('circle', { cx: c.x, cy: c.y, r: 7, class: 'drag-ring' }));
          this.hitTargets.push({ id: series.id, kind: 'data', index: i, x: p.x, y: p.y });
        });
        // マーカーは切り抜かない (端の点が半分欠けないように)
        overlays.append(markLayer);
        this.hitTargets.push({ id: series.id, kind: 'curve', runs: [pts] });
        break;
      }
      case 'point': {
        const c = { x: this.sx(series.x), y: this.sy(series.y) };
        if (series.drop) {
          const [bx, by] = this.axisBase();
          group.append(s('path', { d: `M${this.sx(series.x)},${this.sy(by)} L${c.x},${c.y} L${this.sx(bx)},${c.y}`, stroke: cssColor('gray'), 'stroke-dasharray': '5 5', fill: 'none', 'stroke-width': 1 }));
        }
        const color = cssColor(series.color);
        const r = 2 * L.ptPx;
        overlays.append(s('circle', { cx: c.x, cy: c.y, r, fill: series.hollow ? '#fff' : color, stroke: color, 'stroke-width': series.hollow ? 1 : 0 }));
        const label = labelToTeX(series.label, 'auto');
        if (label) overlays.append(renderLabel(label, c, series.labelPos, fontPx, color).node);
        if (selected) overlays.append(s('circle', { cx: c.x, cy: c.y, r: 8, class: 'drag-ring' }));
        this.hitTargets.push({ id: series.id, kind: 'point', x: series.x, y: series.y });
        break;
      }
      case 'line': {
        const v = series.value;
        const d = series.orient === 'v' ? `M${this.sx(v)},${L.top} V${L.top + L.ph}` : `M${L.left},${this.sy(v)} H${L.left + L.pw}`;
        if (selected) group.append(s('path', { d, class: 'sel-halo' }));
        group.append(s('path', { d, ...this.strokeAttrs(series, L.ptPx) }));
        const label = labelToTeX(series.label, 'auto');
        if (label) {
          const at = series.orient === 'v' ? { x: this.sx(v), y: L.top } : { x: L.left + L.pw, y: this.sy(v) };
          overlays.append(renderLabel(label, at, series.orient === 'v' ? 'below right' : 'above left', fontPx, cssColor(series.color)).node);
        }
        this.hitTargets.push({ id: series.id, kind: 'line', orient: series.orient, value: v });
        break;
      }
      default:
    }
    plots.append(group);
  }

  axisBase() {
    const ax = this.doc.axis;
    if (ax.lines === 'middle') return [clamp(0, ax.xmin, ax.xmax), clamp(0, ax.ymin, ax.ymax)];
    return [ax.xmin, ax.ymin];
  }

  renderLegend(L, fontPx) {
    const ax = this.doc.axis;
    const items = this.doc.series.filter((x) => x.visible && legendText(x));
    if (!items.length || ax.legend === 'none') return;
    const rows = items.map((x) => ({ series: x, label: renderLabel(legendText(x), { x: 0, y: 0 }, 'right', fontPx * 0.9, '#000') }));
    const rowH = fontPx * 1.5;
    const w = Math.max(...rows.map((r) => r.label.box.w)) + 38;
    const h = rows.length * rowH + 8;
    const pad = 8;
    let x = L.left + L.pw - w - pad;
    let y = L.top + pad;
    if (ax.legend === 'north west') x = L.left + pad;
    if (ax.legend === 'south east') y = L.top + L.ph - h - pad;
    if (ax.legend === 'south west') {
      x = L.left + pad;
      y = L.top + L.ph - h - pad;
    }
    if (ax.legend === 'outer north east') {
      x = L.left + L.pw + 24;
      y = L.top;
    }
    const g = s('g', { class: 'legend' });
    g.append(s('rect', { x, y, width: w, height: h, fill: '#fff', stroke: '#000', 'stroke-width': 0.8 }));
    rows.forEach((r, i) => {
      const cy = y + 4 + rowH * (i + 0.5);
      const series = r.series;
      if (series.type === 'data' && series.mode === 'markers') {
        g.append(marker(series.mark, { x: x + 16, y: cy }, cssColor(series.color), 2 * L.ptPx));
      } else {
        g.append(s('path', { d: `M${x + 6},${cy} H${x + 26}`, ...this.strokeAttrs(series, L.ptPx) }));
        if (series.type === 'data' && series.mode === 'both') g.append(marker(series.mark, { x: x + 16, y: cy }, cssColor(series.color), 2 * L.ptPx));
      }
      const lbl = renderLabel(legendText(series), { x: x + 28, y: cy }, 'right', fontPx * 0.9, '#000');
      g.append(lbl.node);
    });
    this.svg.append(g);
  }

  /* ---------------- 操作 ---------------- */

  localPoint(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** 画面上の位置にある系列 (点を優先) */
  hit(screen) {
    let best = null;
    let bestD = 9;
    const consider = (target, d) => {
      if (d < bestD) {
        bestD = d;
        best = target;
      }
    };
    for (const t of this.hitTargets || []) {
      if (t.kind === 'point' || t.kind === 'data') consider(t, Math.hypot(this.sx(t.x) - screen.x, this.sy(t.y) - screen.y) - 2);
    }
    if (best) return best;
    bestD = 6;
    for (const t of this.hitTargets || []) {
      if (t.kind === 'line') {
        consider(t, t.orient === 'v' ? Math.abs(this.sx(t.value) - screen.x) : Math.abs(this.sy(t.value) - screen.y));
      } else if (t.kind === 'curve') {
        for (const run of t.runs) {
          for (let i = 0; i + 1 < run.length; i++) {
            const a = { x: this.sx(run[i].x), y: this.sy(run[i].y) };
            const b = { x: this.sx(run[i + 1].x), y: this.sy(run[i + 1].y) };
            consider(t, segDist(screen, a, b));
          }
        }
      }
    }
    return best;
  }

  pointerDown(e) {
    if (e.button !== 0) return;
    this.svg.focus({ preventScroll: true });
    const screen = this.localPoint(e);
    const target = this.hit(screen);
    if (target) {
      if (target.id !== this.selectedId) this.select(target.id);
      if (['point', 'data', 'line'].includes(target.kind)) {
        this.store.checkpoint();
        this.op = { ...target };
        this.svg.setPointerCapture(e.pointerId);
      }
      return;
    }
    const sel = this.doc.series.find((x) => x.id === this.selectedId);
    const inside = screen.x >= this.L.left && screen.x <= this.L.left + this.L.pw && screen.y >= this.L.top && screen.y <= this.L.top + this.L.ph;
    if (sel?.type === 'data' && inside) {
      // データ系列を選択中: クリックで点を追加 (x の順に並べる)
      const p = this.snapData(this.toData(screen), e);
      this.store.update((st) => {
        const x = st.graph.series.find((y) => y.id === sel.id);
        x.points.push(p);
        x.points.sort((a, b) => a.x - b.x);
      });
      return;
    }
    this.select(null);
  }

  pointerMove(e) {
    const screen = this.localPoint(e);
    this.hover = this.toData(screen);
    const op = this.op;
    if (op) {
      const p = this.snapData(this.hover, e);
      this.store.update((st) => {
        const x = st.graph.series.find((y) => y.id === op.id);
        if (!x) return;
        if (op.kind === 'point') {
          x.x = p.x;
          x.y = p.y;
        } else if (op.kind === 'data') {
          x.points[op.index] = p;
        } else if (op.kind === 'line') {
          x.value = x.orient === 'v' ? p.x : p.y;
        }
      }, { history: false, reason: 'drag' });
    } else {
      const t = this.hit(screen);
      this.svg.style.cursor = t && ['point', 'data', 'line'].includes(t.kind) ? 'move' : t ? 'pointer' : '';
    }
    this.status();
  }

  pointerUp(e) {
    if (this.op) {
      const op = this.op;
      this.op = null;
      if (op.kind === 'data') {
        this.store.update((st) => {
          const x = st.graph.series.find((y) => y.id === op.id);
          if (x && x.mode !== 'markers') x.points.sort((a, b) => a.x - b.x);
        }, { history: false, reason: 'drag-end' });
      } else {
        this.store.emit('drag-end');
      }
    }
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
  }

  doubleClick(e) {
    const t = this.hit(this.localPoint(e));
    if (t?.kind === 'data') {
      // データ点をダブルクリックで削除
      this.store.update((st) => {
        const x = st.graph.series.find((y) => y.id === t.id);
        if (x && x.points.length > 1) x.points.splice(t.index, 1);
      });
    }
  }

  status() {
    const p = this.hover;
    const sel = this.doc.series.find((x) => x.id === this.selectedId);
    let hint = 'グラフをクリックで選択。点・補助線はドラッグで移動できます (Alt で吸着なし)';
    if (sel?.type === 'data') hint = 'データ系列を選択中: 空いている所をクリックで点を追加、点をダブルクリックで削除';
    this.onStatus({ coords: p ? `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})` : '', zoom: '', hint });
  }
}

function fmtTick(v) {
  const r = +v.toFixed(6);
  return r < 0 ? `−${Math.abs(r)}` : String(r);
}

function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function smooth(pts) {
  if (pts.length < 3) return `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}`;
  const k = 0.2775 * 0.5;
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += ` C${p1.x + (p2.x - p0.x) * k},${p1.y + (p2.y - p0.y) * k} ${p2.x - (p3.x - p1.x) * k},${p2.y - (p3.y - p1.y) * k} ${p2.x},${p2.y}`;
  }
  return d;
}

/** pgfplots のマーカー (mark=*, o, square* ...) */
function marker(mark, c, color, r) {
  switch (mark) {
    case 'o':
      return s('circle', { cx: c.x, cy: c.y, r, fill: '#fff', stroke: color, 'stroke-width': 1 });
    case 'square*':
      return s('rect', { x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r, fill: color });
    case 'triangle*':
      return s('path', { d: `M${c.x},${c.y - r * 1.3} L${c.x + r * 1.15},${c.y + r * 0.7} L${c.x - r * 1.15},${c.y + r * 0.7} Z`, fill: color });
    case 'x':
      return s('path', { d: `M${c.x - r},${c.y - r} L${c.x + r},${c.y + r} M${c.x + r},${c.y - r} L${c.x - r},${c.y + r}`, stroke: color, 'stroke-width': 1.2 });
    case '+':
      return s('path', { d: `M${c.x - r},${c.y} H${c.x + r} M${c.x},${c.y - r} V${c.y + r}`, stroke: color, 'stroke-width': 1.2 });
    default:
      return s('circle', { cx: c.x, cy: c.y, r, fill: color, stroke: color });
  }
}
