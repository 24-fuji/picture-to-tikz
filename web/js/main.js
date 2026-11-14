// アプリの組み立て: モード切替・ツールバー・保存/読込・キーボード操作

import { h, debounce, download, toast } from './util.js';
import { ICONS } from './icons.js';
import { Store } from './store.js';
import { createFigureDoc, migrateFigure } from './figure/model.js';
import { FigureEditor, TOOLS, TOOL_GROUPS } from './figure/editor.js';
import { FigureInspector } from './figure/inspector.js';
import { LayersPanel } from './figure/layers.js';
import { generateFigure } from './figure/tikz.js';
import { createGraphDoc, SERIES_TYPES } from './graph/model.js';
import { GraphEditor } from './graph/editor.js';
import { GraphInspector } from './graph/inspector.js';
import { generateGraph } from './graph/pgfplots.js';
import { createMathDoc, BLOCK_KINDS } from './math/model.js';
import { MathEditor } from './math/editor.js';
import { generateMath } from './math/latex.js';
import { OutputPane } from './output.js';
import { FIGURE_SAMPLES, GRAPH_SAMPLES } from './samples.js';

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

function initialState() {
  const saved = loadJSON(DOC_KEY);
  if (saved?.figure?.elements && saved?.graph?.series) return { figure: migrateFigure(saved.figure), graph: saved.graph, math: validMath(saved.math) ? saved.math : createMathDoc() };
  // 初回はサンプルを表示してできることが分かるようにする (数式は空から)
  return { figure: FIGURE_SAMPLES[0].build(), graph: GRAPH_SAMPLES[0].build(), math: createMathDoc() };
}

const ui = { mode: 'figure', leftWidth: 58, ...(loadJSON(UI_KEY) || {}) };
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
  onRequestFocus: (kind) => requestAnimationFrame(() => figureInspector.focus(kind)),
});
const figureInspector = new FigureInspector($('#figure-props'), store, figure);
const layers = new LayersPanel($('#figure-layers'), store, figure);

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
  const result = ui.mode === 'figure' ? generateFigure(store.state.figure, opts) : ui.mode === 'graph' ? generateGraph(store.state.graph, opts) : generateMath(store.state.math, opts);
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

const autosave = debounce(() => saveJSON(DOC_KEY, { figure: store.state.figure, graph: store.state.graph, math: store.state.math }), 400);
store.subscribe(() => {
  refresh();
  autosave();
});

/* ---------------- ヘッダー・ツールバー ---------------- */

function renderToolbar() {
  const bar = $('#toolbar');
  if (ui.mode === 'figure') {
    bar.replaceChildren(h('div', { class: 'tool-group' }, TOOL_GROUPS.map(toolGroupButton)));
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
 * 図モードのツールボタン. GeoGebra と同じく、関連するツールを 1 つのボタンにまとめ、
 * 押すと一覧 (中点・交点など) が開く. ボタンには最後に使ったツールを出す.
 */
const lastTool = {};
function toolGroupButton(group, gi) {
  const current = group.tools.includes(figure.tool) ? figure.tool : lastTool[gi] || group.tools[0];
  const t = TOOLS.find((x) => x.id === current);
  const many = group.tools.length > 1;
  const choose = (id) => {
    lastTool[gi] = id;
    figure.setTool(id);
    figure.svg.focus();
  };
  const btn = h('button', {
    type: 'button',
    class: `tool${group.tools.includes(figure.tool) ? ' active' : ''}${many ? ' has-more' : ''}`,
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
      const x = TOOLS.find((y) => y.id === id);
      return h(
        'button',
        {
          type: 'button',
          class: `menu-item tool-item${figure.tool === id ? ' active' : ''}`,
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
  ui.mode = mode;
  saveUi();
  document.body.dataset.mode = mode;
  for (const b of document.querySelectorAll('#mode-switch .seg-btn')) b.classList.toggle('active', b.dataset.mode === mode);
  renderToolbar();
  renderSamples();
  if (mode === 'figure') {
    figure.resize();
    figure.status();
    figureInspector.signature = null;
    output.setSelection([...figure.selection]);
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
  // 数式モードにはサンプルがない (ボタンごと隠す)
  if (ui.mode === 'math') return;
  const list = { figure: FIGURE_SAMPLES, graph: GRAPH_SAMPLES }[ui.mode];
  const title = { figure: '図のサンプル', graph: 'グラフのサンプル' }[ui.mode];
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
          if (ui.mode === 'figure') {
            figure.setSelection([]);
            requestAnimationFrame(() => figure.fit());
          } else graph.select(null);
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
  store.undo();
}

function redo() {
  store.redo();
}

function newDocument() {
  const name = { figure: '図', graph: 'グラフ', math: '数式' }[ui.mode];
  if (!confirm(`現在の${name}を消して新しく始めますか? (元に戻すで復元できます)`)) return;
  store.update((st) => {
    st[ui.mode] = { figure: createFigureDoc, graph: createGraphDoc, math: createMathDoc }[ui.mode]();
  });
  if (ui.mode === 'figure') figure.setSelection([]);
  else if (ui.mode === 'graph') graph.select(null);
  else math.select(null);
}

function saveFile() {
  const data = { app: 'picture-to-tikz', version: 1, mode: ui.mode, figure: store.state.figure, graph: store.state.graph, math: store.state.math };
  download('picture-to-tikz.json', JSON.stringify(data, null, 2), 'application/json');
}

function openFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (data.app !== 'picture-to-tikz' || !data.figure?.elements || !data.graph?.series) throw new Error('形式が違います');
      store.replace({ figure: migrateFigure(data.figure), graph: data.graph, math: validMath(data.math) ? data.math : createMathDoc() });
      figure.setSelection([]);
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
    h('button', { type: 'button', class: 'seg-btn', dataset: { mode: 'figure' }, onclick: () => setMode('figure') }, icon('figure'), '図'),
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
  $('#header-actions').replaceChildren(
    h('button', { type: 'button', id: 'btn-undo', class: 'btn ghost icon-only', title: '元に戻す (Ctrl+Z)', onclick: undo }, icon('undo')),
    h('button', { type: 'button', id: 'btn-redo', class: 'btn ghost icon-only', title: 'やり直す (Ctrl+Shift+Z / Ctrl+Y)', onclick: redo }, icon('redo')),
    h('span', { class: 'divider' }),
    h('div', { class: 'menu-anchor not-math' }, samplesBtn, h('div', { id: 'samples-menu', class: 'menu', hidden: true })),
    h('button', { type: 'button', class: 'btn ghost', title: '新しく始める', onclick: newDocument }, icon('file'), '新規'),
    h('button', { type: 'button', class: 'btn ghost', title: '保存したファイル (.json) を開く', onclick: () => fileInput.click() }, icon('open'), '開く'),
    h('button', { type: 'button', class: 'btn ghost', title: '作業内容を .json で保存 (再編集用)', onclick: saveFile }, icon('save'), '保存'),
    fileInput,
  );
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-anchor')) closeMenus();
  });
}

function buildCanvasControls() {
  const icon = (name) => h('span', { class: 'icon', innerHTML: ICONS[name] });
  $('#canvas-controls').replaceChildren(
    h('button', { type: 'button', class: 'icon-btn', title: '縮小', onclick: () => figure.zoomAt(1 / 1.25) }, icon('zoomOut')),
    h('button', { type: 'button', class: 'icon-btn', title: '100% に戻す', onclick: () => figure.resetZoom() }, '100%'),
    h('button', { type: 'button', class: 'icon-btn', title: '拡大', onclick: () => figure.zoomAt(1.25) }, icon('zoomIn')),
    h('button', { type: 'button', class: 'icon-btn', title: '全体を表示', onclick: () => figure.fit() }, icon('fit')),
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

/* ---------------- キーボード ---------------- */

function isTyping(e) {
  const t = e.target;
  return t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'MATH-FIELD'].includes(t.tagName));
}

document.addEventListener('keydown', (e) => {
  if (isTyping(e)) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && ui.mode === 'figure') figure.svg.focus();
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
  if (ui.mode === 'figure') {
    if (e.key === ' ') {
      figure.spaceDown = true;
      figure.svg.classList.add('panning');
      e.preventDefault();
      return;
    }
    if (figure.handleKey(e)) e.preventDefault();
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
    figure.spaceDown = false;
    figure.svg.classList.remove('panning');
  }
});

/* ---------------- 起動 ---------------- */

buildHeader();
buildCanvasControls();
setupResizer();
setMode(['graph', 'math'].includes(ui.mode) ? ui.mode : 'figure');
requestAnimationFrame(() => {
  if (ui.mode === 'figure') figure.fit();
});

// デバッグ・動作確認用
window.p2t = { store, figure, graph, math, output };
