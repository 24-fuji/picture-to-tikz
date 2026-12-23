// グラフモードのキャンバス: pgfplots の見た目を SVG で再現し、点のドラッグ・追加ができる
//
// 出力 (pgfplots.js) と同じ寸法で組む: 軸の枠は width × height (scale only axis)、文字は 10pt、
// 目盛りは長さ 0.15cm、目盛りの数字・軸の名前・凡例の置き方も pgfplots の決まりと同じ.
// それを画面に収まる倍率で拡大して描く.

import { s, clamp } from '../util.js';
import { cssColor, lineWidthPt, DASHES, labelToTeX, labelShift } from '../tex.js';
import { renderLabel, arrowTip } from '../figure/render.js';
import { smoothControls } from '../figure/model.js';
import { INNER_SEP } from '../labels.js';
import { sampleSeries, ticks, tickStep, snapStep, tickLabel, axisBox, axisCrossing, panRange, zoomRange, roundRange } from './model.js';
import { legendText } from './pgfplots.js';

/** 文字の大きさ (pt) */
const FONT_PT = 10;
/** 軸の線の太さ (pt) */
const AXIS_LW = 0.4;
/** タイトルと枠の間 (every axis title shift) */
const TITLE_SHIFT = 6;
/** 凡例: 枠の内側の余白、各欄の inner sep、文字の深さ (em) */
const LEGEND_XSEP = 3;
const LEGEND_YSEP = 2;
const LEGEND_INNER = 2;
const LEGEND_DEPTH = 0.15;
/** 凡例: 枠の線から線の見本の始まり・文字の始まりまで (pt, TeX で測った値)、見本の長さ (0.6cm) */
const LEGEND_IMG_X = 3.46;
const LEGEND_TEXT_X = 22.92;
const LEGEND_IMG_LEN = 0.6 * 28.4528;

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
    this.svg.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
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

  /**
   * 画面の配置. グラフは TeX と同じ寸法 (pt) で組み、全体を画面に収まる倍率 (ptPx) で描く.
   * left, top, pw, ph は軸の枠 (px)
   */
  layout() {
    const rect = this.container.getBoundingClientRect();
    const W = Math.max(200, rect.width);
    const H = Math.max(200, rect.height);
    const box = axisBox(this.doc.axis);
    // 文字や凡例も含めた全体の範囲 (pt、軸の枠の左下が原点、y は下向き)
    const ext = this.extent(box);
    const pad = 36;
    const ptPx = clamp(Math.min((W - 2 * pad) / (ext.maxX - ext.minX), (H - 2 * pad) / (ext.maxY - ext.minY)), 0.3, 4);
    const ox = W / 2 - ((ext.minX + ext.maxX) / 2) * ptPx;
    const oy = H / 2 - ((ext.minY + ext.maxY) / 2) * ptPx;
    const ax = this.doc.axis;
    return { W, H, ox, oy, left: ox, top: oy - box.h * ptPx, pw: box.w * ptPx, ph: box.h * ptPx, box, xr: ax.xmax - ax.xmin || 1, yr: ax.ymax - ax.ymin || 1, ptPx };
  }

  /** 軸・目盛り・文字・凡例が占める範囲 (pt). 倍率 1 で一度組んで測る */
  extent(box) {
    const saved = this.L;
    this.L = { ox: 0, oy: 0, left: 0, top: -box.h, pw: box.w, ph: box.h, box, xr: this.doc.axis.xmax - this.doc.axis.xmin || 1, yr: this.doc.axis.ymax - this.doc.axis.ymin || 1, ptPx: 1 };
    const ext = { minX: 0, maxX: box.w, minY: -box.h, maxY: 0 };
    for (const item of [...this.axisItems(), ...this.legendItems()]) {
      if (!item.bounds) continue;
      ext.minX = Math.min(ext.minX, item.bounds.minX);
      ext.maxX = Math.max(ext.maxX, item.bounds.maxX);
      ext.minY = Math.min(ext.minY, item.bounds.minY);
      ext.maxY = Math.max(ext.maxY, item.bounds.maxY);
    }
    this.L = saved;
    return ext;
  }

  /** pt (軸の枠の左下が原点、y 上向き) → 画面 */
  P(x, y) {
    return { x: this.L.ox + x * this.L.ptPx, y: this.L.oy - y * this.L.ptPx };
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
    const gx = snapStep(this.doc.axis, 'x');
    const gy = snapStep(this.doc.axis, 'y');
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

  /** 線の属性 (太さ・線種は pt で決め、倍率をかける) */
  strokeAttrs(series, ptPx, extra = {}) {
    const lw = lineWidthPt(series.width);
    const dash = DASHES.find((d) => d.value === series.dash);
    return {
      stroke: cssColor(series.color),
      'stroke-width': lw * ptPx,
      'stroke-dasharray': dash?.pattern ? dash.pattern(lw).map((v) => v * ptPx).join(' ') : null,
      fill: 'none',
      ...extra,
    };
  }

  /**
   * 文字 (TikZ のノード). at は pt.
   * drag: ドラッグで動かせるラベル { id (系列の id か 'axis'), key }. 動かした量 (labelShift) の分だけずらす
   */
  label(tex, at, pos, { color = '#000', rotate = 0, outerSep = 0.2, depth = null, drag = null } = {}) {
    const L = this.L;
    const owner = drag && (drag.id === 'axis' ? this.doc.axis : this.doc.series.find((x) => x.id === drag.id));
    const sh = drag ? labelShift(owner, drag.key) : null;
    const res = renderLabel(tex, this.P(at.x + (sh?.x || 0), at.y + (sh?.y || 0)), pos, FONT_PT * L.ptPx, color, { ptPx: L.ptPx, rotate, outerSep, depth });
    if (drag && this.labelBoxes) this.labelBoxes.push({ ...drag, b: res.bounds });
    return res;
  }

  /** その位置にある、ドラッグで動かせるラベル. 点・データ点の印のすぐ上は点を優先する */
  labelAt(screen) {
    const near = (this.hitTargets || []).some((t) => (t.kind === 'point' || t.kind === 'data') && Math.hypot(this.sx(t.x) - screen.x, this.sy(t.y) - screen.y) <= 6);
    if (near) return null;
    return [...(this.labelBoxes || [])].reverse().find(({ b }) => screen.x >= b.minX && screen.x <= b.maxX && screen.y >= b.minY && screen.y <= b.maxY) || null;
  }

  /**
   * 軸・目盛り・目盛りの数字・軸の名前・タイトル・原点 O (pgfplots と同じ置き方).
   * 戻り値は { node, bounds } の配列
   */
  axisItems() {
    const L = this.L;
    const ax = this.doc.axis;
    const k = L.ptPx;
    const { w, h } = L.box;
    const X = (v) => ((v - ax.xmin) / L.xr) * w;
    const Y = (v) => ((v - ax.ymin) / L.yr) * h;
    const items = [];
    const middle = ax.lines === 'middle';
    const boxed = !ax.lines || ax.lines === 'box';
    // 軸の線の位置 (pt)
    const cross = axisCrossing(ax);
    const xAxisY = middle ? Y(cross.y) : 0;
    const yAxisX = middle ? X(cross.x) : 0;
    // 目盛りの線は描かない. 数字は「書く」のときだけ (書かないときの出力は ticks=none)
    const xt = ax.tickLabels ? ticks(ax.xmin, ax.xmax, tickStep(ax, 'x')) : [];
    const yt = ax.tickLabels ? ticks(ax.ymin, ax.ymax, tickStep(ax, 'y')) : [];
    // 軸が交わる所の数字は書かない (hide obscured ticks)
    const xs = middle ? xt.filter((v) => Math.abs(v - cross.x) > 1e-9 * L.xr) : xt;
    const ys = middle ? yt.filter((v) => Math.abs(v - cross.y) > 1e-9 * L.yr) : yt;
    // 軸の線
    const axisStroke = { stroke: '#000', 'stroke-width': AXIS_LW * k, fill: 'none' };
    if (boxed) {
      const a = this.P(0, h);
      items.push({ node: s('rect', { x: a.x, y: a.y, width: w * k, height: h * k, ...axisStroke }) });
    } else {
      const arrowLine = (x1, y1, x2, y2) => {
        const a = this.P(x1, y1);
        const b = this.P(x2, y2);
        const tip = arrowTip('stealth', b, a, AXIS_LW, '#000', k);
        items.push({ node: s('path', { d: `M${a.x},${a.y} L${tip.end.x},${tip.end.y}`, ...axisStroke }) }, { node: tip.node });
      };
      arrowLine(0, xAxisY, w, xAxisY);
      arrowLine(yAxisX, 0, yAxisX, h);
    }
    // 目盛りの数字 (x は軸の下、y は軸の左)
    const xl = xs.map((v) => this.label(tickLabel(v), { x: X(v), y: xAxisY }, 'below'));
    const yl = ys.map((v) => this.label(tickLabel(v), { x: yAxisX, y: Y(v) }, 'left'));
    items.push(...xl, ...yl);
    // 軸の名前
    const xlabel = labelToTeX(ax.xlabel, 'auto');
    const ylabel = labelToTeX(ax.ylabel, 'auto');
    if (middle) {
      // 矢印の先: x は右、y は上
      if (xlabel) items.push(this.label(xlabel, { x: w, y: xAxisY }, 'right', { drag: { id: 'axis', key: 'xlabel' } }));
      if (ylabel) items.push(this.label(ylabel, { x: yAxisX, y: h }, 'above', { drag: { id: 'axis', key: 'ylabel' } }));
    } else {
      // 目盛りの数字の外側 (pgfplots の ticklabel cs): 数字のノードの外周までの距離. 数字がなければ軸のすぐ外
      const sep = 2 * INNER_SEP * FONT_PT + 0.2;
      const xd = xl.length ? sep + Math.max(...xl.map((l) => (l.height + l.depth) / k)) : 0;
      const yd = yl.length ? sep + Math.max(...yl.map((l) => l.width / k)) : 0;
      if (xlabel) items.push(this.label(xlabel, { x: w / 2, y: -xd }, 'below', { drag: { id: 'axis', key: 'xlabel' } }));
      if (ylabel) items.push(this.label(ylabel, { x: -yd, y: h / 2 }, 'above', { rotate: 90, drag: { id: 'axis', key: 'ylabel' } }));
    }
    const title = labelToTeX(ax.title, 'auto');
    if (title) items.push(this.label(title, { x: w / 2, y: h + TITLE_SHIFT }, 'above', { drag: { id: 'axis', key: 'title' } }));
    if (ax.origin && middle && ax.xmin < 0 && ax.xmax > 0 && ax.ymin < 0 && ax.ymax > 0) {
      items.push(this.label('$O$', { x: X(0), y: Y(0) }, 'below left', { drag: { id: 'axis', key: 'origin' } }));
    }
    return items;
  }

  /**
   * 凡例 (pgfplots の legend と同じ寸法: 枠の内側の余白 3pt・2pt, 各欄の inner sep 2pt, 文字の深さ 0.15em,
   * 線の見本は長さ 0.6cm).
   */
  legendItems() {
    const L = this.L;
    const ax = this.doc.axis;
    const k = L.ptPx;
    const entries = this.doc.series.filter((x) => x.visible && legendText(x));
    if (!entries.length || ax.legend === 'none') return [];
    const { w, h } = L.box;
    // 文字の寸法 (pt)
    const texts = entries.map((x) => {
      const m = this.label(legendText(x), { x: 0, y: 0 }, 'right', { depth: LEGEND_DEPTH });
      return { w: m.width / k, h: m.height / k };
    });
    const rowHalf = texts.map((t) => (t.h + LEGEND_DEPTH * FONT_PT + 2 * LEGEND_INNER) / 2);
    const fw = LEGEND_TEXT_X + Math.max(...texts.map((t) => t.w)) + LEGEND_INNER + LEGEND_XSEP;
    const fh = 2 * LEGEND_YSEP + rowHalf.reduce((a, b) => a + 2 * b, 0);
    // 置き場所: legend pos の at と anchor (外周の outer sep の分だけ内側が枠の線)
    const pos = {
      'north east': [0.97, 0.97, 1, 1],
      'north west': [0.03, 0.97, 0, 1],
      'south east': [0.97, 0.03, 1, 0],
      'south west': [0.03, 0.03, 0, 0],
      'outer north east': [1.03, 1, 0, 1],
    }[ax.legend] || [0.97, 0.97, 1, 1];
    const o = 0.2;
    // ドラッグで動かした量 (legend style の xshift / yshift)
    const sh = labelShift(ax, 'legend') || { x: 0, y: 0 };
    const ax0 = pos[0] * w + (pos[2] ? -o - fw : o) + sh.x;
    const ay1 = pos[1] * h + (pos[3] ? -o : o + fh) + sh.y;
    // ax0, ay1: 枠の左上 (pt)
    const items = [];
    const tl = this.P(ax0, ay1);
    items.push({
      node: s('rect', { x: tl.x, y: tl.y, width: fw * k, height: fh * k, fill: '#fff', stroke: '#000', 'stroke-width': AXIS_LW * k }),
      bounds: { minX: tl.x - o * k, minY: tl.y - o * k, maxX: tl.x + (fw + o) * k, maxY: tl.y + (fh + o) * k },
    });
    // 凡例 (式など) は枠ごとドラッグで動かせる
    if (this.labelBoxes) this.labelBoxes.push({ id: 'axis', key: 'legend', b: items[0].bounds });
    let y = ay1 - LEGEND_YSEP;
    entries.forEach((series, i) => {
      y -= rowHalf[i];
      const x1 = ax0 + LEGEND_IMG_X;
      const a = this.P(x1, y);
      const b = this.P(x1 + LEGEND_IMG_LEN, y);
      const c = this.P(x1 + LEGEND_IMG_LEN / 2, y);
      const onlyMarks = series.type === 'data' && series.mode === 'markers';
      if (!onlyMarks) items.push({ node: s('path', { d: `M${a.x},${a.y} L${b.x},${b.y}`, ...this.strokeAttrs(series, k) }) });
      if (series.type === 'data' && series.mode !== 'lines') items.push({ node: marker(series.mark, c, cssColor(series.color), k, lineWidthPt(series.width)) });
      // 文字: 欄の左端 (anchor=west) を行の中心線に合わせる
      items.push(this.label(legendText(series), { x: ax0 + LEGEND_TEXT_X - LEGEND_INNER - o, y }, 'right', { depth: LEGEND_DEPTH, outerSep: o + LEGEND_INNER - INNER_SEP * FONT_PT }));
      y -= rowHalf[i];
    });
    return items;
  }

  renderNow() {
    const L = (this.L = ['label', 'pan'].includes(this.op?.kind) && this.L ? this.L : this.layout());
    this.labelBoxes = [];
    const svg = this.svg;
    svg.setAttribute('width', L.W);
    svg.setAttribute('height', L.H);
    svg.replaceChildren();
    svg.append(s('rect', { x: 0, y: 0, width: L.W, height: L.H, class: 'paper' }));
    const clipId = 'graph-clip';
    svg.append(s('defs', null, s('clipPath', { id: clipId }, s('rect', { x: L.left, y: L.top, width: L.pw, height: L.ph }))));

    // 系列 (描画領域で切り抜く)
    const plots = s('g', { 'clip-path': `url(#${clipId})` });
    const overlays = s('g');
    this.hitTargets = [];
    for (const series of this.doc.series) {
      if (!series.visible) continue;
      this.renderSeries(series, plots, overlays, L);
    }
    const axes = s('g', { class: 'plot-axes' });
    axes.append(...this.axisItems().map((x) => x.node));
    const legend = s('g', { class: 'legend' });
    legend.append(...this.legendItems().map((x) => x.node));
    svg.append(plots, axes, overlays, legend);
  }

  renderSeries(series, plots, overlays, L) {
    const selected = series.id === this.selectedId;
    const ax = this.doc.axis;
    const k = L.ptPx;
    const group = s('g', { class: `series${selected ? ' selected' : ''}`, 'data-id': series.id });
    const path = (runs) => runs.map((run) => `M${run.map((p) => `${this.sx(p.x)},${this.sy(p.y)}`).join(' L')}`).join(' ');
    const lw = lineWidthPt(series.width);
    switch (series.type) {
      case 'function':
      case 'parametric': {
        const { runs } = sampleSeries(series, ax);
        const d = path(runs);
        if (selected) group.append(s('path', { d, class: 'sel-halo' }));
        group.append(s('path', { d, ...this.strokeAttrs(series, k) }));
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
          const scr = pts.map((p) => ({ x: this.sx(p.x), y: this.sy(p.y) }));
          const d = series.smooth ? smoothPath(scr) : path([pts]);
          if (selected) group.append(s('path', { d, class: 'sel-halo' }));
          group.append(s('path', { d, ...this.strokeAttrs(series, k) }));
        }
        const markLayer = s('g');
        pts.forEach((p, i) => {
          const c = { x: this.sx(p.x), y: this.sy(p.y) };
          if (series.mode !== 'lines') markLayer.append(marker(series.mark, c, cssColor(series.color), k, lw));
          if (selected) markLayer.append(s('circle', { cx: c.x, cy: c.y, r: 7, class: 'drag-ring' }));
          this.hitTargets.push({ id: series.id, kind: 'data', index: i, x: p.x, y: p.y });
        });
        // マーカーは切り抜かない (pgfplots の clip marker paths=false と同じ)
        overlays.append(markLayer);
        this.hitTargets.push({ id: series.id, kind: 'curve', runs: [pts] });
        break;
      }
      case 'point': {
        const c = { x: this.sx(series.x), y: this.sy(series.y) };
        if (series.drop) {
          const [bx, by] = this.axisBase();
          // \draw[gray, dashed] (細い線、3pt 間隔の破線)
          group.append(s('path', { d: `M${this.sx(series.x)},${this.sy(by)} L${c.x},${c.y} L${this.sx(bx)},${c.y}`, stroke: cssColor('gray'), 'stroke-dasharray': `${3 * k} ${3 * k}`, fill: 'none', 'stroke-width': 0.4 * k }));
        }
        const color = cssColor(series.color);
        const r = 2 * k;
        overlays.append(s('circle', { cx: c.x, cy: c.y, r, fill: series.hollow ? '#fff' : color, stroke: series.hollow ? color : 'none', 'stroke-width': series.hollow ? 0.4 * k : null }));
        const label = labelToTeX(series.label, 'auto');
        if (label) overlays.append(this.label(label, { x: (c.x - L.ox) / k, y: (L.oy - c.y) / k }, series.labelPos, { color, drag: { id: series.id, key: 'main' } }).node);
        if (selected) overlays.append(s('circle', { cx: c.x, cy: c.y, r: 8, class: 'drag-ring' }));
        this.hitTargets.push({ id: series.id, kind: 'point', x: series.x, y: series.y });
        break;
      }
      case 'line': {
        const v = series.value;
        const d = series.orient === 'v' ? `M${this.sx(v)},${L.top + L.ph} V${L.top}` : `M${L.left},${this.sy(v)} H${L.left + L.pw}`;
        if (selected) group.append(s('path', { d, class: 'sel-halo' }));
        group.append(s('path', { d, ...this.strokeAttrs(series, k) }));
        const label = labelToTeX(series.label, 'auto');
        if (label) {
          // パスの最後に置くノード (線の太さを引き継ぐ)
          const at = series.orient === 'v' ? { x: this.sx(v), y: L.top } : { x: L.left + L.pw, y: this.sy(v) };
          overlays.append(this.label(label, { x: (at.x - L.ox) / k, y: (L.oy - at.y) / k }, series.orient === 'v' ? 'below right' : 'above left', { color: cssColor(series.color), outerSep: lw / 2, drag: { id: series.id, key: 'main' } }).node);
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
    // ラベル (点の名前・軸の名前など) はドラッグで位置を変える
    const lab = this.labelAt(screen);
    if (lab) {
      if (lab.id !== 'axis' && lab.id !== this.selectedId) this.select(lab.id);
      const owner = lab.id === 'axis' ? this.doc.axis : this.doc.series.find((x) => x.id === lab.id);
      const sh = owner?.labelShift?.[lab.key] || { x: 0, y: 0 };
      this.op = { kind: 'label', id: lab.id, key: lab.key, start: screen, orig: { x: sh.x || 0, y: sh.y || 0 }, moved: false };
      this.svg.setPointerCapture(e.pointerId);
      return;
    }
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
    // 空白: ドラッグで表示範囲を動かす. 動かさずに離したら、クリックとして扱う (pointerUp)
    this.op = { kind: 'pan', start: screen, axis: { ...this.doc.axis }, moved: false };
    this.svg.setPointerCapture(e.pointerId);
  }

  /** 空白のクリック: データ系列を選択中なら点を追加、それ以外は選択を外す */
  clickBlank(screen, e) {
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
    if (op?.kind === 'pan') {
      const dx = screen.x - op.start.x;
      const dy = screen.y - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) < 4) return;
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
        this.svg.style.cursor = 'grabbing';
      }
      // つかんだ所がポインタに付いてくるように、範囲を逆向きにずらす
      const range = panRange(op.axis, (-dx / this.L.pw) * this.L.xr, (dy / this.L.ph) * this.L.yr);
      this.store.update((st) => Object.assign(st.graph.axis, range), { history: false, reason: 'drag' });
    } else if (op?.kind === 'label') {
      const dx = screen.x - op.start.x;
      const dy = screen.y - op.start.y;
      if (!op.moved && Math.hypot(dx, dy) < 3) return;
      if (!op.moved) {
        op.moved = true;
        this.store.checkpoint();
      }
      // 画面の移動量 → pt (0.5pt 刻み、Alt で刻まない)
      const k = this.L.ptPx;
      const snap = (v) => (e.altKey ? Math.round(v * 10) / 10 : Math.round(v * 2) / 2);
      this.store.update((st) => {
        const owner = op.id === 'axis' ? st.graph.axis : st.graph.series.find((x) => x.id === op.id);
        if (owner) owner.labelShift = { ...(owner.labelShift || {}), [op.key]: { x: snap(op.orig.x + dx / k), y: snap(op.orig.y - dy / k) } };
      }, { history: false, reason: 'drag' });
    } else if (op) {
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
      this.svg.style.cursor = this.labelAt(screen) || (t && ['point', 'data', 'line'].includes(t.kind)) ? 'move' : t ? 'pointer' : 'grab';
    }
    this.status();
  }

  pointerUp(e) {
    if (this.op) {
      const op = this.op;
      this.op = null;
      if (op.kind === 'pan') {
        this.svg.style.cursor = 'grab';
        if (op.moved) this.store.emit('drag-end');
        else this.clickBlank(op.start, e);
        this.render();
      } else if (op.kind === 'label') {
        if (op.moved) this.store.emit('drag-end');
        this.render();
      } else if (op.kind === 'data') {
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

  /** ホイール: ポインタの位置を中心に、表示範囲を狭く (拡大)・広く (縮小) する */
  wheel(e) {
    if (e.ctrlKey || !e.deltaY || !this.L) return;
    e.preventDefault();
    if (this.op) return;
    const ax = this.doc.axis;
    const keys = ['xmin', 'xmax', 'ymin', 'ymax'];
    // 細かいスクロールが丸めで消えないように、丸める前の範囲を覚えておく
    const last = this.zoomed;
    const range = last && keys.every((k) => last.rounded[k] === ax[k]) ? last.range : ax;
    const p = this.toData(this.localPoint(e));
    const at = { x: clamp(p.x, ax.xmin, ax.xmax), y: clamp(p.y, ax.ymin, ax.ymax) };
    const px = clamp(e.deltaMode === 0 ? e.deltaY : e.deltaY * 33, -200, 200);
    const next = zoomRange(range, Math.exp(px * 0.001), at);
    if (!next) return;
    const rounded = roundRange(ax, next);
    this.zoomed = { range: next, rounded };
    if (keys.every((k) => rounded[k] === ax[k])) return;
    this.store.update((st) => Object.assign(st.graph.axis, rounded), { key: 'graph-zoom' });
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
    let hint = '空白をドラッグで表示範囲を移動、ホイールで拡大・縮小。グラフをクリックで選択。点・補助線はドラッグで移動';
    if (sel?.type === 'data') hint = 'データ系列を選択中: 空いている所をクリックで点を追加、点をダブルクリックで削除。空白をドラッグで表示範囲を移動';
    this.onStatus({ coords: p ? `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})` : '', zoom: '', hint });
  }
}

function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** TikZ の plot[smooth] と同じ曲線 (画面座標の点列) */
function smoothPath(pts) {
  if (pts.length < 3) return `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}`;
  const d = smoothControls(pts, false).map(({ c1, c2, p3 }) => ` C${c1.x},${c1.y} ${c2.x},${c2.y} ${p3.x},${p3.y}`);
  return `M${pts[0].x},${pts[0].y}${d.join('')}`;
}

/**
 * pgfplots のマーカー (mark=*, o, square* ...). 大きさは mark size = 2pt、線は系列の太さ.
 * k は 1pt あたりの px, lw は線の太さ (pt)
 */
function marker(mark, c, color, k, lw) {
  const r = 2 * k;
  const stroke = { stroke: color, 'stroke-width': lw * k };
  switch (mark) {
    case 'o':
      return s('circle', { cx: c.x, cy: c.y, r, fill: 'none', ...stroke });
    case 'square*':
      return s('rect', { x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r, fill: color, ...stroke });
    case 'triangle*': {
      const pt = (deg) => `${c.x + r * Math.cos((deg * Math.PI) / 180)},${c.y - r * Math.sin((deg * Math.PI) / 180)}`;
      return s('path', { d: `M${pt(90)} L${pt(-30)} L${pt(-150)} Z`, fill: color, ...stroke });
    }
    case 'x': {
      const q = r * Math.SQRT1_2;
      return s('path', { d: `M${c.x - q},${c.y - q} L${c.x + q},${c.y + q} M${c.x - q},${c.y + q} L${c.x + q},${c.y - q}`, fill: 'none', ...stroke });
    }
    case '+':
      return s('path', { d: `M${c.x - r},${c.y} H${c.x + r} M${c.x},${c.y - r} V${c.y + r}`, fill: 'none', ...stroke });
    default:
      return s('circle', { cx: c.x, cy: c.y, r, fill: color, ...stroke });
  }
}
