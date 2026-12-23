// アプリの組み立て: モード切替・ツールバー・保存/読込・キーボード操作

import { h, debounce, download, toast } from './util.js';
import { ICONS } from './icons.js';
import { Store } from './store.js';
import { createFigureDoc, migrateFigure, monochromeFigure } from './figure/model.js';
import { FigureEditor, TOOLS, TOOL_GROUPS } from './figure/editor.js';
import { FigureInspector, categoryChip } from './figure/inspector.js';
import { LayersPanel } from './figure/layers.js';
import { generateFigure } from './figure/tikz.js';
import { createGraphDoc, monochromeGraph, separateLabels, SERIES_TYPES } from './graph/model.js';
import { GraphEditor } from './graph/editor.js';
import { GraphInspector } from './graph/inspector.js';
import { generateGraph } from './graph/pgfplots.js';
import { createMathDoc, localizeMathDoc, BLOCK_KINDS } from './math/model.js';
import { MathEditor } from './math/editor.js';
import { generateMath } from './math/latex.js';
import { createSolidDoc, monochromeSolid, displayName as solidName, category as solidCategory } from './solid/model.js';
import { SolidEditor, SOLID_TOOLS, SOLID_TOOL_GROUPS } from './solid/editor.js';
import { SolidInspector } from './solid/inspector.js';
import { generateSolid } from './solid/tikz.js';
import { OutputPane } from './output.js';
import { prepareLabels, onLabelsReady } from './labels.js';
import { helpContent } from './help.js';
import { FIGURE_SAMPLES, GRAPH_SAMPLES, SOLID_SAMPLES, MATH_SAMPLES } from './samples.js';

const DOC_KEY = 'picture-to-tikz:doc:v1';
const UI_KEY = 'picture-to-tikz:ui';

const $ = (sel) => document.querySelector(sel);

function loadJSON(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // プライベートブラウズ等で保存できない場合は無視
  }
}

const validMath = (m) => Array.isArray(m?.blocks) && m.settings;
const validSolid = (d) => Array.isArray(d?.elements) && d.settings;

function initialState() {
  const saved = loadJSON(DOC_KEY);
  if (saved?.figure?.elements && saved?.graph?.series) {
    return {
      figure: monochromeFigure(migrateFigure(saved.figure)),
      solid: validSolid(saved.solid) ? monochromeSolid(saved.solid) : SOLID_SAMPLES[0].build(),
      graph: separateLabels(monochromeGraph(saved.graph)),
      math: validMath(saved.math) ? localizeMathDoc(saved.math) : createMathDoc(),
    };
  }
  // 初回はサンプルを表示してできることが分かるようにする
  return { figure: FIGURE_SAMPLES[0].build(), solid: SOLID_SAMPLES[0].build(), graph: GRAPH_SAMPLES[0].build(), math: MATH_SAMPLES[0].build() };
}

/** 作図ツールを持つモード (平面図形・立体図形) */
const DRAW_MODES = ['figure', 'solid'];

// panels: モードごとに右のパネルを開いているか, panelWidth: パネルの幅 (px, 未設定なら CSS の既定)
const ui = { mode: 'figure', leftWidth: 58, panels: {}, ...(loadJSON(UI_KEY) || {}) };
const saveUi = () => saveJSON(UI_KEY, ui);

const store = new Store(initialState());

/* ---------------- 部品の生成 ---------------- */

const statusEls = { hint: $('#status-hint'), coords: $('#status-coords'), zoom: $('#status-zoom') };
function setStatus({ hint = '', coords = '', zoom = '' }) {
  statusEls.hint.textContent = hint;
  statusEls.coords.textContent = coords;
  statusEls.zoom.textContent = zoom;
}

const output = new OutputPane($('#output'), {
  onOptionsChange: () => regenerate(),
  onPickElement: (id) => {
    if (ui.mode === 'figure') figure.setSelection([id]);
    else if (ui.mode === 'solid') solid.setSelection([id]);
    else if (ui.mode === 'graph') graph.select(id);
    else math.select(id);
  },
});

const figure = new FigureEditor($('#figure-canvas'), store, {
  onSelect: (ids) => {
    figureInspector.update();
    layers.update();
    output.setSelection(ids);
  },
  onToolChange: () => renderToolbar(),
  onStatus: (st) => ui.mode === 'figure' && setStatus(st),
  onRequestFocus: (kind) => {
    setPanelOpen(true);
    requestAnimationFrame(() => figureInspector.focus(kind));
  },
});
const figureInspector = new FigureInspector($('#figure-props'), store, figure);
const layers = new LayersPanel($('#figure-layers'), store, figure);

const solid = new SolidEditor($('#solid-canvas'), store, {
  onSelect: (ids) => {
    solidInspector.update();
    solidLayers.update();
    output.setSelection(ids);
  },
  onToolChange: () => renderToolbar(),
  onStatus: (st) => ui.mode === 'solid' && setStatus(st),
  onRequestFocus: (kind) => {
    setPanelOpen(true);
    requestAnimationFrame(() => solidInspector.focus(kind));
  },
});
const solidInspector = new SolidInspector($('#solid-props'), store, solid);
const solidLayers = new LayersPanel($('#solid-layers'), store, solid, {
  key: 'solid',
  name: solidName,
  cat: solidCategory,
  chip: (el) => categoryChip(el, solidCategory),
  icon: (el) => (el.type === 'point' ? (el.def.kind === 'mid' ? 'midpoint' : 'point') : el.type === 'segment' ? (el.style.arrow !== 'none' ? 'arrow' : 'segment') : el.type === 'polygon' ? 'face' : el.type),
});

const graph = new GraphEditor($('#graph-canvas'), store, {
  onSelect: (id) => {
    graphInspector.update();
    output.setSelection(id ? [id] : []);
  },
  onStatus: (st) => ui.mode === 'graph' && setStatus(st),
});
const graphInspector = new GraphInspector($('#graph-props'), store, graph);

const math = new MathEditor($('#math-canvas'), $('#math-props'), store, {
  onSelect: (id) => output.setSelection(id ? [id] : []),
  onStatus: (st) => ui.mode === 'math' && setStatus(st),
});

/* ---------------- 再描画とコード生成 ---------------- */

function regenerate() {
  const opts = output.options;
  const generate = { figure: () => generateFigure(store.state.figure, opts), solid: () => generateSolid(store.state.solid, opts), graph: () => generateGraph(store.state.graph, opts), math: () => generateMath(store.state.math, opts) };
  const result = generate[ui.mode]();
  output.setResult(result);
}

let refreshQueued = false;
function refresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    if (ui.mode === 'figure') {
      // 元に戻す等で消えた要素を選択から外す
      const ids = new Set(store.state.figure.elements.map((el) => el.id));
      if ([...figure.selection].some((id) => !ids.has(id))) figure.selection = new Set([...figure.selection].filter((id) => ids.has(id)));
      figure.render();
      figureInspector.update();
      layers.update();
    } else if (ui.mode === 'solid') {
      const ids = new Set(store.state.solid.elements.map((el) => el.id));
      if ([...solid.selection].some((id) => !ids.has(id))) solid.selection = new Set([...solid.selection].filter((id) => ids.has(id)));
      solid.render();
      solidInspector.update();
      solidLayers.update();
    } else if (ui.mode === 'math') {
      math.render();
    } else {
      if (graph.selectedId && !store.state.graph.series.some((x) => x.id === graph.selectedId)) graph.selectedId = null;
      graph.render();
      graphInspector.update();
    }
    regenerate();
    updateUndoButtons();
  });
}

const autosave = debounce(() => saveJSON(DOC_KEY, { figure: store.state.figure, solid: store.state.solid, graph: store.state.graph, math: store.state.math }), 400);
store.subscribe(() => {
  refresh();
  autosave();
});

/* ---------------- ヘッダー・ツールバー ---------------- */

function renderToolbar() {
  const bar = $('#toolbar');
  if (DRAW_MODES.includes(ui.mode)) {
    bar.replaceChildren(h('div', { class: 'tool-group' }, (ui.mode === 'solid' ? SOLID_TOOL_GROUPS : TOOL_GROUPS).map(toolGroupButton)));
  } else if (ui.mode === 'math') {
    bar.replaceChildren(
      h(
        'div',
        { class: 'tool-group' },
        Object.entries(BLOCK_KINDS).map(([kind, info]) =>
          h('button', { type: 'button', class: 'tool', title: `${info.label}を追加\n${info.hint}`, 'aria-label': info.label, innerHTML: ICONS[info.icon], onclick: () => math.addBlock(kind) }),
        ),
      ),
    );
  } else {
    bar.replaceChildren(
      h(
        'div',
        { class: 'tool-group' },
        Object.entries(SERIES_TYPES).map(([type, info]) =>
          h('button', { type: 'button', class: 'tool', title: `${info.label}を追加`, 'aria-label': info.label, innerHTML: ICONS[info.icon], onclick: () => graphInspector.addSeries(type) }),
        ),
      ),
    );
  }
}

/**
 * 平面図形・立体図形のツールボタン. GeoGebra と同じく、関連するツールを 1 つのボタンにまとめ、
 * 押すと一覧 (中点・交点など) が開く. ボタンには最後に使ったツールを出す.
 */
const lastTool = {};
function toolGroupButton(group, gi) {
  const ed = ui.mode === 'solid' ? solid : figure;
  const tools = ui.mode === 'solid' ? SOLID_TOOLS : TOOLS;
  const memo = (lastTool[ui.mode] ??= {});
  const current = group.tools.includes(ed.tool) ? ed.tool : memo[gi] || group.tools[0];
  const t = tools.find((x) => x.id === current);
  const many = group.tools.length > 1;
  const choose = (id) => {
    memo[gi] = id;
    ed.setTool(id);
    ed.svg.focus();
  };
  const btn = h('button', {
    type: 'button',
    class: `tool${group.tools.includes(ed.tool) ? ' active' : ''}${many ? ' has-more' : ''}`,
    title: `${t.label} (${t.key})\n${t.hint}${many ? `\n(押すと「${group.label}」のほかのツールも選べます)` : ''}`,
    'aria-label': t.label,
    innerHTML: ICONS[current],
    onclick: (e) => {
      e.stopPropagation();
      choose(current);
      if (many) openToolMenu(gi);
    },
  });
  if (!many) return btn;
  const menu = h(
    'div',
    { class: 'menu tool-menu', hidden: true, dataset: { group: gi } },
    h('div', { class: 'menu-title' }, group.label),
    group.tools.map((id) => {
      const x = tools.find((y) => y.id === id);
      return h(
        'button',
        {
          type: 'button',
          class: `menu-item tool-item${ed.tool === id ? ' active' : ''}`,
          title: x.hint,
          onclick: (e) => {
            e.stopPropagation();
            closeMenus();
            choose(id);
          },
        },
        h('span', { class: 'icon', innerHTML: ICONS[id] }),
        h('span', { class: 'tool-item-label' }, x.label),
        x.key ? h('kbd', null, x.key) : null,
      );
    }),
  );
  return h('div', { class: 'menu-anchor tool-anchor' }, btn, menu);
}

/** ツールの一覧をボタンの右に開く (ツールバーはスクロールするので fixed で置く) */
function openToolMenu(gi) {
  closeMenus();
  const menu = document.querySelector(`#toolbar .tool-menu[data-group="${gi}"]`);
  if (!menu) return;
  const r = menu.previousElementSibling.getBoundingClientRect();
  menu.style.left = `${r.right + 6}px`;
  menu.style.top = `${r.top}px`;
  menu.hidden = false;
}

function setMode(mode) {
  closeMenus();
  ui.mode = mode;
  saveUi();
  document.body.dataset.mode = mode;
  for (const b of document.querySelectorAll('#mode-switch .seg-btn')) b.classList.toggle('active', b.dataset.mode === mode);
  renderToolbar();
  renderSamples();
  renderPanel();
  if (mode === 'figure') {
    figure.resize();
    figure.status();
    figureInspector.signature = null;
    output.setSelection([...figure.selection]);
  } else if (mode === 'solid') {
    solid.resize();
    solid.status();
    solidInspector.signature = null;
    output.setSelection([...solid.selection]);
  } else if (mode === 'math') {
    math.signature = null;
    math.status();
    output.setSelection(math.selectedId ? [math.selectedId] : []);
  } else {
    graph.render();
    graph.status();
    graphInspector.signature = null;
    output.setSelection(graph.selectedId ? [graph.selectedId] : []);
  }
  refresh();
}

function renderSamples() {
  const list = { figure: FIGURE_SAMPLES, solid: SOLID_SAMPLES, graph: GRAPH_SAMPLES, math: MATH_SAMPLES }[ui.mode];
  const title = { figure: '平面図形のサンプル', solid: '立体図形のサンプル', graph: 'グラフのサンプル', math: '数式のサンプル' }[ui.mode];
  $('#samples-menu').replaceChildren(
    h('div', { class: 'menu-title' }, title),
    ...list.map((sm) =>
      h('button', {
        type: 'button',
        class: 'menu-item',
        onclick: () => {
          closeMenus();
          store.update((st) => {
            st[ui.mode] = sm.build();
          });
          if (DRAW_MODES.includes(ui.mode)) {
            const ed = ui.mode === 'solid' ? solid : figure;
            ed.setSelection([]);
            requestAnimationFrame(() => ed.fit());
          } else if (ui.mode === 'graph') graph.select(null);
        },
      }, sm.label),
    ),
  );
}

function closeMenus() {
  for (const m of document.querySelectorAll('.menu')) m.hidden = true;
}

function updateUndoButtons() {
  $('#btn-undo').disabled = !store.past.length;
  $('#btn-redo').disabled = !store.future.length;
}

function undo() {
  figure.cancelDraft();
  solid.cancelDraft();
  store.undo();
}

function redo() {
  store.redo();
}

function newDocument() {
  const name = { figure: '平面図形', solid: '立体図形', graph: 'グラフ', math: '数式' }[ui.mode];
  if (!confirm(`現在の${name}を消して新しく始めますか? (元に戻すで復元できます)`)) return;
  store.update((st) => {
    st[ui.mode] = { figure: createFigureDoc, solid: createSolidDoc, graph: createGraphDoc, math: createMathDoc }[ui.mode]();
  });
  if (ui.mode === 'figure') figure.setSelection([]);
  else if (ui.mode === 'solid') solid.setSelection([]);
  else if (ui.mode === 'graph') graph.select(null);
  else math.select(null);
}

function saveFile() {
  const data = { app: 'picture-to-tikz', version: 1, mode: ui.mode, figure: store.state.figure, solid: store.state.solid, graph: store.state.graph, math: store.state.math };
  download('picture-to-tikz.json', JSON.stringify(data, null, 2), 'application/json');
}

function openFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (data.app !== 'picture-to-tikz' || !data.figure?.elements || !data.graph?.series) throw new Error('形式が違います');
      store.replace({ figure: monochromeFigure(migrateFigure(data.figure)), solid: validSolid(data.solid) ? monochromeSolid(data.solid) : createSolidDoc(), graph: separateLabels(monochromeGraph(data.graph)), math: validMath(data.math) ? localizeMathDoc(data.math) : createMathDoc() });
      figure.setSelection([]);
      solid.setSelection([]);
      graph.select(null);
      math.select(null);
      if (data.mode) setMode(data.mode);
      toast('読み込みました');
    } catch (err) {
      toast(`読み込めませんでした: ${err.message}`, 'error');
    }
  };
  reader.readAsText(file);
}

function buildHeader() {
  const icon = (name) => h('span', { class: 'icon', innerHTML: ICONS[name] });
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => e.target.files[0] && openFile(e.target.files[0]) });
  $('#mode-switch').replaceChildren(
    h('button', { type: 'button', class: 'seg-btn', dataset: { mode: 'figure' }, onclick: () => setMode('figure') }, icon('figure'), '平面図形'),
    h('button', { type: 'button', class: 'seg-btn', dataset: { mode: 'solid' }, onclick: () => setMode('solid') }, icon('solid'), '立体図形'),
    h('button', { type: 'button', class: 'seg-btn', dataset: { mode: 'graph' }, onclick: () => setMode('graph') }, icon('graph'), 'グラフ'),
    h('button', { type: 'button', class: 'seg-btn', dataset: { mode: 'math' }, onclick: () => setMode('math') }, icon('math'), '数式'),
  );
  const samplesBtn = h('button', {
    type: 'button',
    class: 'btn ghost',
    onclick: (e) => {
      e.stopPropagation();
      const menu = $('#samples-menu');
      const open = menu.hidden;
      closeMenus();
      menu.hidden = !open;
    },
  }, icon('sample'), 'サンプル');
  // ヘルプ: 押したときだけ、そのモードの使い方を展開する
  const helpBtn = h('button', {
    type: 'button',
    class: 'btn ghost',
    title: '使い方',
    'aria-haspopup': 'dialog',
    onclick: (e) => {
      e.stopPropagation();
      const panel = $('#help-panel');
      const open = panel.hidden;
      closeMenus();
      if (!open) return;
      panel.replaceChildren(...helpContent(ui.mode));
      panel.hidden = false;
      panel.scrollTop = 0;
    },
  }, icon('help'), 'ヘルプ');
  $('#header-actions').replaceChildren(
    h('button', { type: 'button', id: 'btn-undo', class: 'btn ghost icon-only', title: '元に戻す (Ctrl+Z)', onclick: undo }, icon('undo')),
    h('button', { type: 'button', id: 'btn-redo', class: 'btn ghost icon-only', title: 'やり直す (Ctrl+Shift+Z / Ctrl+Y)', onclick: redo }, icon('redo')),
    h('span', { class: 'divider' }),
    h('div', { class: 'menu-anchor' }, samplesBtn, h('div', { id: 'samples-menu', class: 'menu', hidden: true })),
    h('button', { type: 'button', class: 'btn ghost', title: '新しく始める', onclick: newDocument }, icon('file'), '新規'),
    h('button', { type: 'button', class: 'btn ghost', title: '保存したファイル (.json) を開く', onclick: () => fileInput.click() }, icon('open'), '開く'),
    h('button', { type: 'button', class: 'btn ghost', title: '作業内容を .json で保存 (再編集用)', onclick: saveFile }, icon('save'), '保存'),
    h('span', { class: 'divider' }),
    h('div', { class: 'menu-anchor' }, helpBtn, h('div', { id: 'help-panel', class: 'menu help-panel', hidden: true })),
    fileInput,
  );
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-anchor')) closeMenus();
  });
}

function buildCanvasControls() {
  const icon = (name) => h('span', { class: 'icon', innerHTML: ICONS[name] });
  // 平面図形・立体図形で共通 (そのときのモードのキャンバスを操作する)
  const ed = () => (ui.mode === 'solid' ? solid : figure);
  $('#canvas-controls').replaceChildren(
    h('button', { type: 'button', class: 'icon-btn', title: '縮小', onclick: () => ed().zoomAt(1 / 1.25) }, icon('zoomOut')),
    h('button', { type: 'button', class: 'icon-btn', title: '100% に戻す', onclick: () => ed().resetZoom() }, '100%'),
    h('button', { type: 'button', class: 'icon-btn', title: '拡大', onclick: () => ed().zoomAt(1.25) }, icon('zoomIn')),
    h('button', { type: 'button', class: 'icon-btn', title: '全体を表示', onclick: () => ed().fit() }, icon('fit')),
  );
}

/* ---------------- 左右の幅の調整 ---------------- */

function setupResizer() {
  const main = $('#app-main');
  const apply = () => main.style.setProperty('--left', `${ui.leftWidth}%`);
  apply();
  const bar = $('#resizer');
  bar.addEventListener('pointerdown', (e) => {
    bar.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const r = main.getBoundingClientRect();
      ui.leftWidth = Math.min(80, Math.max(30, ((ev.clientX - r.left) / r.width) * 100));
      apply();
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      saveUi();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up, { once: true });
  });
}

/* ---------------- 右のパネル (プロパティ・グラフの設定・数式の記号) ---------------- */

const PANEL_NAMES = { figure: 'プロパティ', solid: 'プロパティ', graph: 'グラフの設定', math: '数式の記号' };

// 既定は畳んでおき、開いたモードだけ覚える
const panelOpen = () => ui.panels[ui.mode] === true;

/** パネルの開閉を画面に反映する (開閉はモードごとに覚える) */
function renderPanel() {
  const open = panelOpen();
  $('#left-pane').classList.toggle('panel-closed', !open);
  $('#inspector').setAttribute('aria-hidden', String(!open));
  $('#inspector').inert = !open;
  const name = PANEL_NAMES[ui.mode];
  const btn = $('#panel-toggle');
  btn.classList.toggle('open', open);
  btn.title = open ? `${name}を畳む` : `${name}を表示`;
  btn.setAttribute('aria-expanded', String(open));
  btn.replaceChildren(h('span', { class: 'icon', innerHTML: ICONS[open ? 'panelClose' : 'panelOpen'] }), ...(open ? [] : [h('span', null, name)]));
}

function setPanelOpen(open) {
  if (panelOpen() === open) return;
  ui.panels = { ...ui.panels, [ui.mode]: open };
  saveUi();
  renderPanel();
}

/** パネルの幅をドラッグで変える */
function setupPanel() {
  const pane = $('#left-pane');
  const apply = () => {
    if (ui.panelWidth) pane.style.setProperty('--inspector-w', `${ui.panelWidth}px`);
  };
  apply();
  $('#panel-toggle').addEventListener('click', () => setPanelOpen(!panelOpen()));
  const bar = $('#inspector-resizer');
  bar.addEventListener('pointerdown', (e) => {
    bar.setPointerCapture(e.pointerId);
    pane.classList.add('resizing');
    const right = $('#inspector').getBoundingClientRect().right;
    const move = (ev) => {
      ui.panelWidth = Math.round(Math.min(560, Math.max(220, right - ev.clientX)));
      apply();
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      pane.classList.remove('resizing');
      saveUi();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up, { once: true });
  });
  bar.addEventListener('dblclick', () => {
    // ダブルクリックで既定の幅に戻す
    delete ui.panelWidth;
    pane.style.removeProperty('--inspector-w');
    saveUi();
  });
}

/* ---------------- キーボード ---------------- */

function isTyping(e) {
  const t = e.target;
  return t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'MATH-FIELD'].includes(t.tagName));
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && [...document.querySelectorAll('.menu')].some((m) => !m.hidden)) {
    closeMenus();
    e.preventDefault();
    return;
  }
  if (isTyping(e)) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && DRAW_MODES.includes(ui.mode)) (ui.mode === 'solid' ? solid : figure).svg.focus();
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveFile();
    return;
  }
  if (DRAW_MODES.includes(ui.mode)) {
    const ed = ui.mode === 'solid' ? solid : figure;
    if (e.key === ' ') {
      ed.spaceDown = true;
      ed.svg.classList.add('panning');
      e.preventDefault();
      return;
    }
    if (ed.handleKey(e)) e.preventDefault();
  } else if (ui.mode === 'graph' && (e.key === 'Delete' || e.key === 'Backspace') && graph.selectedId) {
    store.update((st) => {
      st.graph.series = st.graph.series.filter((x) => x.id !== graph.selectedId);
    });
    graph.select(null);
    e.preventDefault();
  }
});

document.addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    for (const ed of [figure, solid]) {
      ed.spaceDown = false;
      ed.svg.classList.remove('panning');
    }
  }
});

/* ---------------- 起動 ---------------- */

buildHeader();
buildCanvasControls();
setupResizer();
setupPanel();
setMode(['solid', 'graph', 'math'].includes(ui.mode) ? ui.mode : 'figure');
requestAnimationFrame(() => {
  if (ui.mode === 'figure') figure.fit();
  if (ui.mode === 'solid') solid.fit();
});
// 画面の文字を TeX と同じ寸法で組む準備 (できたら描き直す)
onLabelsReady(() => [figure, solid, graph].forEach((ed) => ed.render()));
prepareLabels();

// デバッグ・動作確認用
window.p2t = { store, figure, solid, graph, math, output };
