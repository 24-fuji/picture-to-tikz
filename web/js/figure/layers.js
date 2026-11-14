// レイヤー (重なり順) パネル. 上にあるものほど手前に描かれる = TikZ コードでは後ろに書かれる

import { h } from '../util.js';
import { displayName, category } from './model.js';
import { categoryChip } from './inspector.js';
import { ICONS } from '../icons.js';

/** 種類に合ったアイコン (折れ線・曲線・三角形・矢印なども区別する) */
function iconFor(el) {
  if (el.type === 'segment') return el.style.arrow !== 'none' ? 'arrow' : 'segment';
  if (el.type === 'point') return { mid: 'midpoint', intersect: 'intersect' }[el.def.kind] || 'point';
  if (el.type === 'line') return { through: 'line', ray: 'ray', perp: 'perp', parallel: 'parallel', bisector: 'bisector', anglebisector: 'anglebisector', tangent: 'tangent' }[el.def.kind];
  if (el.type === 'circle' && el.def.kind === 'three') return 'circle3';
  if (el.type === 'polygon') {
    if (el.smooth) return 'curve';
    if (!el.closed) return 'polyline';
    return el.points.length === 3 ? 'triangle' : 'polygon';
  }
  return el.type;
}

export class LayersPanel {
  /** key: 文書のキー (figure / solid). name, icon, chip, cat で表示を変えられる */
  constructor(container, store, editor, { key = 'figure', name = displayName, icon = iconFor, chip = categoryChip, cat = category } = {}) {
    this.container = container;
    this.store = store;
    this.editor = editor;
    Object.assign(this, { key, nameOf: name, iconOf: icon, chipOf: chip, categoryOf: cat });
    this.signature = null;
    this.dragId = null;
  }

  update() {
    const els = this.store.state[this.key].elements;
    const sig = JSON.stringify([
      [...this.editor.selection],
      els.map((el) => [el.id, this.nameOf(el, this.store.state[this.key]), el.visible, el.locked, this.categoryOf(el), this.iconOf(el)]),
    ]);
    if (sig === this.signature) return;
    if (this.container.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    this.signature = sig;
    this.build();
  }

  build() {
    const els = this.store.state[this.key].elements;
    if (!els.length) {
      this.container.replaceChildren(h('p', { class: 'muted empty' }, 'まだ要素がありません。左のツールで描いてみましょう。'));
      return;
    }
    const list = h('ol', { class: 'layers' });
    // 手前 (配列の後ろ) を上に表示する
    [...els].reverse().forEach((el) => list.append(this.rowFor(el)));
    this.container.replaceChildren(list);
  }

  rowFor(el) {
    const selected = this.editor.selection.has(el.id);
    const setFlag = (key) => (e) => {
      e.stopPropagation();
      this.store.update((st) => {
        const x = st[this.key].elements.find((y) => y.id === el.id);
        x[key] = !x[key];
      });
      if (key === 'visible' || key === 'locked') this.editor.render();
    };
    const name = h('span', { class: 'layer-name', title: 'ダブルクリックで名前を変更' }, this.nameOf(el, this.store.state[this.key]));
    const li = h(
      'li',
      {
        class: `layer${selected ? ' selected' : ''}${el.visible ? '' : ' hidden'}`,
        draggable: true,
        dataset: { id: el.id },
        onclick: (e) => {
          if (e.shiftKey || e.ctrlKey || e.metaKey) {
            const next = new Set(this.editor.selection);
            if (next.has(el.id)) next.delete(el.id);
            else next.add(el.id);
            this.editor.setSelection(next);
          } else this.editor.setSelection([el.id]);
        },
        ondblclick: () => this.rename(el, name),
      },
      h('span', { class: 'layer-icon', innerHTML: ICONS[this.iconOf(el)] }),
      name,
      this.chipOf(el),
      h('button', { type: 'button', class: `icon-btn toggle${el.visible ? '' : ' off'}`, title: el.visible ? '非表示にする (出力からも除外)' : '表示する', onclick: setFlag('visible'), innerHTML: el.visible ? ICONS.eye : ICONS.eyeOff }),
      h('button', { type: 'button', class: `icon-btn toggle${el.locked ? ' on' : ''}`, title: el.locked ? 'ロック解除' : 'ロック (選択・移動できなくする)', onclick: setFlag('locked'), innerHTML: el.locked ? ICONS.lock : ICONS.unlock }),
    );

    li.addEventListener('dragstart', (e) => {
      this.dragId = el.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', el.id);
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => {
      li.classList.remove('dragging');
      this.dragId = null;
    });
    li.addEventListener('dragover', (e) => {
      if (!this.dragId || this.dragId === el.id) return;
      e.preventDefault();
      const r = li.getBoundingClientRect();
      const above = e.clientY < r.top + r.height / 2;
      li.classList.toggle('drop-above', above);
      li.classList.toggle('drop-below', !above);
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-above', 'drop-below'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      const above = li.classList.contains('drop-above');
      li.classList.remove('drop-above', 'drop-below');
      this.move(this.dragId, el.id, above);
    });
    return li;
  }

  /** dragId を targetId の上 (手前) か下 (奥) へ移動 */
  move(dragId, targetId, above) {
    if (!dragId || dragId === targetId) return;
    this.store.update((st) => {
      const els = st[this.key].elements;
      const from = els.findIndex((x) => x.id === dragId);
      const [item] = els.splice(from, 1);
      const to = els.findIndex((x) => x.id === targetId);
      // 表示は逆順なので「上」= 配列では後ろ
      els.splice(above ? to + 1 : to, 0, item);
    });
  }

  rename(el, nameEl) {
    const input = h('input', { type: 'text', class: 'txt layer-rename', value: el.name || '', placeholder: this.nameOf(el, this.store.state[this.key]) });
    nameEl.replaceWith(input);
    input.focus();
    let finished = false;
    const done = (commit) => {
      if (finished) return;
      finished = true;
      if (commit) {
        this.store.update((st) => {
          st[this.key].elements.find((x) => x.id === el.id).name = input.value.trim();
        });
      }
      this.signature = null;
      this.build();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
    });
    input.addEventListener('blur', () => done(true), { once: true });
    input.addEventListener('click', (e) => e.stopPropagation());
  }
}
