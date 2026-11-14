// 立体図形モードのプロパティパネル. ラベル・線と塗りの欄は平面図形と共通

import { h, fmt } from '../util.js';
import { row, section, numberField, textField, selectField, checkField, rangeField, button } from '../forms.js';
import { POSITIONS, FONT_SIZES } from '../tex.js';
import { FigureInspector, categoryChip } from '../figure/inspector.js';
import { typeLabel, displayName, category, resolveSolid, solidVertexIds, nextLabel, isSolid, dist3 } from './model.js';

const AUTO_POS = { value: 'auto', label: '自動 (立体の外側)' };
const fillable = (e) => isSolid(e) || e.type === 'polygon';

/** 決め方の説明 (GeoGebra の代数ビューのように) */
function describe(el, doc) {
  const name = (id) => {
    const x = doc.elements.find((e) => e.id === id);
    if (!x) return '?';
    return x.type === 'point' ? x.label.trim() || '点' : displayName(x, doc);
  };
  const d = el.def || {};
  switch (el.type) {
    case 'point':
      return {
        free: '自由な点 (ドラッグで水平に、Shift + ドラッグで上下に動きます)',
        mid: `${name(d.a)}, ${name(d.b)} の中点`,
        on: `辺 ${name(d.a)}${name(d.b)} の上の点 (辺に沿って動きます)`,
        vertex: `「${name(d.solid)}」の頂点`,
      }[d.kind];
    case 'segment':
      return `${name(el.a)}, ${name(el.b)} を結ぶ`;
    case 'polygon':
      return `頂点 ${el.points.map(name).join(', ')}`;
    case 'cube':
    case 'tetra':
      return `底面の 1 辺 ${name(el.a)}${name(el.b)} から決まります`;
    case 'box':
      return `底面の対角 ${name(el.a)}, ${name(el.c)} と高さから決まります`;
    case 'prism':
      return `底面 ${el.points.map(name).join('')} と高さから決まります`;
    case 'pyramid':
      return `底面 ${el.points.map(name).join('')} と頂点 ${name(el.apex)} から決まります`;
    case 'sphere':
    case 'cylinder':
    case 'cone':
      return `中心 ${name(el.c)}`;
    case 'angle':
      return `∠${name(el.a)}${name(el.o)}${name(el.b)}`;
    default:
      return '';
  }
}

export class SolidInspector extends FigureInspector {
  computeSignature() {
    // 何も選んでいないときは、投影の種類で設定欄の中身が変わる
    return super.computeSignature() + this.store.state.solid.settings.projection;
  }

  buildDocument() {
    const b = this.binder;
    const S = (key) => ({ get: (st) => st.solid.settings[key], set: (st, v) => { st.solid.settings[key] = v; } });
    const ortho = this.store.state.solid.settings.projection !== 'oblique';
    return [
      section(
        '視点',
        row('投影', selectField(b, { ...S('projection'), options: [{ value: 'ortho', label: '正射影 (回転できる)' }, { value: 'oblique', label: '斜投影 (教科書の見取図)' }] })),
        ...(ortho
          ? [
              row('横の向き', rangeField(b, { ...S('azimuth'), min: -180, max: 180, step: 1, format: (v) => `${v}°` })),
              row('見下ろす角', rangeField(b, { ...S('elevation'), min: -85, max: 85, step: 1, format: (v) => `${v}°` })),
              row('', button('視点を元に戻す', () => this.editor.resetView())),
            ]
          : [h('p', { class: 'muted' }, '斜投影は、正面をそのままの形で、奥行きを左下 45° に半分の長さで描きます')]),
      ),
      section(
        '描き方',
        row('見えない線', selectField(b, { ...S('hidden'), options: [{ value: 'dashed', label: '破線' }, { value: 'none', label: '描かない' }, { value: 'solid', label: '実線 (隠さない)' }] })),
        row('', checkField(b, { get: (st) => st.solid.settings.showFloor !== false, set: (st, v) => { st.solid.settings.showFloor = v; }, label: '床面を表示 (画面だけ・出力されません)' })),
        row('', checkField(b, { get: (st) => st.solid.settings.autoLabel !== false, set: (st, v) => { st.solid.settings.autoLabel = v; }, label: '新しい点に A, B, C… と名前を付ける' })),
      ),
      section(
        '使い方',
        h(
          'ul',
          { class: 'tips' },
          h('li', null, 'GeoGebra 3D と同じく、床面をクリックして点を置き、左のツールで立体を作ります。立方体は底面の 1 辺、円柱は中心 → 半径 → 高さの順にクリックします'),
          h('li', null, '高さを決めるときは、ポインタを上下に動かしてクリックします (既存の点の上ならその高さ)'),
          h('li', null, '何もない所をドラッグすると視点が回ります。点はドラッグで水平に、Shift + ドラッグで上下に動きます。上面の頂点をドラッグすると高さが変わります'),
          h('li', null, '立体の頂点どうしを線分で結ぶと対角線、面ツールで頂点や辺上の点を囲むと切り口を描けます。見えない線は自動で破線になります'),
          h('li', null, 'ホイールで拡大縮小、右ボタン / 中ボタン / Space + ドラッグで移動'),
        ),
      ),
    ];
  }

  buildSingle(el) {
    const b = this.binder;
    const id = el.id;
    const E = (st) => st.solid.elements.find((x) => x.id === id);
    const G = (st) => resolveSolid(st.solid).get(id);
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
      if (e) definition.textContent = describe(e, b.store.state.solid) + (G(b.store.state) ? '' : ' — 今の位置では決まりません (表示されません)');
    });
    const parts = [
      section(
        null,
        h('div', { class: 'el-header' }, h('strong', null, typeLabel(el)), categoryChip(el, category), el.locked ? h('span', { class: 'chip' }, 'ロック中') : null),
        definition,
        row('名前', textField(b, { ...f('name'), placeholder: '(レイヤー一覧・コメントに表示)' })),
      ),
    ];
    const geo = [];
    const label = [];
    const size = (key, title) => row(title, numberField(b, { ...f(key), step: 0.1, min: 0.05 }), { hint: 'cm' });
    const len = (fn) => this.derived((st) => fmt(fn(G(st)), 3));

    switch (el.type) {
      case 'point':
        geo.push(row('', checkField(b, { ...f('dot'), label: '点を打つ (●)' }), { hint: 'オフなら名前だけ出し、点は描きません' }));
        if (el.dot) geo.push(row('大きさ', numberField(b, { ...f('size'), step: 0.5, min: 0.5 }), { hint: 'pt' }));
        if (el.def.kind === 'free') geo.push(row('高さ', this.derived((st) => fmt(G(st)?.z ?? 0, 2)), { hint: '床面からの高さ (Shift + ドラッグで変わります)' }));
        if (el.def.kind === 'on') geo.push(row('', button('辺から外す', () => b.set((st) => { const e = E(st); const g = G(st); e.def = { kind: 'free', x: g.x, y: g.y, z: g.z }; }))));
        label.push(...this.labelRows(f, 'label', 'labelMode', { title: '名前・ラベル' }));
        label.push(row('位置', selectField(b, { ...f('labelPos'), options: [AUTO_POS, ...POSITIONS] })));
        break;
      case 'segment':
        geo.push(row('長さ', len((g) => dist3(g.p1, g.p2))));
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        break;
      case 'cube':
      case 'tetra':
        geo.push(row('1 辺', len((g) => dist3(g.verts[0], g.verts[1]))));
        break;
      case 'box':
      case 'prism':
        geo.push(row('高さ', numberField(b, { ...f('h'), step: 0.1 }), { hint: 'cm (負の値で下向き)' }));
        break;
      case 'pyramid':
        geo.push(row('高さ', len((g) => Math.abs(g.verts[g.verts.length - 1].z - g.verts[0].z))));
        break;
      case 'sphere':
        geo.push(size('r', '半径'), row('', checkField(b, { ...f('equator'), label: '赤道 (水平な円) を描く' })));
        break;
      case 'cylinder':
      case 'cone':
        geo.push(size('r', '半径'), row('高さ', numberField(b, { ...f('h'), step: 0.1 }), { hint: 'cm' }));
        break;
      case 'angle':
        geo.push(row('種類', selectField(b, { ...f('kind'), options: [{ value: 'auto', label: '自動 (90° なら直角マーク)' }, { value: 'arc', label: '弧' }, { value: 'right', label: '直角マーク' }] })));
        geo.push(row('大きさ', numberField(b, { ...f('radius'), step: 0.05, min: 0.1 }), { hint: 'cm' }));
        geo.push(row('角度', this.derived((st) => {
          const g = G(st);
          const a = { x: g.a.x - g.o.x, y: g.a.y - g.o.y, z: g.a.z - g.o.z };
          const c = { x: g.b.x - g.o.x, y: g.b.y - g.o.y, z: g.b.z - g.o.z };
          const cos = (a.x * c.x + a.y * c.y + a.z * c.z) / (Math.hypot(a.x, a.y, a.z) * Math.hypot(c.x, c.y, c.z));
          return `${fmt((Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI, 1)}°`;
        })));
        label.push(...this.labelRows(f, 'label', 'labelMode'));
        break;
      case 'text':
        label.push(...this.labelRows(f, 'text', 'mode', { title: '内容', focusKey: 'text' }));
        label.push(row('大きさ', selectField(b, { ...f('size'), options: FONT_SIZES.map((x) => ({ value: x.value, label: `\\${x.value} (${x.pt}pt)` })) })));
        break;
      default:
    }
    if (isSolid(el) && el.type !== 'sphere') geo.push(...this.vertexRows(el));
    if (geo.length) parts.push(section('形', ...geo));
    if (label.length) parts.push(section(el.type === 'text' ? '文字・数式' : 'ラベル (数字・記号)', ...label));
    parts.push(...this.styleSections([el], (fn) => (st, v) => { const e = E(st); if (e) fn(e, v); }, (fn) => (st) => { const e = E(st); return e ? fn(e) : undefined; }, { fillable }));
    parts.push(this.orderSection());
    return parts;
  }

  /** 立体の頂点の名前 (点の名前を直接編集する) */
  vertexRows(el) {
    const b = this.binder;
    const ids = () => solidVertexIds(this.store.state.solid, this.store.state.solid.elements.find((x) => x.id === el.id) || el);
    const P = (st, i) => st.solid.elements.find((x) => x.id === ids()[i]);
    const n = ids().length;
    if (!n) return [];
    const table = h('div', { class: 'vertex-table names' }, h('div', { class: 'vt-head' }, h('span', null, '#'), h('span', null, '頂点の名前')));
    for (let i = 0; i < n; i++) {
      const input = textField(b, { get: (st) => P(st, i)?.label ?? '', set: (st, v) => { const p = P(st, i); if (p) p.label = v; }, placeholder: '(なし)', className: 'txt short' });
      if (i === 0) this.focusTargets.label = input;
      table.append(h('div', { class: 'vt-row' }, h('span', { class: 'vt-idx' }, i + 1), input));
    }
    return [
      h('h4', null, '頂点'),
      table,
      h(
        'div',
        { class: 'button-row' },
        button('ABC… を自動で付ける', () => b.set((st) => {
          const list = ids();
          const others = { ...st.solid, elements: st.solid.elements.filter((x) => !list.includes(x.id)) };
          const taken = new Set();
          for (const pid of list) {
            const p = st.solid.elements.find((x) => x.id === pid);
            if (!p) continue;
            p.label = nextLabel(others, taken);
            taken.add(p.label);
          }
        })),
        button('名前を消す', () => b.set((st) => {
          for (const pid of ids()) {
            const p = st.solid.elements.find((x) => x.id === pid);
            if (p) p.label = '';
          }
        })),
      ),
    ];
  }

  buildMultiple(els) {
    const ids = new Set(els.map((e) => e.id));
    const setter = (fn) => (st, v) => st.solid.elements.forEach((e) => ids.has(e.id) && fn(e, v));
    const getter = (fn) => (st) => {
      const e = st.solid.elements.find((x) => ids.has(x.id));
      return e ? fn(e) : undefined;
    };
    return [
      section(null, h('div', { class: 'el-header' }, h('strong', null, `${els.length} 個を選択中`)), h('p', { class: 'muted' }, '線や塗りの変更は選択中のすべてに適用されます')),
      ...this.styleSections(els, setter, getter, { fillable }),
      this.orderSection(),
    ];
  }

  orderSection() {
    const ed = this.editor;
    return section(
      '操作',
      h(
        'div',
        { class: 'button-row' },
        button('最前面', () => ed.reorder('front')),
        button('最背面', () => ed.reorder('back')),
        button('削除', () => ed.deleteSelection(), { title: 'Delete', kind: 'danger' }),
      ),
    );
  }
}
