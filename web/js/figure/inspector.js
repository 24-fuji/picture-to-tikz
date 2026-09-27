// 図モードのプロパティパネル (選択中の要素の編集) と文書の設定

import { h, fmt } from '../util.js';
import { Binder, row, section, numberField, textField, selectField, checkField, rangeField, colorField, button } from '../forms.js';
import { LINE_WIDTHS, DASHES, ARROWS, ARROW_HEADS, POSITIONS, TEXT_MODES, FONT_SIZES, labelToTeX, resolveTextMode } from '../tex.js';
import { typeLabel, category, angleGeometry } from './model.js';

const CATEGORY_LABELS = {
  shape: { text: '図形', cls: 'cat-shape' },
  'shape+label': { text: '図形 + ラベル', cls: 'cat-shape' },
  math: { text: '数式', cls: 'cat-math' },
  text: { text: 'テキスト', cls: 'cat-text' },
};

export function categoryChip(el) {
  const c = CATEGORY_LABELS[category(el)];
  return h('span', { class: `chip ${c.cls}` }, c.text);
}

const MODE_NAMES = { math: '数式', text: 'テキスト', raw: '書かれたまま' };

export class FigureInspector {
  constructor(container, store, editor) {
    this.container = container;
    this.store = store;
    this.editor = editor;
    this.binder = new Binder(store);
    this.signature = null;
    this.focusTargets = {};
  }

  /** 選択や構造が変わったら作り直し、そうでなければ値だけ更新 */
  update() {
    const sig = this.computeSignature();
    if (sig !== this.signature) {
      this.signature = sig;
      this.build();
    } else {
      this.binder.refresh();
    }
  }

  computeSignature() {
    const sel = this.editor.selectedElements();
    return JSON.stringify(
      sel.map((el) => [
        el.id,
        el.type,
        el.points?.length,
        el.closed,
        el.smooth,
        el.kind,
        !!el.style.stroke,
        !!el.style.fill,
        el.style.arrow !== 'none',
        el.locked,
      ]),
    );
  }

  focus(kind) {
    const input = this.focusTargets[kind] || this.focusTargets.label || this.focusTargets.text;
    if (input) {
      input.focus();
      input.select?.();
    }
  }

  build() {
    this.binder.reset();
    this.focusTargets = {};
    const sel = this.editor.selectedElements();
    let content;
    if (!sel.length) content = this.buildDocument();
    else if (sel.length === 1) content = this.buildSingle(sel[0]);
    else content = this.buildMultiple(sel);
    this.container.replaceChildren(...content);
  }

  /* ---------- 何も選択していないとき: 文書の設定 ---------- */

  buildDocument() {
    const b = this.binder;
    const S = (key) => ({ get: (st) => st.figure.settings[key], set: (st, v) => { st.figure.settings[key] = v; } });
    return [
      section(
        'キャンバス',
        row('グリッド間隔', selectField(b, { ...S('gridSize'), options: [0.1, 0.25, 0.5, 1].map((v) => ({ value: v, label: `${v} cm` })), set: (st, v) => { st.figure.settings.gridSize = Number(v); } })),
        row('', checkField(b, { ...S('snap'), label: 'グリッドに吸着' })),
        row('', checkField(b, { ...S('showGrid'), label: 'グリッドを表示' })),
        row('', checkField(b, { ...S('showAxes'), label: '座標軸と目盛りを表示' })),
      ),
      section(
        'TikZ 出力',
        row('拡大率 (scale)', numberField(b, { ...S('scale'), step: 0.1, min: 0.1 }), { hint: '座標だけを拡大縮小します (文字の大きさは変わりません)' }),
      ),
      section(
        '使い方',
        h(
          'ul',
          { class: 'tips' },
          h('li', null, '左のツールで図形を描き、クリックで選択するとここで色・線種・ラベルを編集できます'),
          h('li', null, '頂点や既存の点に自動で吸着します (Alt を押しながらで吸着なし)'),
          h('li', null, '文字は「自動判定」で数式 ($x^2$ など) か文章かを判定して出力します'),
          h('li', null, 'ホイールで拡大縮小、中ボタン / 右ボタン / Space + ドラッグで移動'),
          h('li', null, 'Ctrl+Z 元に戻す, Ctrl+D 複製, Delete 削除, [ ] で重なり順'),
        ),
      ),
    ];
  }

  /* ---------- 1 つ選択 ---------- */

  buildSingle(el) {
    const b = this.binder;
    const id = el.id;
    const E = (st) => st.figure.elements.find((x) => x.id === id);
    // f('x') → {get, set} (ドット区切りで入れ子のプロパティ)
    const f = (path, conv = (v) => v) => ({
      get: (st) => path.split('.').reduce((o, k) => o?.[k], E(st)),
      set: (st, v) => {
        const keys = path.split('.');
        const last = keys.pop();
        const obj = keys.reduce((o, k) => o?.[k], E(st));
        if (obj) obj[last] = conv(v);
      },
    });
    const xy = (path) =>
      h('span', { class: 'xy' }, 'x', numberField(b, { ...f(`${path}x`), step: 0.1 }), 'y', numberField(b, { ...f(`${path}y`), step: 0.1 }));

    const header = section(
      null,
      h('div', { class: 'el-header' }, h('strong', null, typeLabel(el)), categoryChip(el), el.locked ? h('span', { class: 'chip' }, 'ロック中') : null),
      row('名前', textField(b, { ...f('name'), placeholder: '(レイヤー一覧・コメントに表示)' })),
    );

    const parts = [header];
    const geo = [];
    const label = [];

    switch (el.type) {
      case 'point':
        geo.push(row('座標', xy('')));
        geo.push(row('大きさ', numberField(b, { ...f('size'), step: 0.5, min: 0.5 }), { hint: 'pt' }));
        geo.push(row('', checkField(b, { ...f('hollow'), label: '白抜き (○)' })));
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        label.push(row('位置', selectField(b, { ...f('labelPos'), options: POSITIONS })));
        break;
      case 'segment':
        geo.push(row('始点', xy('p1.')), row('終点', xy('p2.')));
        geo.push(row('長さ', this.derived((st) => { const e = E(st); return fmt(Math.hypot(e.p2.x - e.p1.x, e.p2.y - e.p1.y), 3); })));
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        label.push(row('位置', selectField(b, { ...f('labelPos'), options: [{ value: 'auto', label: '自動 (線の上側)' }, ...POSITIONS.slice(1)] })));
        label.push(row('', checkField(b, { ...f('sloped'), label: '線の傾きに沿わせる (sloped)' })));
        break;
      case 'polygon':
        geo.push(...this.polygonRows(el, E));
        break;
      case 'rect':
        geo.push(row('角 1', xy('p1.')), row('角 2', xy('p2.')));
        geo.push(row('角の丸み', numberField(b, { ...f('rounded'), step: 1, min: 0 }), { hint: 'pt (0 で角あり)' }));
        break;
      case 'circle':
        geo.push(row('中心', xy('c.')), row('半径', numberField(b, { ...f('r'), step: 0.1, min: 0.05 })));
        break;
      case 'ellipse':
        geo.push(row('中心', xy('c.')), row('横半径', numberField(b, { ...f('rx'), step: 0.1, min: 0.05 })), row('縦半径', numberField(b, { ...f('ry'), step: 0.1, min: 0.05 })));
        break;
      case 'angle':
        geo.push(row('種類', selectField(b, { ...f('kind'), options: [{ value: 'arc', label: '弧' }, { value: 'double', label: '二重の弧' }, { value: 'right', label: '直角マーク' }] })));
        geo.push(row('大きさ', numberField(b, { ...f('radius'), step: 0.05, min: 0.1 }), { hint: 'cm' }));
        geo.push(row('点 A', xy('a.')), row('頂点 O', xy('o.')), row('点 B', xy('b.')));
        geo.push(
          row(
            '角度',
            h(
              'span',
              { class: 'inline' },
              this.derived((st) => { const g = angleGeometry(E(st)); return `${fmt(g.end - g.start, 1)}°`; }),
              button('反対側', () => b.set((st) => { const e = E(st); [e.a, e.b] = [e.b, e.a]; }), { title: '弧を反対側 (外角側) に描く' }),
              button('ラベルに', () => b.set((st) => { const e = E(st); const g = angleGeometry(e); e.label = `${fmt(g.end - g.start, 1)}°`; e.labelMode = 'auto'; }), { title: '角度の値をラベルに設定' }),
            ),
          ),
        );
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        break;
      case 'text':
        label.push(...this.labelRows(f, 'text', 'mode', { title: '内容', focusKey: 'text' }));
        label.push(row('配置', selectField(b, { ...f('pos'), options: POSITIONS }), { hint: '座標から見た文字の位置' }));
        label.push(row('大きさ', selectField(b, { ...f('size'), options: FONT_SIZES.map((s) => ({ value: s.value, label: `\\${s.value} (${s.pt}pt)` })) })));
        label.push(row('回転', numberField(b, { ...f('rotate'), step: 15 }), { hint: '度 (反時計回り)' }));
        geo.push(row('座標', xy('')));
        break;
      default:
    }

    if (geo.length) parts.push(section('位置と形', ...geo));
    if (label.length) parts.push(section(el.type === 'text' ? '文字・数式' : 'ラベル (数字・記号)', ...label));
    parts.push(...this.styleSections([el], (fn) => (st, v) => { const e = E(st); if (e) fn(e, v); }, (fn) => (st) => { const e = E(st); return e ? fn(e) : undefined; }));
    parts.push(this.orderSection());
    return parts;
  }

  /** 計算で求まる値 (長さ・角度など) の表示 */
  derived(fn) {
    const out = h('output', { class: 'derived' });
    this.binder.add(out, () => {
      try {
        out.textContent = fn(this.store.state);
      } catch {
        out.textContent = '';
      }
    });
    return out;
  }

  /** ラベル入力欄 + 表記モード + 出力プレビュー */
  labelRows(f, textKey, modeKey, { title = 'ラベル', focusKey = 'label' } = {}) {
    const b = this.binder;
    const input = textField(b, { ...f(textKey), placeholder: '例: A, 3, x^2, \\theta, 60°, 日本語' });
    this.focusTargets[focusKey] = input;
    const preview = h('code', { class: 'tex-preview' });
    const kind = h('span', { class: 'chip' });
    b.add(preview, () => {
      const text = f(textKey).get(b.store.state) || '';
      const mode = f(modeKey).get(b.store.state);
      const tex = labelToTeX(text, mode);
      preview.textContent = tex || '(なし)';
      const m = text.trim() ? resolveTextMode(text, mode) : null;
      kind.textContent = m ? MODE_NAMES[m] : '—';
      kind.className = `chip ${m === 'text' ? 'cat-text' : m ? 'cat-math' : ''}`;
    });
    return [
      row(title, input),
      row('表記', selectField(b, { ...f(modeKey), options: TEXT_MODES }), { hint: '自動判定: 数字・変数・記号は数式、日本語や単語は文章' }),
      row('出力', h('span', { class: 'inline' }, kind, preview)),
    ];
  }

  polygonRows(el, E) {
    const b = this.binder;
    const rows = [];
    const n = el.points.length;
    rows.push(
      row(
        '',
        h(
          'span',
          { class: 'inline' },
          checkField(b, { get: (st) => E(st)?.closed, set: (st, v) => { E(st).closed = v; }, label: '閉じる' }),
          checkField(b, { get: (st) => E(st)?.smooth, set: (st, v) => { E(st).smooth = v; }, label: 'なめらか (smooth)' }),
        ),
      ),
    );
    const table = h('div', { class: 'vertex-table' }, h('div', { class: 'vt-head' }, h('span', null, '#'), h('span', null, 'x'), h('span', null, 'y'), h('span', null, '頂点ラベル'), h('span')));
    for (let i = 0; i < n; i++) {
      const input = textField(b, {
        get: (st) => E(st)?.vertexLabels[i] ?? '',
        set: (st, v) => { E(st).vertexLabels[i] = v; },
        placeholder: String.fromCharCode(65 + i),
        className: 'txt short',
      });
      if (i === 0) this.focusTargets.label = input;
      table.append(
        h(
          'div',
          { class: 'vt-row' },
          h('span', { class: 'vt-idx' }, i + 1),
          numberField(b, { get: (st) => E(st)?.points[i]?.x, set: (st, v) => { E(st).points[i].x = v; }, step: 0.1 }),
          numberField(b, { get: (st) => E(st)?.points[i]?.y, set: (st, v) => { E(st).points[i].y = v; }, step: 0.1 }),
          input,
          h('button', {
            type: 'button',
            class: 'icon-btn',
            title: 'この頂点を削除',
            disabled: n <= 2,
            onclick: () => b.set((st) => {
              const e = E(st);
              e.points.splice(i, 1);
              e.vertexLabels.splice(i, 1);
              e.edgeLabels.splice(i, 1);
            }),
          }, '×'),
        ),
      );
    }
    rows.push(table);
    rows.push(
      h(
        'div',
        { class: 'button-row' },
        button('+ 頂点を追加', () => b.set((st) => {
          const e = E(st);
          const last = e.points[e.points.length - 1];
          e.points.push({ x: last.x + 1, y: last.y });
        })),
        button('ABC… を自動で付ける', () => b.set((st) => {
          const e = E(st);
          e.vertexLabels = e.points.map((_, i) => String.fromCharCode(65 + i));
        })),
      ),
    );
    if (!el.smooth) {
      const edges = el.closed ? n : n - 1;
      const edgeRows = [];
      for (let i = 0; i < edges; i++) {
        const name = (st) => {
          const e = E(st);
          const la = e?.vertexLabels[i] || String(i + 1);
          const lb = e?.vertexLabels[(i + 1) % n] || String(((i + 1) % n) + 1);
          return `辺 ${la}${lb}`;
        };
        const lbl = h('span', { class: 'row-label' });
        b.add(lbl, () => { lbl.textContent = name(b.store.state); });
        edgeRows.push(
          h('div', { class: 'row' }, lbl, h('span', { class: 'row-control' }, textField(b, {
            get: (st) => E(st)?.edgeLabels[i] ?? '',
            set: (st, v) => { E(st).edgeLabels[i] = v; },
            placeholder: '例: 3, a, 2\\sqrt{3}',
          }))),
        );
      }
      rows.push(h('h4', null, '辺のラベル (長さなど)'), ...edgeRows);
    }
    rows.push(row('表記', selectField(b, { get: (st) => E(st)?.labelMode, set: (st, v) => { E(st).labelMode = v; }, options: TEXT_MODES })));
    return rows;
  }

  /** 線と塗りの設定 (複数選択時は全要素に適用) */
  styleSections(els, setter, getter) {
    const b = this.binder;
    const st = (key) => ({ get: getter((e) => e.style[key]), set: setter((e, v) => { e.style[key] = v; }) });
    const types = new Set(els.map((e) => e.type));
    const colorOnly = [...types].every((t) => t === 'point' || t === 'text');
    const hasArrow = els.some((e) => e.type === 'segment' || (e.type === 'polygon' && !e.closed) || (e.type === 'angle' && e.kind !== 'right'));
    const fillable = els.some((e) => ['rect', 'circle', 'ellipse', 'angle'].includes(e.type) || (e.type === 'polygon' && e.closed));
    const sections = [];

    if (colorOnly) {
      sections.push(section('色', row('色', colorField(b, st('stroke')))));
      return sections;
    }
    const strokeRows = [
      row('色', colorField(b, { ...st('stroke'), allowNone: fillable, noneLabel: '線なし' })),
      row('濃さ', rangeField(b, { ...st('strokeTint'), min: 10, max: 100, step: 10, format: (v) => `${v}%` })),
      row('太さ', selectField(b, { ...st('width'), options: LINE_WIDTHS })),
      row('線種', selectField(b, { ...st('dash'), options: DASHES })),
    ];
    if (hasArrow) {
      strokeRows.push(row('矢印', selectField(b, { ...st('arrow'), options: ARROWS })));
      if (els.some((e) => e.style.arrow !== 'none')) strokeRows.push(row('矢じり', selectField(b, { ...st('arrowHead'), options: ARROW_HEADS })));
    }
    sections.push(section('線', ...strokeRows));
    if (fillable) {
      const fillRows = [row('色', colorField(b, { ...st('fill'), allowNone: true, noneLabel: '塗りなし' }))];
      if (els.some((e) => e.style.fill)) {
        fillRows.push(
          row('濃さ', rangeField(b, { ...st('fillTint'), min: 5, max: 100, step: 5, format: (v) => `${v}%` }), { hint: 'blue!30 のような白との混色' }),
          row('不透明度', rangeField(b, { ...st('fillOpacity'), min: 0.1, max: 1, step: 0.05, format: (v) => v.toFixed(2) })),
        );
      }
      sections.push(section('塗り', ...fillRows));
    }
    return sections;
  }

  buildMultiple(els) {
    const ids = new Set(els.map((e) => e.id));
    const setter = (fn) => (st, v) => st.figure.elements.forEach((e) => ids.has(e.id) && fn(e, v));
    const getter = (fn) => (st) => {
      const e = st.figure.elements.find((x) => ids.has(x.id));
      return e ? fn(e) : undefined;
    };
    return [
      section(null, h('div', { class: 'el-header' }, h('strong', null, `${els.length} 個を選択中`)), h('p', { class: 'muted' }, '線や塗りの変更は選択中のすべてに適用されます')),
      ...this.styleSections(els, setter, getter),
      this.orderSection(),
    ];
  }

  orderSection() {
    const ed = this.editor;
    return section(
      '重なり順・操作',
      h(
        'div',
        { class: 'button-row' },
        button('最前面', () => ed.reorder('front'), { title: 'Shift+]' }),
        button('前面へ', () => ed.reorder('forward'), { title: ']' }),
        button('背面へ', () => ed.reorder('backward'), { title: '[' }),
        button('最背面', () => ed.reorder('back'), { title: 'Shift+[' }),
      ),
      h(
        'div',
        { class: 'button-row' },
        button('複製', () => { ed.copy(); ed.paste(); }, { title: 'Ctrl+D' }),
        button('削除', () => ed.deleteSelection(), { title: 'Delete', kind: 'danger' }),
      ),
    );
  }
}
