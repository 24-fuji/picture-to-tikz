// 図モードのプロパティパネル (選択中の要素の編集) と文書の設定

import { h, fmt } from '../util.js';
import { Binder, row, section, numberField, textField, selectField, checkField, rangeField, colorField, button } from '../forms.js';
import { LINE_WIDTHS, DASHES, ARROWS, ARROW_HEADS, POSITIONS, TEXT_MODES, FONT_SIZES, labelToTeX, resolveTextMode } from '../tex.js';
import { typeLabel, category, angleGeometry, displayName, pointName, resolveFigure, nextPointLabel } from './model.js';

const AUTO_POS = { value: 'auto', label: '自動 (図形の外側)' };

/** GeoGebra の代数ビューのような、図形の決め方の説明 */
export function describe(el, doc) {
  const name = (id) => {
    const x = doc.elements.find((e) => e.id === id);
    if (!x) return '?';
    return x.type === 'point' ? pointName(doc, id) || '点' : displayName(x, doc);
  };
  const pts = (...ids) => ids.map(name).join(', ');
  const d = el.def || {};
  switch (el.type) {
    case 'point':
      return {
        free: '自由な点 (ドラッグで動かせます)',
        on: `「${name(d.obj)}」の上の点 (図形に沿って動きます)`,
        mid: `${pts(d.a, d.b)} の中点`,
        intersect: `「${name(d.o1)}」と「${name(d.o2)}」の交点`,
        regular: `正多角形の頂点 (${pts(d.a, d.b)} から決まります)`,
      }[d.kind];
    case 'segment':
      return `${pts(el.a, el.b)} を結ぶ`;
    case 'line':
      return {
        through: `${pts(d.a, d.b)} を通る`,
        ray: `${name(d.a)} から ${name(d.b)} の向きへ`,
        perp: `${name(d.p)} を通り「${name(d.ref)}」に垂直`,
        parallel: `${name(d.p)} を通り「${name(d.ref)}」に平行`,
        bisector: `${pts(d.a, d.b)} の垂直二等分線`,
        anglebisector: `∠${name(d.a)}${name(d.o)}${name(d.b)} の二等分線`,
        tangent: `${name(d.p)} から「${name(d.circle)}」への接線`,
      }[d.kind];
    case 'circle':
      return { center: `中心 ${name(d.c)}、${name(d.p)} を通る`, three: `${pts(d.a, d.b, d.c)} を通る`, radius: `中心 ${name(d.c)}` }[d.kind];
    case 'polygon':
      return `頂点 ${pts(...el.points)}`;
    case 'rect':
      return `対角 ${pts(el.a, el.b)}`;
    case 'ellipse':
      return `中心 ${name(el.c)}`;
    case 'angle':
      return `∠${name(el.a)}${name(el.o)}${name(el.b)}`;
    default:
      return '';
  }
}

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
        el.dot,
        el.def?.kind,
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
        '作図',
        row('', checkField(b, { get: (st) => st.figure.settings.autoLabel !== false, set: (st, v) => { st.figure.settings.autoLabel = v; }, label: '新しい点に A, B, C… と名前を付ける' })),
      ),
      section(
        'キャンバス',
        row('', checkField(b, { ...S('showGrid'), label: 'グリッドを表示' })),
        row('', checkField(b, { ...S('snap'), label: 'グリッドに吸着' })),
        row('グリッド間隔', selectField(b, { ...S('gridSize'), options: [0.1, 0.25, 0.5, 1].map((v) => ({ value: v, label: `${v} cm` })), set: (st, v) => { st.figure.settings.gridSize = Number(v); } })),
        row('', checkField(b, { ...S('showAxes'), label: '座標軸を表示' })),
      ),
      section(
        'TikZ 出力',
        row('拡大率 (scale)', numberField(b, { ...S('scale'), step: 0.1, min: 0.1 }), { hint: '図の大きさだけを拡大縮小します (文字の大きさは変わりません)' }),
      ),
      section(
        '使い方',
        h(
          'ul',
          { class: 'tips' },
          h('li', null, 'GeoGebra と同じく、点をクリックで置いて作図します。既存の点の近くならその点を、図形が交わるところなら交点を、図形の上なら図形上の点を使います (Alt を押しながらで自由な点)'),
          h('li', null, '選択ツールで点をドラッグすると、つながっている図形がすべて追従します。中点や交点などは元の点から決まります'),
          h('li', null, '左のツールボタンを押すと、中点・交点・垂線・平行線・接線・正多角形などのツールを選べます。ツールは Esc で選択に戻るまで続けて使えます'),
          h('li', null, '図形を選ぶとここで色・線種・ラベルを編集できます'),
          h('li', null, 'ホイールで拡大縮小、中ボタン / 右ボタン / Space + ドラッグで移動'),
          h('li', null, 'Ctrl+Z 元に戻す, Ctrl+D 複製, Delete 削除 (依存する図形も消えます), [ ] で重なり順'),
        ),
      ),
    ];
  }

  /* ---------- 1 つ選択 ---------- */

  buildSingle(el) {
    const b = this.binder;
    const id = el.id;
    const E = (st) => st.figure.elements.find((x) => x.id === id);
    const G = (st) => resolveFigure(st.figure).get(id);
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
    const definition = h('p', { class: 'definition' });
    b.add(definition, () => {
      const e = E(b.store.state);
      if (e) definition.textContent = describe(e, b.store.state.figure) + (G(b.store.state) ? '' : ' — 今の位置では決まりません (表示されません)');
    });

    const header = section(
      null,
      h('div', { class: 'el-header' }, h('strong', null, typeLabel(el)), categoryChip(el), el.locked ? h('span', { class: 'chip' }, 'ロック中') : null),
      definition,
      row('名前', textField(b, { ...f('name'), placeholder: '(レイヤー一覧・コメントに表示)' })),
    );

    const parts = [header];
    const geo = [];
    const label = [];
    const len = (fn) => this.derived((st) => fmt(fn(G(st)), 3));

    switch (el.type) {
      case 'point':
        geo.push(row('', checkField(b, { ...f('dot'), label: '点を打つ (●)' }), { hint: 'オフなら名前だけ出し、点は描きません' }));
        if (el.dot) {
          geo.push(row('大きさ', numberField(b, { ...f('size'), step: 0.5, min: 0.5 }), { hint: 'pt' }));
          geo.push(row('', checkField(b, { ...f('hollow'), label: '白抜き (○)' })));
        }
        if (el.def.kind === 'on') {
          geo.push(row('', button('図形から外す', () => b.set((st) => { const e = E(st); const g = G(st); e.def = { kind: 'free', x: g.x, y: g.y }; }), { title: '自由に動かせる点にする' })));
        }
        label.push(...this.labelRows(f, 'label', 'labelMode', { title: '名前・ラベル' }));
        label.push(row('位置', selectField(b, { ...f('labelPos'), options: [AUTO_POS, ...POSITIONS] })));
        break;
      case 'segment':
        geo.push(row('長さ', len((g) => Math.hypot(g.p2.x - g.p1.x, g.p2.y - g.p1.y))));
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        label.push(row('位置', selectField(b, { ...f('labelPos'), options: [{ value: 'auto', label: '自動 (線の上側)' }, ...POSITIONS.slice(1)] })));
        label.push(row('', checkField(b, { ...f('sloped'), label: '線の傾きに沿わせる (sloped)' })));
        break;
      case 'line':
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        geo.push(h('p', { class: 'muted' }, '直線は図全体より少し長く描きます'));
        break;
      case 'polygon':
        geo.push(...this.polygonRows(el, E));
        break;
      case 'rect':
        geo.push(row('角の丸み', numberField(b, { ...f('rounded'), step: 1, min: 0 }), { hint: 'pt (0 で角あり)' }));
        break;
      case 'circle':
        if (el.def.kind === 'radius') geo.push(row('半径', numberField(b, { ...f('def.r'), step: 0.1, min: 0.05 }), { hint: 'cm' }));
        else geo.push(row('半径', len((g) => g.r)));
        break;
      case 'ellipse':
        geo.push(row('横半径', numberField(b, { ...f('rx'), step: 0.1, min: 0.05 }), { hint: 'cm' }), row('縦半径', numberField(b, { ...f('ry'), step: 0.1, min: 0.05 }), { hint: 'cm' }));
        break;
      case 'angle':
        geo.push(row('種類', selectField(b, { ...f('kind'), options: [{ value: 'arc', label: '弧' }, { value: 'double', label: '二重の弧' }, { value: 'right', label: '直角マーク' }] })));
        geo.push(row('大きさ', numberField(b, { ...f('radius'), step: 0.05, min: 0.1 }), { hint: 'cm' }));
        geo.push(
          row(
            '角度',
            h(
              'span',
              { class: 'inline' },
              this.derived((st) => { const g = angleGeometry(G(st)); return `${fmt(g.end - g.start, 1)}°`; }),
              button('反対側', () => b.set((st) => { const e = E(st); [e.a, e.b] = [e.b, e.a]; }), { title: '弧を反対側 (外角側) に描く' }),
              button('ラベルに', () => b.set((st) => { const e = E(st); const g = angleGeometry(G(st)); e.label = `${fmt(g.end - g.start, 1)}°`; e.labelMode = 'auto'; }), { title: '角度の値をラベルに設定' }),
            ),
          ),
        );
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        break;
      case 'text':
        label.push(...this.labelRows(f, 'text', 'mode', { title: '内容', focusKey: 'text' }));
        label.push(row('配置', selectField(b, { ...f('pos'), options: POSITIONS }), { hint: '置いた位置から見た文字の位置' }));
        label.push(row('大きさ', selectField(b, { ...f('size'), options: FONT_SIZES.map((x) => ({ value: x.value, label: `\\${x.value} (${x.pt}pt)` })) })));
        label.push(row('回転', numberField(b, { ...f('rotate'), step: 15 }), { hint: '度 (反時計回り)' }));
        break;
      default:
    }

    if (geo.length) parts.push(section('形', ...geo));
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
    const P = (st, i) => st.figure.elements.find((x) => x.id === E(st)?.points[i]);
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
    // 頂点のラベルは点の名前 (ほかの図形と共通)
    const table = h('div', { class: 'vertex-table names' }, h('div', { class: 'vt-head' }, h('span', null, '#'), h('span', null, '頂点の名前')));
    for (let i = 0; i < n; i++) {
      const input = textField(b, {
        get: (st) => P(st, i)?.label ?? '',
        set: (st, v) => { const p = P(st, i); if (p) p.label = v; },
        placeholder: '(なし)',
        className: 'txt short',
      });
      if (i === 0) this.focusTargets.label = input;
      table.append(h('div', { class: 'vt-row' }, h('span', { class: 'vt-idx' }, i + 1), input));
    }
    rows.push(table);
    rows.push(
      h(
        'div',
        { class: 'button-row' },
        button('ABC… を自動で付ける', () => b.set((st) => {
          const ids = E(st).points;
          const others = { ...st.figure, elements: st.figure.elements.filter((x) => !ids.includes(x.id)) };
          const taken = new Set();
          for (const pid of ids) {
            const p = st.figure.elements.find((x) => x.id === pid);
            p.label = nextPointLabel(others, taken);
            taken.add(p.label);
          }
        })),
        button('名前を消す', () => b.set((st) => {
          for (const pid of E(st).points) st.figure.elements.find((x) => x.id === pid).label = '';
        })),
      ),
    );
    if (!el.smooth) {
      const edges = el.closed ? n : n - 1;
      const edgeRows = [];
      for (let i = 0; i < edges; i++) {
        const lbl = h('span', { class: 'row-label' });
        b.add(lbl, () => {
          const st = b.store.state;
          lbl.textContent = `辺 ${P(st, i)?.label || i + 1}${P(st, (i + 1) % n)?.label || ((i + 1) % n) + 1}`;
        });
        edgeRows.push(
          h('div', { class: 'row' }, lbl, h('span', { class: 'row-control' }, textField(b, {
            get: (st) => E(st)?.edgeLabels[i] ?? '',
            set: (st, v) => { E(st).edgeLabels[i] = v; },
            placeholder: '例: 3, a, 2\\sqrt{3}',
          }))),
        );
      }
      rows.push(h('h4', null, '辺のラベル (長さなど)'), ...edgeRows);
      rows.push(row('表記', selectField(b, { get: (st) => E(st)?.labelMode, set: (st, v) => { E(st).labelMode = v; }, options: TEXT_MODES })));
    }
    return rows;
  }

  /** 線と塗りの設定 (複数選択時は全要素に適用) */
  styleSections(els, setter, getter) {
    const b = this.binder;
    const st = (key) => ({ get: getter((e) => e.style[key]), set: setter((e, v) => { e.style[key] = v; }) });
    const types = new Set(els.map((e) => e.type));
    const colorOnly = [...types].every((t) => t === 'point' || t === 'text');
    const hasArrow = els.some((e) => e.type === 'segment' || (e.type === 'line' && e.def.kind === 'ray') || (e.type === 'polygon' && !e.closed) || (e.type === 'angle' && e.kind !== 'right'));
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
