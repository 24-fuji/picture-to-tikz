// TikZ / LaTeX に関する共通定義 (DOM に依存しない: Node からもテストできる)

/* ---------------- 色 ---------------- */

/** xcolor の基本色 (RGB 0..1) */
const XCOLOR_BASE = {
  black: [0, 0, 0],
  darkgray: [0.25, 0.25, 0.25],
  gray: [0.5, 0.5, 0.5],
  lightgray: [0.75, 0.75, 0.75],
  white: [1, 1, 1],
  red: [1, 0, 0],
  green: [0, 1, 0],
  blue: [0, 0, 1],
  cyan: [0, 1, 1],
  magenta: [1, 0, 1],
  yellow: [1, 1, 0],
  orange: [1, 0.5, 0],
  brown: [0.75, 0.5, 0.25],
  lime: [0.75, 1, 0],
  olive: [0.5, 0.5, 0],
  pink: [1, 0.75, 0.75],
  purple: [0.75, 0, 0.25],
  teal: [0, 0.5, 0.5],
  violet: [0.5, 0, 0.5],
};

/** UI のパレット (値はそのまま TikZ の色指定として使える xcolor 式) */
export const PALETTE = [
  { value: 'black', label: '黒' },
  { value: 'darkgray', label: '濃い灰' },
  { value: 'gray', label: '灰' },
  { value: 'lightgray', label: '薄い灰' },
  { value: 'white', label: '白' },
  { value: 'red', label: '赤' },
  { value: 'orange', label: '橙' },
  { value: 'yellow', label: '黄' },
  { value: 'green!60!black', label: '緑' },
  { value: 'teal', label: '青緑' },
  { value: 'cyan', label: '水色' },
  { value: 'blue', label: '青' },
  { value: 'violet', label: '紫' },
  { value: 'magenta', label: 'マゼンタ' },
  { value: 'brown', label: '茶' },
  { value: 'pink', label: 'ピンク' },
];

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const mix = (a, b, p) => a.map((v, i) => v * p + b[i] * (1 - p));

/** xcolor 式 ("blue", "green!60!black", "red!30", "#ff8800") を RGB に評価する */
export function evalColor(expr) {
  if (!expr) return null;
  if (expr.startsWith('#')) return hexToRgb(expr);
  const parts = expr.split('!');
  let rgb = XCOLOR_BASE[parts[0]] || hexToRgb(parts[0]);
  if (!rgb) return null;
  for (let i = 1; i < parts.length; i += 2) {
    const pct = Number(parts[i]) / 100;
    const other = i + 1 < parts.length ? XCOLOR_BASE[parts[i + 1]] || [1, 1, 1] : [1, 1, 1];
    rgb = mix(rgb, other, pct);
  }
  return rgb;
}

/** 色 + 濃さ (tint, 0..100) を CSS の色に */
export function cssColor(color, tint = 100) {
  const rgb = evalColor(color) || [0, 0, 0];
  const t = mix(rgb, [1, 1, 1], tint / 100);
  return `rgb(${t.map((v) => Math.round(v * 255)).join(',')})`;
}

/**
 * TikZ 出力時の色名を管理する. 任意色 (#rrggbb) は \definecolor で名前を付ける.
 */
export class ColorRegistry {
  constructor() {
    this.custom = new Map(); // hex -> name
  }

  name(color, tint = 100) {
    let base = color;
    if (color.startsWith('#')) {
      const hex = color.slice(1).toUpperCase();
      if (!this.custom.has(hex)) {
        this.custom.set(hex, `mycolor${String.fromCharCode(65 + this.custom.size)}`);
      }
      base = this.custom.get(hex);
    }
    return tint >= 100 ? base : `${base}!${Math.round(tint)}`;
  }

  definitions() {
    return [...this.custom].map(([hex, name]) => `\\definecolor{${name}}{HTML}{${hex}}`);
  }
}

/* ---------------- 線 ---------------- */

export const LINE_WIDTHS = [
  { value: 'ultra thin', pt: 0.1, label: '極細' },
  { value: 'very thin', pt: 0.2, label: 'とても細い' },
  { value: 'thin', pt: 0.4, label: '標準' },
  { value: 'semithick', pt: 0.6, label: 'やや太い' },
  { value: 'thick', pt: 0.8, label: '太い' },
  { value: 'very thick', pt: 1.2, label: 'とても太い' },
  { value: 'ultra thick', pt: 1.6, label: '極太' },
];

export const lineWidthPt = (value) => (LINE_WIDTHS.find((w) => w.value === value) || LINE_WIDTHS[2]).pt;

/** 破線パターン. pattern は pt 単位 (lw は線幅) */
export const DASHES = [
  { value: 'solid', label: '実線', pattern: null },
  { value: 'dashed', label: '破線', pattern: () => [3, 3] },
  { value: 'densely dashed', label: '細かい破線', pattern: () => [3, 2] },
  { value: 'loosely dashed', label: '粗い破線', pattern: () => [3, 6] },
  { value: 'dotted', label: '点線', pattern: (lw) => [lw, 2] },
  { value: 'densely dotted', label: '細かい点線', pattern: (lw) => [lw, 1] },
  { value: 'loosely dotted', label: '粗い点線', pattern: (lw) => [lw, 4] },
  { value: 'dash dot', label: '一点鎖線', pattern: (lw) => [3, 2, lw, 2] },
];

export const ARROWS = [
  { value: 'none', label: 'なし' },
  { value: '->', label: '終点 →' },
  { value: '<-', label: '始点 ←' },
  { value: '<->', label: '両端 ↔' },
];

export const ARROW_HEADS = [
  { value: 'to', label: '標準' },
  { value: 'Stealth', label: 'Stealth' },
  { value: 'Latex', label: 'Latex' },
];

/**
 * 矢印の TikZ オプション. arrows.meta が必要かも返す.
 * 標準の矢印 (->) も arrows.meta を読み込んで使う (読み込むかどうかで -> の形が変わるため、いつも同じ形にする)
 */
export function arrowOption(arrow, head) {
  if (!arrow || arrow === 'none') return null;
  if (head === 'to' || !head) return { option: arrow, library: 'arrows.meta' };
  const tip = `{${head}}`;
  const option = { '->': `-${tip}`, '<-': `${tip}-`, '<->': `${tip}-${tip}` }[arrow];
  return { option, library: 'arrows.meta' };
}

/* ---------------- 文字 ---------------- */

export const FONT_SIZES = [
  { value: 'tiny', pt: 5, label: '極小' },
  { value: 'scriptsize', pt: 7, label: 'かなり小さい' },
  { value: 'footnotesize', pt: 8, label: '小さい' },
  { value: 'small', pt: 9, label: 'やや小さい' },
  { value: 'normalsize', pt: 10, label: '標準' },
  { value: 'large', pt: 12, label: 'やや大きい' },
  { value: 'Large', pt: 14.4, label: '大きい' },
  { value: 'LARGE', pt: 17.28, label: 'かなり大きい' },
  { value: 'huge', pt: 20.74, label: 'とても大きい' },
  { value: 'Huge', pt: 24.88, label: '最大' },
];

/** 文字サイズの選択肢 (画面には日本語の名前と大きさを出す) */
export const FONT_SIZE_OPTIONS = FONT_SIZES.map((f) => ({ value: f.value, label: `${f.label} (${Math.round(f.pt)}pt)` }));

export const fontSizePt = (value) => (FONT_SIZES.find((f) => f.value === value) || FONT_SIZES[4]).pt;

/** ノードの配置 (TikZ の above / below left など). dx, dy は y 上向きの方向 */
export const POSITIONS = [
  { value: 'center', label: '中央', dx: 0, dy: 0 },
  { value: 'above', label: '上', dx: 0, dy: 1 },
  { value: 'below', label: '下', dx: 0, dy: -1 },
  { value: 'left', label: '左', dx: -1, dy: 0 },
  { value: 'right', label: '右', dx: 1, dy: 0 },
  { value: 'above left', label: '左上', dx: -1, dy: 1 },
  { value: 'above right', label: '右上', dx: 1, dy: 1 },
  { value: 'below left', label: '左下', dx: -1, dy: -1 },
  { value: 'below right', label: '右下', dx: 1, dy: -1 },
];

export const positionInfo = (value) => POSITIONS.find((p) => p.value === value) || POSITIONS[0];

/** 方向ベクトルを 8 方向の配置名に丸める */
export function directionToPosition(dx, dy) {
  if (Math.hypot(dx, dy) < 1e-9) return 'above';
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const sector = ((Math.round(angle / 45) % 8) + 8) % 8;
  return ['right', 'above right', 'above', 'above left', 'left', 'below left', 'below', 'below right'][sector];
}

export const TEXT_MODES = [
  { value: 'auto', label: '自動判定' },
  { value: 'math', label: '数式' },
  { value: 'text', label: 'テキスト' },
];

/** Unicode 記号 → 数式モードの TeX コマンド */
const UNICODE_TO_TEX = {
  α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ε: '\\varepsilon', ζ: '\\zeta', η: '\\eta',
  θ: '\\theta', ι: '\\iota', κ: '\\kappa', λ: '\\lambda', μ: '\\mu', ν: '\\nu', ξ: '\\xi', π: '\\pi',
  ρ: '\\rho', σ: '\\sigma', τ: '\\tau', υ: '\\upsilon', φ: '\\varphi', χ: '\\chi', ψ: '\\psi', ω: '\\omega',
  Γ: '\\Gamma', Δ: '\\Delta', Θ: '\\Theta', Λ: '\\Lambda', Ξ: '\\Xi', Π: '\\Pi', Σ: '\\Sigma',
  Φ: '\\Phi', Ψ: '\\Psi', Ω: '\\Omega',
  '°': '^\\circ', '×': '\\times', '·': '\\cdot', '÷': '\\div', '±': '\\pm', '≤': '\\leq', '≥': '\\geq',
  '≠': '\\neq', '≒': '\\fallingdotseq', '≈': '\\approx', '∞': '\\infty', '∠': '\\angle ', '△': '\\triangle ',
  '⊥': '\\perp', '∥': '\\parallel', '√': '\\sqrt', '′': "'", '−': '-',
  '≦': '\\leqq', '≧': '\\geqq', '∽': '\\backsim', '∴': '\\therefore', '∵': '\\because',
};

const MATH_UNICODE = new RegExp(`[${Object.keys(UNICODE_TO_TEX).join('')}]`);

/**
 * 自動判定: 入力が数式 (数字・変数・記号) か文章かを規則ベースで判定する.
 * 'math' | 'text' | 'raw' ($ を含み、書かれたまま使う) を返す.
 */
export function detectTextMode(text) {
  const t = text.trim();
  if (!t) return 'text';
  if (t.includes('$')) return 'raw';
  const stripped = t.replace(new RegExp(MATH_UNICODE.source, 'g'), '');
  // 日本語などを含む → 文章
  if (/[^\x00-\x7F]/.test(stripped)) return 'text';
  // TeX コマンドや上付き・下付き → 数式
  if (/\\[A-Za-z]+|[\^_]/.test(t)) return 'math';
  // 普通の英単語 (Hello, point など: 4 文字以上で小文字を 3 つ以上含む) や複数の単語 → 文章
  // ABCD のような大文字の並び (頂点名) や \theta などのコマンドは数式のまま
  const words = t.match(/\\?[A-Za-z]+/g) || [];
  if (words.some((w) => !w.startsWith('\\') && w.length >= 4 && (w.match(/[a-z]/g) || []).length >= 3)) return 'text';
  if (/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(t)) return 'text';
  // 数字・変数・演算子 (と θ などの数式記号) のみ → 数式
  if (/^[A-Za-z0-9\s+\-*/=<>()[\].,'|!:;{}]*$/.test(stripped)) return 'math';
  return 'text';
}

export function resolveTextMode(text, mode) {
  return !mode || mode === 'auto' ? detectTextMode(text) : mode;
}

const TEXT_ESCAPES = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#',
  '%': '\\%', _: '\\_', '^': '\\^{}', '~': '\\~{}',
};

export const escapeTeX = (text) => text.replace(/[\\{}$&#%_^~]/g, (c) => TEXT_ESCAPES[c]);

export function unicodeToMath(text) {
  let out = '';
  for (const ch of text) {
    const cmd = UNICODE_TO_TEX[ch];
    if (!cmd) out += ch;
    else out += /^\\[A-Za-z]+$/.test(cmd) ? `${cmd} ` : cmd;
  }
  // "\theta x" のような後続空白は残し、末尾だけ除く
  return out.replace(/\s+$/, '').replace(/\s+([}^_)])/g, '$1');
}

/** ラベル文字列を TikZ ノードの中身に変換する */
export function labelToTeX(text, mode = 'auto') {
  const t = String(text ?? '').trim();
  if (!t) return '';
  const m = resolveTextMode(t, mode);
  if (m === 'raw') return t;
  if (m === 'math') return t.includes('$') ? t : `$${unicodeToMath(t)}$`;
  return escapeTeX(t);
}

export const needsUnicodeEngine = (source) => /[^\x00-\x7F]/.test(source.replace(/%.*$/gm, ''));

/* ---------------- 画面表示用の簡易 TeX レンダリング ---------------- */

const TEX_SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
  rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ',
  Omega: 'Ω', times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥',
  neq: '≠', ne: '≠', approx: '≈', fallingdotseq: '≒', infty: '∞', angle: '∠', triangle: '△', perp: '⊥',
  parallel: '∥', circ: '°', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', in: '∈',
  sin: 'sin', cos: 'cos', tan: 'tan', log: 'log', ln: 'ln', exp: 'exp', lim: 'lim', sum: 'Σ', int: '∫',
  prime: '′', ldots: '…', cdots: '⋯', quad: '  ', qquad: '    ', ',': ' ', ';': ' ', ':': ' ', '!': '',
  ell: 'ℓ', partial: '∂', nabla: '∇', hbar: 'ℏ', equiv: '≡', sim: '∼', simeq: '≃', propto: '∝',
  therefore: '∴', because: '∵', subset: '⊂', supset: '⊃', cup: '∪', cap: '∩', forall: '∀', exists: '∃',
  leftrightarrow: '↔', Leftrightarrow: '⇔', mapsto: '↦', cong: '≅', parallelogram: '▱', square: '□',
  leqq: '≦', geqq: '≧', backsim: '∽', ni: '∋', notin: '∉', emptyset: '∅', varnothing: '∅', Leftarrow: '⇐',
  frown: '⌒', iint: '∬', oint: '∮', prod: 'Π', binom: '',
  '{': '{', '}': '}', '%': '%', '$': '$', '&': '&', '#': '#', _: '_', textbackslash: '\\',
};

const UPRIGHT_COMMANDS = new Set(['sin', 'cos', 'tan', 'log', 'ln', 'exp', 'lim']);

/**
 * TeX のラベルを「runs」に分解する (画面の SVG 用の近似表示).
 * run = { text, italic, shift } (shift: 1 上付き / -1 下付き / 0)
 */
export function texToRuns(tex) {
  const runs = [];
  const push = (text, italic, shift) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last.italic === italic && last.shift === shift) last.text += text;
    else runs.push({ text, italic, shift });
  };

  // 結合文字 (矢印・上線) は直前の文字と同じ run に入れる
  const attach = (mark) => {
    const last = runs[runs.length - 1];
    if (last) last.text += mark;
  };

  let i = 0;
  let math = false;

  const readGroup = () => {
    // { ... } または 1 文字/1 コマンドを読む
    if (tex[i] === '{') {
      let depth = 1;
      const start = ++i;
      while (i < tex.length && depth > 0) {
        if (tex[i] === '{') depth++;
        else if (tex[i] === '}') depth--;
        i++;
      }
      return tex.slice(start, i - 1);
    }
    if (tex[i] === '\\') {
      const m = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
      i += m[0].length;
      return m[0];
    }
    return tex[i++] ?? '';
  };

  const renderInline = (src, shift) => {
    for (const run of texToRuns(math ? `$${src}$` : src)) push(run.text, run.italic, shift || run.shift);
  };

  while (i < tex.length) {
    const ch = tex[i];
    if (ch === '$') {
      math = !math;
      i++;
    } else if (ch === '\\') {
      const m = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
      i += m[0].length;
      const name = m[1];
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        const num = readGroup();
        const den = readGroup();
        renderInline(num.length > 1 ? `(${num})` : num, 0);
        push('/', false, 0);
        renderInline(den.length > 1 ? `(${den})` : den, 0);
      } else if (name === 'sqrt') {
        const arg = readGroup();
        push('√', false, 0);
        renderInline(arg.length > 1 ? `(${arg})` : arg, 0);
      } else if (['text', 'mathrm', 'textrm', 'mathbf', 'textbf', 'operatorname'].includes(name)) {
        push(readGroup(), false, 0);
      } else if (name === 'vec' || name === 'overrightarrow') {
        // 結合文字の矢印 (a⃗) で近似
        renderInline(readGroup(), 0);
        attach('\u20D7');
      } else if (name === 'overline' || name === 'bar') {
        const arg = readGroup();
        for (const run of texToRuns(math ? `$${arg}$` : arg)) push([...run.text].map((c) => `${c}\u0305`).join(''), run.italic, run.shift);
      } else if (name === 'hat') {
        renderInline(readGroup(), 0);
        attach('\u0302');
      } else if (name in TEX_SYMBOLS) {
        const sym = TEX_SYMBOLS[name];
        // \sin x のような関数名の後ろには少し空きを入れる
        push(UPRIGHT_COMMANDS.has(name) ? `${sym}\u2009` : sym, math && !UPRIGHT_COMMANDS.has(name) && /^[α-ω]$/.test(sym), 0);
      } else if (name === 'left' || name === 'right' || name === 'displaystyle') {
        // 無視
      } else {
        push(name, false, 0);
      }
    } else if (math && (ch === '^' || ch === '_')) {
      i++;
      const shift = ch === '^' ? 1 : -1;
      const arg = readGroup();
      if (arg === '\\circ') push('°', false, 0);
      else for (const run of texToRuns(`$${arg}$`)) push(run.text, run.italic, shift);
    } else if (ch === '{' || ch === '}') {
      i++;
    } else if (ch === '~') {
      push(' ', false, 0);
      i++;
    } else if (math && /\s/.test(ch)) {
      // 数式中の空白は TeX と同じく無視する
      i++;
    } else if (math && /[+\-=<>]/.test(ch)) {
      // 数式の演算子: マイナスは − にし、2 項演算子の前後に少し空きを入れる
      const sym = ch === '-' ? '−' : ch;
      const prev = runs.length ? runs[runs.length - 1].text.trimEnd().slice(-1) : '';
      const unary = (ch === '-' || ch === '+') && (!prev || /[(=+−<>,[{]/.test(prev));
      push(unary ? sym : `\u2009${sym}\u2009`, false, 0);
      i++;
    } else {
      push(ch, math && /[A-Za-z]/.test(ch), 0);
      i++;
    }
  }
  return runs;
}

const SUPERSCRIPTS = { ...Object.fromEntries([...'0123456789'].map((c, i) => [c, '⁰¹²³⁴⁵⁶⁷⁸⁹'[i]])), '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', ...Object.fromEntries([...'abcdefghijklmnoprstuvwxyz'].map((c, i) => [c, [...'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ'][i]])) };
const SUBSCRIPTS = { ...Object.fromEntries([...'0123456789'].map((c, i) => [c, '₀₁₂₃₄₅₆₇₈₉'[i]])), '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎' };

/**
 * ラベルを、画面の一覧などに出す読みやすい文字にする (TeX の書き方を見せない).
 * 例: "$\frac12$" → "1/2", "a^2 + b^2" → "a² + b²", "$\theta$" → "θ"
 */
export function plainText(text, mode = 'auto') {
  const tex = labelToTeX(String(text ?? ''), mode);
  // 上付き同士・下付き同士が続くときは 1 つにまとめる
  const runs = [];
  for (const r of texToRuns(tex)) {
    const last = runs[runs.length - 1];
    if (last && r.shift && Math.sign(last.shift) === Math.sign(r.shift)) last.text += r.text;
    else runs.push({ ...r });
  }
  return runs
    .map((r) => {
      if (!r.shift) return r.text;
      const table = r.shift > 0 ? SUPERSCRIPTS : SUBSCRIPTS;
      return [...r.text].every((c) => table[c]) ? [...r.text].map((c) => table[c]).join('') : `${r.shift > 0 ? '^' : '_'}(${r.text})`;
    })
    .join('')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 白黒 (黒・灰・白) の色か */
export const isMonochrome = (color) => !color || ['black', 'darkgray', 'gray', 'lightgray', 'white'].includes(color);

/**
 * 線と塗りの色を白黒にする (白黒にする前に作った図を読み込むとき用).
 * 色付きの線は黒に、色付きの塗りは薄い灰色 (黒の 30% 以下) にする.
 */
export function toMonochromeStyle(style) {
  const out = { ...style };
  if (!isMonochrome(out.stroke)) out.stroke = 'black';
  if (!isMonochrome(out.fill)) {
    out.fill = 'black';
    out.fillTint = Math.min(out.fillTint ?? 30, 30);
  }
  return out;
}

/** amssymb が必要な記号 (高校の ≦ ≧ ≒ ∽ ∴ ∵、太字の ℝ など) */
const AMSSYMB = /\\(leqq|geqq|fallingdotseq|backsim|therefore|because|mathbb|varnothing|square|blacksquare|lesssim|gtrsim|nleqq|ngeqq|subsetneq|supsetneq|triangleq|smallsetminus)(?![A-Za-z])/;

/** 出力に amssymb の記号が入っているか (入っていればプリアンブルで読み込む) */
export const needsAmssymb = (source) => AMSSYMB.test(source.replace(/(^|[^\\])%.*$/gm, '$1'));

/* ---------------- ラベルを動かした量 ---------------- */

/**
 * 画面でドラッグして動かしたラベルの量 (pt, 右・上が正). el.labelShift[key] に入れる.
 * key は 'main' (要素のラベル) や 'e0' (多角形の 1 本目の辺のラベル) など
 */
export const labelShift = (obj, key = 'main') => {
  const v = obj?.labelShift?.[key];
  return v && (v.x || v.y) ? v : null;
};

/**
 * 動かした量を TikZ のノードのオプション (xshift, yshift) にする.
 * rotate: ノードを回した角度 (度). 回したあとの向きで書く (ノードのずらしは回転のあとに効くため)
 */
export function shiftOptions(shift, { rotate = 0 } = {}) {
  if (!shift) return [];
  const t = (rotate * Math.PI) / 180;
  const x = shift.x * Math.cos(t) + shift.y * Math.sin(t);
  const y = -shift.x * Math.sin(t) + shift.y * Math.cos(t);
  const r = (v) => Math.round(v * 10) / 10;
  const o = [];
  if (r(x)) o.push(`xshift=${r(x)}pt`);
  if (r(y)) o.push(`yshift=${r(y)}pt`);
  return o;
}
