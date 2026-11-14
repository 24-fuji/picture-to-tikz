// 右側のペイン: TikZ コードの表示 (コピー・保存) と、ローカル TeX でコンパイルしたプレビュー

import { h, debounce, copyText, download, toast } from './util.js';
import { ICONS } from './icons.js';

const PREF_KEY = 'picture-to-tikz:output';

function loadPrefs() {
  const defaults = { view: 'code', standalone: true, comments: true, auto: true, engine: 'auto', zoom: 'fit' };
  try {
    const prefs = { ...defaults, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') };
    // 以前の「両方」表示はプレビューにする
    if (!['code', 'preview'].includes(prefs.view)) prefs.view = 'preview';
    return prefs;
  } catch {
    return defaults;
  }
}

const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** TeX の簡易シンタックスハイライト (1 行分) */
export function highlightTeX(line) {
  let out = '';
  let i = 0;
  let math = false;
  let buf = '';
  const flush = () => {
    if (buf) out += math ? `<span class="t-math">${escapeHtml(buf)}</span>` : escapeHtml(buf);
    buf = '';
  };
  while (i < line.length) {
    const ch = line[i];
    if (ch === '%') {
      flush();
      out += `<span class="t-comment">${escapeHtml(line.slice(i))}</span>`;
      return out;
    }
    if (ch === '\\') {
      const m = /^\\([A-Za-z@]+|.)/.exec(line.slice(i));
      flush();
      const cls = /^\\(begin|end|documentclass|usepackage|usetikzlibrary|pgfplotsset|definecolor)$/.test(m[0]) ? 't-kw' : 't-cmd';
      out += `<span class="${math ? 't-math ' : ''}${cls}">${escapeHtml(m[0])}</span>`;
      i += m[0].length;
      continue;
    }
    if (ch === '$') {
      flush();
      out += '<span class="t-math">$</span>';
      math = !math;
      i++;
      continue;
    }
    if (!math && /[[\]{}]/.test(ch)) {
      flush();
      out += `<span class="t-brace">${ch}</span>`;
      i++;
      continue;
    }
    if (!math && /[0-9]/.test(ch) && !/[A-Za-z]/.test(line[i - 1] || '')) {
      const m = /^[0-9]*\.?[0-9]+/.exec(line.slice(i));
      flush();
      out += `<span class="t-num">${m[0]}</span>`;
      i += m[0].length;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

export class OutputPane {
  constructor(container, { onOptionsChange, onPickElement } = {}) {
    this.container = container;
    this.onOptionsChange = onOptionsChange || (() => {});
    this.onPickElement = onPickElement || (() => {});
    this.prefs = loadPrefs();
    this.result = null;
    this.selection = new Set();
    this.compileSeq = 0;
    this.lastCompiled = null;
    this.server = { checked: false, engines: [] };
    this.running = false;
    this.pending = false;
    this.lastPdf = null;
    this.lastSvg = null;
    this.build();
    this.scheduleCompile = debounce(() => this.compile(), 900);
    this.checkServer();
  }

  savePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(this.prefs));
    } catch {
      // 保存できなくても動作には影響しない
    }
  }

  get options() {
    return { standalone: this.prefs.standalone, comments: this.prefs.comments };
  }

  /* ---------------- DOM ---------------- */

  build() {
    const tab = (view, label, icon) =>
      h('button', { type: 'button', class: 'tab', dataset: { view }, onclick: () => this.setView(view) }, h('span', { class: 'icon', innerHTML: ICONS[icon] }), label);

    this.tabs = h('div', { class: 'tabs', role: 'tablist' }, tab('code', 'TikZ コード', 'code'), tab('preview', 'プレビュー', 'image'));

    // コード
    const seg = (key, value, label) =>
      h('button', {
        type: 'button',
        class: 'seg-btn',
        dataset: { key, value: String(value) },
        onclick: () => {
          this.prefs[key] = value;
          this.savePrefs();
          this.syncControls();
          this.onOptionsChange();
        },
      }, label);
    this.copyBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => this.copy(), title: 'コードをクリップボードにコピー' }, h('span', { class: 'icon', innerHTML: ICONS.copy }), 'コピー');
    this.commentsBox = h('input', {
      type: 'checkbox',
      onchange: () => {
        this.prefs.comments = this.commentsBox.checked;
        this.savePrefs();
        this.onOptionsChange();
      },
    });
    const codeBar = h(
      'div',
      { class: 'bar' },
      h('div', { class: 'seg', title: 'コピーする範囲' }, seg('standalone', true, '文書全体'), seg('standalone', false, 'tikzpicture のみ')),
      h('label', { class: 'check' }, this.commentsBox, h('span', null, 'コメント')),
      h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn', title: '.tex ファイルとして保存', onclick: () => this.downloadTex() }, h('span', { class: 'icon', innerHTML: ICONS.download }), '.tex'),
      this.copyBtn,
    );
    this.codeEl = h('div', { class: 'code', tabindex: 0 });
    this.codeNote = h('div', { class: 'code-note' });
    this.codePanel = h('div', { class: 'out-panel code-panel' }, codeBar, this.codeEl, this.codeNote);
    this.scopeBodyBtn = codeBar.querySelector('.seg-btn[data-value="false"]');
    this.codeTabLabel = this.tabs.querySelector('.tab[data-view="code"]');

    // プレビュー
    this.autoBox = h('input', {
      type: 'checkbox',
      onchange: () => {
        this.prefs.auto = this.autoBox.checked;
        this.savePrefs();
        if (this.prefs.auto) this.scheduleCompile();
      },
    });
    this.engineSel = h(
      'select',
      {
        title: '自動: ローカルの TeX があれば使い、なければブラウザ内の TeX を使う (日本語を含むときは LuaLaTeX)',
        onchange: () => {
          this.prefs.engine = this.engineSel.value;
          this.savePrefs();
          this.compile();
        },
      },
      h('option', { value: 'auto' }, '自動'),
      h('option', { value: 'browser' }, 'ブラウザ内 (軽量・日本語なし)'),
      h('option', { value: 'browser-lua' }, 'ブラウザ内 LuaLaTeX (日本語対応)'),
      h('option', { value: 'pdflatex' }, 'pdfLaTeX'),
      h('option', { value: 'lualatex' }, 'LuaLaTeX'),
    );
    this.zoomSel = h(
      'select',
      {
        title: '表示倍率',
        onchange: () => {
          this.prefs.zoom = this.zoomSel.value;
          this.savePrefs();
          this.applyZoom();
        },
      },
      h('option', { value: 'fit' }, '全体'),
      h('option', { value: '1' }, '100%'),
      h('option', { value: '2' }, '200%'),
      h('option', { value: '3' }, '300%'),
    );
    this.compileBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => this.compile(true) }, h('span', { class: 'icon', innerHTML: ICONS.play }), 'コンパイル');
    this.pdfBtn = h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => this.downloadPdf(), title: 'PDF を保存' }, 'PDF');
    this.svgBtn = h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => this.downloadSvg(), title: 'SVG を保存' }, 'SVG');
    this.pngBtn = h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => this.downloadPng(), title: 'PNG を保存 (3 倍の解像度)' }, 'PNG');
    const previewBar = h(
      'div',
      { class: 'bar' },
      this.compileBtn,
      h('label', { class: 'check', title: '変更のたびに自動でコンパイル' }, this.autoBox, h('span', null, '自動')),
      this.engineSel,
      h('span', { class: 'spacer' }),
      this.zoomSel,
      this.pdfBtn,
      this.svgBtn,
      this.pngBtn,
    );
    this.statusEl = h('div', { class: 'preview-status' });
    this.previewImg = h('img', { class: 'preview-img', alt: 'コンパイル結果' });
    this.previewStage = h('div', { class: 'preview-stage' }, this.previewImg);
    this.errorEl = h('div', { class: 'preview-errors' });
    this.previewPanel = h('div', { class: 'out-panel preview-panel' }, previewBar, this.statusEl, this.previewStage, this.errorEl);

    this.body = h('div', { class: 'out-body' }, this.codePanel, this.previewPanel);
    this.container.replaceChildren(h('div', { class: 'out-head' }, this.tabs), this.body);
    this.syncControls();
  }

  syncControls() {
    for (const b of this.tabs.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.view === this.prefs.view);
    for (const b of this.codePanel.querySelectorAll('.seg-btn')) b.classList.toggle('active', String(this.prefs[b.dataset.key]) === b.dataset.value);
    this.commentsBox.checked = this.prefs.comments;
    this.autoBox.checked = this.prefs.auto;
    this.engineSel.value = this.prefs.engine;
    this.zoomSel.value = this.prefs.zoom;
    this.body.dataset.view = this.prefs.view;
  }

  setView(view) {
    this.prefs.view = view;
    this.savePrefs();
    this.syncControls();
    if (view !== 'code' && this.result && this.lastCompiled !== this.key()) this.compile();
  }

  /* ---------------- コード ---------------- */

  setResult(result) {
    this.result = result;
    // 数式モードでは「LaTeX コード」「本文のみ」と表示する
    this.scopeBodyBtn.textContent = result.bodyLabel || 'tikzpicture のみ';
    this.codeTabLabel.lastChild.textContent = result.codeLabel || 'TikZ コード';
    this.renderCode();
    const stale = this.lastCompiled !== null && this.lastCompiled !== this.key();
    this.previewStage.classList.toggle('stale', stale);
    if (this.prefs.auto && this.prefs.view !== 'code' && this.lastCompiled !== this.key()) this.scheduleCompile();
    else if (stale) this.setStatus('図が変更されました。「コンパイル」で更新します', 'muted');
  }

  setSelection(ids) {
    this.selection = new Set(ids);
    this.renderCode(true);
  }

  renderCode(scroll = false) {
    if (!this.result) return;
    const lines = this.result.code.replace(/\n$/, '').split('\n');
    const mark = new Map();
    for (const r of this.result.ranges || []) {
      for (let n = r.start; n <= r.end; n++) mark.set(n, r.id);
    }
    const frag = document.createDocumentFragment();
    let firstSel = null;
    lines.forEach((line, i) => {
      const n = i + 1;
      const id = mark.get(n);
      const selected = id && this.selection.has(id);
      const el = h('div', { class: `ln${selected ? ' sel' : ''}${id ? ' pickable' : ''}`, dataset: id ? { id } : {} }, h('span', { class: 'ln-no' }, n), h('span', { class: 'ln-text', innerHTML: highlightTeX(line) || ' ' }));
      if (id) el.addEventListener('click', () => this.onPickElement(id));
      if (selected && !firstSel) firstSel = el;
      frag.append(el);
    });
    this.codeEl.replaceChildren(frag);
    if (scroll && firstSel) firstSel.scrollIntoView({ block: 'nearest' });

    const notes = [];
    if (this.result.needsLua) notes.push('日本語を含むため LuaLaTeX (luatexja) でコンパイルしてください。');
    if (!this.prefs.standalone) notes.push('先頭のコメントにある \\usepackage などを、使う文書のプリアンブルに追加してください。');
    this.codeNote.replaceChildren(...notes.map((t) => h('p', null, t)));
    this.codeNote.hidden = !notes.length;
  }

  async copy() {
    if (!this.result) return;
    const ok = await copyText(this.result.code);
    if (ok) {
      this.copyBtn.classList.add('done');
      this.copyBtn.lastChild.textContent = 'コピーしました';
      setTimeout(() => {
        this.copyBtn.classList.remove('done');
        this.copyBtn.lastChild.textContent = 'コピー';
      }, 1500);
    } else {
      toast('コピーできませんでした', 'error');
    }
  }

  downloadTex() {
    // 表示中のコード (文書全体 / tikzpicture のみ) をそのまま保存する
    if (this.result) download(`${this.result.baseName || 'figure'}.tex`, this.result.code, 'text/x-tex');
  }

  /* ---------------- プレビュー ---------------- */

  key() {
    return this.result ? `${this.resolveEngine()}\n${this.result.compileSource}` : null;
  }

  /**
   * 実際に使うコンパイル方法.
   * ローカルサーバ (python3 server.py) と TeX があればそれを使う. なければブラウザ内で、
   * 日本語を含むときは LuaLaTeX (初回の読み込みが大きい)、それ以外は軽い TikZJax を使う.
   */
  resolveEngine() {
    const e = this.prefs.engine;
    if (e === 'browser' || e === 'browser-lua') return e;
    if (this.server.engines.length) {
      if (e === 'auto') return 'server:auto';
      if (this.server.engines.includes(e)) return `server:${e}`;
    }
    return this.result?.needsLua ? 'browser-lua' : 'browser';
  }

  async checkServer() {
    let engines = [];
    // GitHub Pages には API が無いので問い合わせない
    if (!location.hostname.endsWith('.github.io')) try {
      // GitHub Pages など静的ホスティングでは api が無いので 404 になる
      const res = await fetch(new URL('api/status', location.href));
      if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
        const data = await res.json();
        engines = Object.entries(data.engines || {}).filter(([, ok]) => ok).map(([name]) => name);
      }
    } catch {
      // サーバなし
    }
    this.server = { checked: true, engines };
    for (const opt of this.engineSel.options) {
      if (opt.value === 'pdflatex' || opt.value === 'lualatex') {
        opt.disabled = !engines.includes(opt.value);
        opt.textContent = `${opt.value === 'pdflatex' ? 'pdfLaTeX' : 'LuaLaTeX'}${engines.includes(opt.value) ? '' : ' (ローカルのみ)'}`;
      }
    }
    if ((this.prefs.engine === 'pdflatex' || this.prefs.engine === 'lualatex') && !engines.includes(this.prefs.engine)) {
      this.prefs.engine = 'auto';
      this.syncControls();
    }
    this.setStatus(
      engines.length
        ? `ローカルの TeX (${engines.join(', ')}) でコンパイルします`
        : 'ブラウザ内の TeX でコンパイルします。日本語を含むときは LuaLaTeX を使い、初回は約 140MB を読み込みます (2 回目からはすぐ)',
      'muted',
    );
    if (this.prefs.view !== 'code' && this.result) this.compile();
  }

  setStatus(text, kind = '') {
    this.statusEl.textContent = text;
    this.statusEl.className = `preview-status ${kind}`;
  }

  async compileWithServer(engine, source) {
    try {
      const res = await fetch(new URL('api/compile', location.href), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, engine }),
      });
      return await res.json();
    } catch (err) {
      return { ok: false, message: `サーバとの通信に失敗しました: ${err.message}` };
    }
  }

  async compileInBrowser(source) {
    try {
      const { compileInBrowser, standaloneSvg } = await import('./browser-tex.js');
      const data = await compileInBrowser(source);
      // 表示・保存用にフォントを埋め込んだ単体の SVG にする
      if (data.ok) data.svg = await standaloneSvg(data.svg);
      return data;
    } catch (err) {
      return { ok: false, engine: 'ブラウザ内 TeX', message: err.message };
    }
  }

  /** ブラウザ内 LuaLaTeX (日本語対応). PDF を作り、プレビュー用に画像にする */
  async compileInBrowserLua(source) {
    try {
      const { compileLuaLaTeX, pdfToPng } = await import('./browser-lualatex.js');
      const data = await compileLuaLaTeX(source, (ratio) => {
        this.setStatus(`ブラウザ内 LuaLaTeX を準備中… TeX Live を読み込んでいます (${Math.round(ratio * 100)}%)`, 'busy');
      });
      if (data.ok) data.png = URL.createObjectURL(await pdfToPng(data.pdf, 2));
      return data;
    } catch (err) {
      return { ok: false, engine: 'ブラウザ内 LuaLaTeX', message: err.message };
    }
  }

  async compile(force = false) {
    if (!this.result || !this.server.checked) return;
    const key = this.key();
    // 始めた時点の文書とエンジンでコンパイルする (読み込みを待つ間に図が変わっても、組み合わせがずれないように)
    const source = this.result.compileSource;
    if (!force && key === this.lastCompiled) return;
    this.scheduleCompile.cancel?.();
    // 実行中なら終わってからもう一度 (ブラウザ内 TeX は 1 つずつしか動かせない)
    if (this.running) {
      this.pending = true;
      return;
    }
    this.running = true;
    this.compileBtn.disabled = true;
    this.previewStage.classList.add('busy');
    const engine = this.resolveEngine();
    this.setStatus({ browser: 'ブラウザ内の TeX でコンパイル中…', 'browser-lua': 'ブラウザ内 LuaLaTeX でコンパイル中…' }[engine] || 'コンパイル中…', 'busy');
    const started = performance.now();
    const data = engine === 'browser' ? await this.compileInBrowser(source) : engine === 'browser-lua' ? await this.compileInBrowserLua(source) : await this.compileWithServer(engine.slice(7), source);
    this.running = false;
    this.compileBtn.disabled = false;
    this.previewStage.classList.remove('busy');
    this.lastCompiled = key;
    this.previewStage.classList.toggle('stale', key !== this.key());

    if (data.ok) {
      // PDF はサーバからは base64、ブラウザ内 LuaLaTeX からはバイト列で届く
      this.lastPdf = typeof data.pdf === 'string' ? Uint8Array.from(atob(data.pdf), (c) => c.charCodeAt(0)) : data.pdf || null;
      this.lastSvg = data.svg || null;
      if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = data.svg ? URL.createObjectURL(new Blob([data.svg], { type: 'image/svg+xml' })) : data.png;
      this.previewImg.src = this.previewUrl;
      this.previewStage.classList.add('has-image');
      this.pdfBtn.disabled = !this.lastPdf;
      this.pdfBtn.title = this.lastPdf ? 'PDF を保存' : 'PDF はローカルの TeX かブラウザ内 LuaLaTeX を使うときに保存できます';
      this.svgBtn.disabled = !this.lastSvg;
      this.svgBtn.title = this.lastSvg ? 'SVG を保存' : 'SVG は軽量のブラウザ内 TeX かローカルの TeX を使うときに保存できます';
      this.pngBtn.disabled = !this.lastSvg && !this.lastPdf;
      this.errorEl.replaceChildren();
      const ms = data.cached ? 'キャッシュ' : `${Math.round(data.ms ?? performance.now() - started)} ms`;
      this.setStatus(`✓ ${data.engine} でコンパイルしました (${ms})`, 'ok');
      this.applyZoom();
    } else {
      this.setStatus(`✗ ${data.message || 'コンパイルに失敗しました'}${data.engine && !data.hint ? ` (${data.engine})` : ''}`, 'error');
      this.showErrors(data, source);
    }
    if (this.pending) {
      this.pending = false;
      if (this.prefs.auto && this.lastCompiled !== this.key()) this.compile();
    }
  }

  showErrors(data, source) {
    const src = source.split('\n');
    const items = (data.errors || []).map((e) =>
      h(
        'li',
        null,
        h('div', { class: 'err-msg' }, e.line ? `${e.line} 行目: ` : '', e.message),
        e.line && src[e.line - 1] !== undefined ? h('pre', { class: 'err-src' }, src[e.line - 1]) : null,
      ),
    );
    const parts = [
      data.hint ? h('div', { class: 'notice' }, h('p', null, data.hint)) : null,
      items.length ? h('ul', { class: 'err-list' }, items) : null,
      data.log ? h('details', null, h('summary', null, 'ログを表示'), h('pre', { class: 'log' }, data.log)) : null,
    ];
    this.errorEl.replaceChildren(...parts.filter(Boolean));
  }

  applyZoom() {
    const z = this.prefs.zoom;
    const img = this.previewImg;
    if (z === 'fit') {
      img.style.width = '';
      img.style.maxWidth = '100%';
      img.style.maxHeight = '100%';
      this.previewStage.classList.add('fit');
    } else {
      this.previewStage.classList.remove('fit');
      img.style.maxWidth = 'none';
      img.style.maxHeight = 'none';
      const apply = () => {
        img.style.width = `${img.naturalWidth * Number(z)}px`;
      };
      if (img.complete) apply();
      else img.addEventListener('load', apply, { once: true });
    }
  }

  downloadPdf() {
    if (this.lastPdf) download(`${this.result?.baseName || 'figure'}.pdf`, new Blob([this.lastPdf], { type: 'application/pdf' }));
  }

  downloadSvg() {
    if (this.lastSvg) download(`${this.result?.baseName || 'figure'}.svg`, this.lastSvg, 'image/svg+xml');
  }

  async downloadPng() {
    if (!this.lastSvg && !this.lastPdf) return;
    try {
      let png;
      if (this.lastSvg) png = await (await import('./browser-tex.js')).svgToPng(this.lastSvg);
      // PDF しかないとき (ブラウザ内 LuaLaTeX) は PDF.js で 3 倍の解像度にする
      else png = await (await import('./browser-lualatex.js')).pdfToPng(this.lastPdf, 3);
      download(`${this.result?.baseName || 'figure'}.png`, png);
    } catch (err) {
      toast(`PNG に変換できませんでした: ${err.message}`, 'error');
    }
  }
}
