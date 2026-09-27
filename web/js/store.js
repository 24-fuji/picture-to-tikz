// アプリの状態 (図・グラフの文書) と元に戻す/やり直す履歴

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1200;

export class Store {
  constructor(state) {
    this.state = state;
    this.past = [];
    this.future = [];
    this.listeners = new Set();
    this.lastCheckpoint = { key: null, time: 0 };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason) {
    for (const fn of this.listeners) fn(this.state, reason);
  }

  /**
   * 現在の状態を履歴に積む. 同じ key で短時間に連続した場合は 1 回にまとめる
   * (テキスト入力の 1 文字ごとに履歴が増えないように).
   */
  checkpoint(key = null) {
    const now = Date.now();
    if (key && key === this.lastCheckpoint.key && now - this.lastCheckpoint.time < COALESCE_MS) {
      this.lastCheckpoint.time = now;
      return;
    }
    this.past.push(structuredClone(this.state));
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
    this.lastCheckpoint = { key, time: now };
  }

  /** 状態を変更する. history=false はドラッグ中など (開始時に checkpoint 済み) */
  update(mutator, { history = true, key = null, reason = 'update' } = {}) {
    if (history) this.checkpoint(key);
    mutator(this.state);
    this.emit(reason);
  }

  replace(state, { history = true } = {}) {
    if (history) this.checkpoint();
    this.state = state;
    this.emit('replace');
  }

  undo() {
    if (!this.past.length) return false;
    this.future.push(structuredClone(this.state));
    this.state = this.past.pop();
    this.lastCheckpoint = { key: null, time: 0 };
    this.emit('undo');
    return true;
  }

  redo() {
    if (!this.future.length) return false;
    this.past.push(structuredClone(this.state));
    this.state = this.future.pop();
    this.lastCheckpoint = { key: null, time: 0 };
    this.emit('redo');
    return true;
  }
}
