// グラフモードのプロパティパネル: 軸の設定・系列の一覧・選択中の系列の編集

import { h } from '../util.js';
import { Binder, nextKey, row, section, numberField, textField, selectField, checkField, rangeField, colorField, button } from '../forms.js';
import { mathTextField, exprField } from '../mathfields.js';
import { LINE_WIDTHS, DASHES, POSITIONS, cssColor } from '../tex.js';
import { ICONS } from '../icons.js';
import { scrubbable } from '../scrub.js';
import { SERIES_TYPES, MARKS, createSeries, exprLabel, snapStep } from './model.js';
import { seriesDisplay } from './pgfplots.js';

export class GraphInspector {
  constructor(container, store, editor) {
    this.container = container;
    this.store = store;
    this.editor = editor;
    this.binder = new Binder(store);
    this.signature = null;
  }

  update() {
    const g = this.store.state.graph;
    const sel = g.series.find((x) => x.id === this.editor.selectedId);
    const sig = JSON.stringify([
      this.editor.selectedId,
      g.series.map((x) => [x.id, x.type, x.visible]),
      sel && [sel.type, sel.mode, sel.points?.length, sel.drop],
    ]);
    if (sig !== this.signature) {
      this.signature = sig;
      this.build();
    } else {
      this.binder.refresh();
    }
  }

  addSeries(type) {
    const s = createSeries(type, this.store.state.graph);
    this.store.update((st) => st.graph.series.push(s));
    this.editor.select(s.id);
  }

  build() {
    this.binder.reset();
    const g = this.store.state.graph;
    const sel = g.series.find((x) => x.id === this.editor.selectedId);
    const parts = [this.seriesList()];
    if (sel) parts.push(...this.seriesEditor(sel));
    parts.push(...this.axisSections());
    this.container.replaceChildren(...parts);
  }

  /* ---------- 系列の一覧 ---------- */

  seriesList() {
    const b = this.binder;
    const g = this.store.state.graph;
    const list = h('ol', { class: 'layers series-list' });
    g.series.forEach((sr, i) => {
      const summary = h('span', { class: 'layer-name' });
      b.add(summary, () => {
        const cur = this.store.state.graph.series.find((x) => x.id === sr.id);
        if (cur) summary.textContent = seriesDisplay(cur);
      });
      const dot = h('span', { class: 'color-dot' });
      b.add(dot, () => {
        const cur = this.store.state.graph.series.find((x) => x.id === sr.id);
        if (cur) dot.style.background = cssColor(cur.color);
      });
      list.append(
        h(
          'li',
          { class: `layer${sr.id === this.editor.selectedId ? ' selected' : ''}${sr.visible ? '' : ' hidden'}`, onclick: () => this.editor.select(sr.id) },
          dot,
          h('span', { class: 'layer-icon', innerHTML: ICONS[SERIES_TYPES[sr.type].icon], title: SERIES_TYPES[sr.type].label }),
          summary,
          h('button', {
            type: 'button',
            class: 'icon-btn',
            title: '上へ (先に描く)',
            disabled: i === 0,
            onclick: (e) => {
              e.stopPropagation();
              this.store.update((st) => {
                const arr = st.graph.series;
                [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
              });
            },
          }, '↑'),
          h('button', {
            type: 'button',
            class: `icon-btn toggle${sr.visible ? '' : ' off'}`,
            title: sr.visible ? '非表示 (出力からも除外)' : '表示',
            innerHTML: sr.visible ? ICONS.eye : ICONS.eyeOff,
            onclick: (e) => {
              e.stopPropagation();
              this.store.update((st) => {
                const x = st.graph.series.find((y) => y.id === sr.id);
                x.visible = !x.visible;
              });
            },
          }),
          h('button', {
            type: 'button',
            class: 'icon-btn',
            title: '削除',
            innerHTML: ICONS.trash,
            onclick: (e) => {
              e.stopPropagation();
              this.store.update((st) => {
                st.graph.series = st.graph.series.filter((y) => y.id !== sr.id);
              });
              if (this.editor.selectedId === sr.id) this.editor.select(null);
            },
          }),
        ),
      );
    });
    const adders = h(
      'div',
      { class: 'add-grid' },
      Object.entries(SERIES_TYPES).map(([type, info]) =>
        h('button', { type: 'button', class: 'btn add-btn', title: `${info.label}を追加`, onclick: () => this.addSeries(type) }, h('span', { class: 'icon', innerHTML: ICONS[info.icon] }), info.short),
      ),
    );
    return section('グラフの要素', g.series.length ? list : h('p', { class: 'muted empty' }, '下のボタンから関数やデータを追加します'), h('h4', null, '追加'), adders);
  }

  /* ---------- 選択中の系列 ---------- */

  seriesEditor(sel) {
    const b = this.binder;
    const id = sel.id;
    const S = (st) => st.graph.series.find((x) => x.id === id);
    const f = (key, conv = (v) => v) => ({
      get: (st) => S(st)?.[key],
      set: (st, v) => {
        const x = S(st);
        if (x) x[key] = conv(v);
      },
    });
    // 空欄 (表示範囲いっぱい) からドラッグしたときは、表示範囲の端 (axisKey) から動かす
    const nullableNum = (key, placeholder, axisKey) => {
      let undoKey = nextKey();
      const input = h('input', { type: 'number', step: 0.1, class: 'num', placeholder });
      input.addEventListener('scrubstart', () => {
        undoKey = nextKey();
      });
      input.addEventListener('input', () => {
        const v = input.value.trim() === '' ? null : parseFloat(input.value);
        if (v === null || Number.isFinite(v)) b.set((st) => { S(st)[key] = v; }, undoKey);
      });
      b.add(input, () => {
        const v = S(b.store.state)?.[key];
        input.value = v === null || v === undefined ? '' : String(v);
      });
      return scrubbable(input, { initial: () => b.store.state.graph.axis[axisKey] });
    };

    const rows = [];
    const title = h('div', { class: 'el-header' }, h('span', { class: 'icon', innerHTML: ICONS[SERIES_TYPES[sel.type].icon] }), h('strong', null, SERIES_TYPES[sel.type].label));

    // 式は見たまま入力する (分数・ルート・べき乗など). x^2 や / と打っても形になる
    const exprRow = (key, label, vars) => [row(label, exprField(b, { ...f(key), vars }))];

    /** ラベル (凡例に出す文字). グラフの式とは別に書く. fromExpr: 今の式を写すボタンを付ける */
    const legendRows = ({ fromExpr = false } = {}) => [
      row('ラベル', mathTextField(b, { ...f('legend'), placeholder: '例: y = αx (数式は右の Σ)' }), { hint: `凡例に出す文字です。空欄なら出しません${fromExpr ? '。式を変えてもラベルは変わりません' : ''}` }),
      fromExpr ? row('', button('今の式をラベルに入れる', () => b.set((st) => { const x = S(st); x.legend = exprLabel(x.expr); }))) : null,
    ];

    const styleRows = ({ dash = true, width = true } = {}) => [
      row('色', colorField(b, f('color'))),
      width ? row('太さ', selectField(b, { ...f('width'), options: LINE_WIDTHS })) : null,
      dash ? row('線種', selectField(b, { ...f('dash'), options: DASHES })) : null,
    ];

    switch (sel.type) {
      case 'function':
        rows.push(...exprRow('expr', 'y =', ['x']));
        rows.push(row('x の範囲', h('span', { class: 'xy' }, nullableNum('from', '左端', 'xmin'), '〜', nullableNum('to', '右端', 'xmax')), { hint: '空欄は表示範囲いっぱい' }));
        rows.push(row('分割数', numberField(b, { ...f('samples'), step: 10, min: 2, scrub: { wheelStep: 1 } }), { hint: '多いほどなめらか' }));
        rows.push(row('', checkField(b, { ...f('restrict'), label: '表示範囲外で線を切る (1/x, tan x など)' })));
        rows.push(...legendRows({ fromExpr: true }), ...styleRows());
        break;
      case 'parametric':
        rows.push(...exprRow('xexpr', 'x(t) =', ['t']), ...exprRow('yexpr', 'y(t) =', ['t']));
        rows.push(row('t の範囲', h('span', { class: 'xy' }, exprField(b, { ...f('tmin'), vars: [] }), '〜', exprField(b, { ...f('tmax'), vars: [] })), { hint: '2π のような式も書けます' }));
        rows.push(row('分割数', numberField(b, { ...f('samples'), step: 10, min: 2, scrub: { wheelStep: 1 } })));
        rows.push(...legendRows(), ...styleRows());
        break;
      case 'data': {
        rows.push(row('表示', selectField(b, { ...f('mode'), options: [{ value: 'both', label: '線 + 点' }, { value: 'markers', label: '点のみ' }, { value: 'lines', label: '線のみ' }] })));
        if (sel.mode !== 'lines') rows.push(row('マーカー', selectField(b, { ...f('mark'), options: MARKS })));
        if (sel.mode !== 'markers') rows.push(row('', checkField(b, { ...f('smooth'), label: 'なめらかに結ぶ' })));
        const ta = h('textarea', { class: 'txt mono data-area', rows: 6, spellcheck: false, placeholder: '1 行に 1 点: x, y' });
        ta.addEventListener('input', () => {
          const pts = ta.value
            .split('\n')
            .map((line) => line.split(/[\s,]+/).filter(Boolean).map(Number))
            .filter((a) => a.length >= 2 && a.every(Number.isFinite))
            .map(([x, y]) => ({ x, y }));
          b.set((st) => { S(st).points = pts; }, 'data-points');
        });
        b.add(ta, () => {
          ta.value = S(b.store.state).points.map((p) => `${p.x}, ${p.y}`).join('\n');
        });
        rows.push(row('データ', ta, { hint: 'グラフ上をクリックでも追加できます' }));
        rows.push(...legendRows(), ...styleRows());
        break;
      }
      case 'area':
        rows.push(...exprRow('expr', 'y =', ['x']));
        rows.push(row('x の範囲', h('span', { class: 'xy' }, numberField(b, { ...f('from'), step: 0.1 }), '〜', numberField(b, { ...f('to'), step: 0.1 }))));
        rows.push(row('色', colorField(b, f('color'))));
        rows.push(row('不透明度', rangeField(b, { ...f('opacity'), min: 0.05, max: 1, step: 0.05, format: (v) => v.toFixed(2) })));
        rows.push(h('p', { class: 'muted' }, 'グラフと x 軸の間を塗ります'));
        break;
      case 'point':
        rows.push(row('座標', h('span', { class: 'xy' }, 'x', numberField(b, { ...f('x'), step: 0.1 }), 'y', numberField(b, { ...f('y'), step: 0.1 }))));
        rows.push(row('ラベル', mathTextField(b, { ...f('label'), placeholder: '例: P、(1, -2)、極小' })));
        rows.push(row('', button('座標をラベルに', () => b.set((st) => { const x = S(st); x.label = `(${+x.x.toFixed(3)}, ${+x.y.toFixed(3)})`; }))));
        rows.push(row('位置', selectField(b, { ...f('labelPos'), options: POSITIONS })));
        rows.push(row('', button('ラベルを元の位置に戻す', () => b.set((st) => { const x = S(st); if (x) delete x.labelShift; })), { hint: 'ラベルはグラフ上でドラッグして動かせます' }));
        rows.push(row('', checkField(b, { ...f('drop'), label: '軸への点線 (補助線)' })));
        rows.push(row('', checkField(b, { ...f('hollow'), label: '白抜き (○)' })));
        rows.push(row('色', colorField(b, f('color'))));
        break;
      case 'line':
        rows.push(row('向き', selectField(b, { ...f('orient'), options: [{ value: 'v', label: '縦 (x = a)' }, { value: 'h', label: '横 (y = b)' }] })));
        rows.push(row('値', numberField(b, { ...f('value'), step: 0.1 })));
        rows.push(row('ラベル', mathTextField(b, { ...f('label'), placeholder: '例: x = 1' })));
        rows.push(row('', button('ラベルを元の位置に戻す', () => b.set((st) => { const x = S(st); if (x) delete x.labelShift; })), { hint: 'ラベルはグラフ上でドラッグして動かせます' }));
        rows.push(...styleRows());
        break;
      default:
    }
    return [section(null, title, ...rows.filter(Boolean))];
  }

  /* ---------- 軸 ---------- */

  axisSections() {
    const b = this.binder;
    const A = (key, conv = (v) => v) => ({
      get: (st) => st.graph.axis[key],
      set: (st, v) => { st.graph.axis[key] = conv(v); },
    });
    // ドラッグ・ホイールでは、範囲の広さに合う刻みで動かし、左端と右端 (下端と上端) が入れ替わらないようにする
    const range = (which) => {
      const [lo, hi] = [`${which}min`, `${which}max`];
      const ax = () => b.store.state.graph.axis;
      const step = () => snapStep(ax(), which);
      return h(
        'span',
        { class: 'xy' },
        numberField(b, { ...A(lo), step: 0.5, scrub: { step, limits: (size) => ({ max: ax()[hi] - size }) } }),
        '〜',
        numberField(b, { ...A(hi), step: 0.5, scrub: { step, limits: (size) => ({ min: ax()[lo] + size }) } }),
      );
    };
    return [
      section(
        '座標軸',
        row('x の表示範囲', range('x')),
        row('y の表示範囲', range('y')),
        row('軸の形', selectField(b, { ...A('lines'), options: [{ value: 'middle', label: '中央で交差 (数学)' }, { value: 'box', label: '枠で囲む' }, { value: 'left', label: '左下 L 字' }] })),
        row('軸の数字', selectField(b, {
          get: (st) => (st.graph.axis.tickLabels ? 'show' : 'none'),
          set: (st, v) => { st.graph.axis.tickLabels = v === 'show'; },
          options: [{ value: 'none', label: '書かない' }, { value: 'show', label: '書く (−2, −1, 1, 2 など)' }],
        })),
        row('x 軸の名前', mathTextField(b, { ...A('xlabel'), placeholder: '例: x、時間 t [s]' })),
        row('y 軸の名前', mathTextField(b, { ...A('ylabel'), placeholder: '例: y' })),
        row('タイトル', mathTextField(b, { ...A('title'), placeholder: '(なし)' })),
        row('', checkField(b, { ...A('origin'), label: '原点に O を書く' })),
        row('', button('軸の名前などを元の位置に戻す', () => b.set((st) => { delete st.graph.axis.labelShift; })), { hint: '軸の名前・タイトル・O・凡例 (式など) はグラフ上でドラッグして動かせます' }),
      ),
      section(
        '大きさ・凡例',
        row('幅 × 高さ', h('span', { class: 'xy' }, numberField(b, { ...A('width'), step: 0.5, min: 3 }), '×', numberField(b, { ...A('height'), step: 0.5, min: 3 }), 'cm'), { hint: '軸の枠の大きさです。目盛りの数字や軸の名前はこの外側に付きます' }),
        row('', checkField(b, { ...A('equal'), label: '縦横の目盛りを等しくする' })),
        row('凡例の位置', selectField(b, {
          ...A('legend'),
          // 位置を選び直したら、ドラッグで動かした分は消す
          set: (st, v) => {
            st.graph.axis.legend = v;
            if (st.graph.axis.labelShift) delete st.graph.axis.labelShift.legend;
          },
          options: [
            { value: 'north east', label: '右上' },
            { value: 'north west', label: '左上' },
            { value: 'south east', label: '右下' },
            { value: 'south west', label: '左下' },
            { value: 'outer north east', label: 'グラフの外 (右)' },
            { value: 'none', label: '表示しない' },
          ],
        }), { hint: '凡例 (式など) はグラフ上でドラッグしても動かせます' }),
      ),
    ];
  }
}
