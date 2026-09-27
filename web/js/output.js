// 右側のペイン: TikZ コードの表示 (コピー・保存) と、ローカル TeX でコンパイルしたプレビュー

import { h, debounce, copyText, download, toast } from './util.js';
import { ICONS } from './icons.js';

const PREF_KEY = 'picture-to-tikz:output';

function loadPrefs() {
  const defaults = { view: 'code', standalone: true, comments: true, auto: true, engine: 'auto', zoom: 'fit' };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') };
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
    this.status = { engines: {}, available: null };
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

    this.tabs = h('div', { class: 'tabs', role: 'tablist' }, tab('code', 'TikZ コード', 'code'), tab('preview', 'プレビュー', 'image'), tab('split', '両方', 'split'));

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
        title: 'TeX エンジン',
        onchange: () => {
          this.prefs.engine = this.engineSel.value;
          this.savePrefs();
          this.compile();
        },
      },
      h('option', { value: 'auto' }, '自動'),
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
    if (this.result) download('figure.tex', this.result.code, 'text/x-tex');
  }

  /* ---------------- プレビュー ---------------- */

  key() {
    return this.result ? `${this.prefs.engine}\n${this.result.compileSource}` : null;
  }

  async checkServer() {
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      const engines = Object.entries(data.engines || {}).filter(([, ok]) => ok).map(([name]) => name);
      this.status = { available: engines.length > 0, engines };
      for (const opt of this.engineSel.options) {
        if (opt.value !== 'auto') opt.disabled = !engines.includes(opt.value);
      }
      if (!engines.length) this.showNoTeX();
      else this.setStatus(`利用可能: ${engines.join(', ')}`, 'muted');
    } catch {
      this.status = { available: false, engines: [] };
      this.showNoTeX(true);
    }
    if (this.status.available && this.prefs.view !== 'code' && this.result) this.compile();
  }

  showNoTeX(noServer = false) {
    this.compileBtn.disabled = true;
    this.setStatus(noServer ? 'プレビュー用のローカルサーバに接続できません' : 'TeX (pdflatex / lualatex) が見つかりません', 'error');
    this.errorEl.replaceChildren(
      h(
        'div',
        { class: 'notice' },
        h('p', null, 'プレビューにはローカルの TeX 環境が必要です (コードの生成・コピーは TeX なしで使えます)。'),
        h('ul', null,
          h('li', null, 'TeX Live などを入れてから ', h('code', null, 'python3 server.py'), ' で起動する'),
          h('li', null, 'または Docker で TeX 込みで起動: ', h('code', null, 'docker compose up --build'))),
      ),
    );
  }

  setStatus(text, kind = '') {
    this.statusEl.textContent = text;
    this.statusEl.className = `preview-status ${kind}`;
  }

  async compile(force = false) {
    if (!this.result || !this.status.available) return;
    const key = this.key();
    if (!force && key === this.lastCompiled) return;
    this.scheduleCompile.cancel?.();
    const seq = ++this.compileSeq;
    this.compileBtn.disabled = true;
    this.previewStage.classList.add('busy');
    this.setStatus('コンパイル中…', 'busy');
    const started = performance.now();
    let data;
    try {
      const res = await fetch('/api/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: this.result.compileSource, engine: this.prefs.engine }),
      });
      data = await res.json();
    } catch (err) {
      data = { ok: false, message: `サーバとの通信に失敗しました: ${err.message}` };
    }
    if (seq !== this.compileSeq) return; // 古い結果は捨てる
    this.compileBtn.disabled = false;
    this.previewStage.classList.remove('busy');
    this.lastCompiled = key;
    this.previewStage.classList.toggle('stale', key !== this.key());

    if (data.ok) {
      this.lastPdf = data.pdf;
      this.lastSvg = data.svg;
      if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = data.svg ? URL.createObjectURL(new Blob([data.svg], { type: 'image/svg+xml' })) : data.png;
      this.previewImg.src = this.previewUrl;
      this.previewStage.classList.add('has-image');
      this.pdfBtn.disabled = !data.pdf;
      this.svgBtn.disabled = !data.svg;
      this.errorEl.replaceChildren();
      const ms = data.cached ? 'キャッシュ' : `${Math.round(data.ms ?? performance.now() - started)} ms`;
      this.setStatus(`✓ ${data.engine} でコンパイルしました (${ms})`, 'ok');
      this.applyZoom();
    } else {
      this.setStatus(`✗ ${data.message || 'コンパイルに失敗しました'}${data.engine ? ` (${data.engine})` : ''}`, 'error');
      this.showErrors(data);
    }
  }

  showErrors(data) {
    const src = this.result.compileSource.split('\n');
    const items = (data.errors || []).map((e) =>
      h(
        'li',
        null,
        h('div', { class: 'err-msg' }, e.line ? `${e.line} 行目: ` : '', e.message),
        e.line && src[e.line - 1] !== undefined ? h('pre', { class: 'err-src' }, src[e.line - 1]) : null,
      ),
    );
    this.errorEl.replaceChildren(
      items.length ? h('ul', { class: 'err-list' }, items) : null,
      data.log ? h('details', null, h('summary', null, 'ログを表示'), h('pre', { class: 'log' }, data.log)) : null,
    );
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
    if (!this.lastPdf) return;
    const bytes = Uint8Array.from(atob(this.lastPdf), (c) => c.charCodeAt(0));
    download('figure.pdf', new Blob([bytes], { type: 'application/pdf' }));
  }

  downloadSvg() {
    if (this.lastSvg) download('figure.svg', this.lastSvg, 'image/svg+xml');
  }
}
