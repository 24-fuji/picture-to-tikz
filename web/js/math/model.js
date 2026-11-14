// 数式モードの文書定義 (DOM 非依存)

import { uid } from '../util.js';
import { plainText } from '../tex.js';

/** ブロックの種類: 文章は文と数式 ($...$) を混在して書ける */
export const BLOCK_KINDS = {
  text: { label: '文章', hint: '文中に数式を入れるには、右の記号ボタンか「文中に数式」(Alt+=) を押します', placeholder: '文章を入力', icon: 'mtext' },
  display: { label: '数式', hint: '別行立ての数式 (\\[ ... \\])。右の記号ボタンで分数や根号などを入れられます', placeholder: '', icon: 'mdisplay' },
  equation: { label: '番号付き数式', hint: '式番号が付く数式 (equation)', placeholder: '', icon: 'mequation' },
  align: { label: '複数行の数式', hint: 'Enter で次の行。各行の最初の = (≤ などでも可) で位置をそろえます (align*)', placeholder: '', icon: 'malign' },
  space: { label: '余白', hint: '解答を書く欄などの空き。高さを行数で決めます', placeholder: '', icon: 'mspace' },
};

/** 余白ブロックの行数 (内容は行数の文字列) */
export const spaceLines = (content) => {
  const n = parseFloat(content);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 40) : 0;
};

export const WIDTHS = [8, 10, 12, 14, 16];

/** 最初の版のサンプル (英語) が自動保存に残っていたときの日本語訳 */
const OLD_SAMPLE_TEXT = {
  'The solutions of the quadratic equation $ax^2 + bx + c = 0$ ($a \\neq 0$) are given by': '二次方程式 $ax^2 + bx + c = 0$ ($a \\neq 0$) の解は',
  'where $D = b^2 - 4ac$ is the discriminant: two real roots if $D > 0$, a double root if $D = 0$.': 'である。$D = b^2 - 4ac$ を判別式といい、$D > 0$ のとき異なる 2 つの実数解、$D = 0$ のとき重解をもつ。',
  'Expand $(x+1)^2$ and complete the square:': '$(x+1)^2$ を展開すると',
};

/** 英語のサンプル文を日本語にする (それ以外はそのまま) */
export function localizeMathDoc(doc) {
  for (const b of doc.blocks) if (OLD_SAMPLE_TEXT[b.content]) b.content = OLD_SAMPLE_TEXT[b.content];
  return doc;
}

export function createMathDoc() {
  return {
    settings: { width: 12, size: 'normalsize', autoEscape: true },
    blocks: [],
  };
}

export function createBlock(kind = 'text', content = '') {
  return { id: uid('m'), kind, name: '', content: kind === 'space' && !content ? '3' : content };
}

export function blockName(block, index) {
  if (block.name) return block.name;
  if (block.kind === 'space') return `余白 ${index + 1} (${spaceLines(block.content)} 行)`;
  // 見出しは読みやすい形で (数式は x² のように. TeX の書き方は見せない)
  const first = block.content.trim().split('\n')[0];
  const head = plainText(block.kind === 'text' ? first : `$${first}$`).slice(0, 16);
  return `${BLOCK_KINDS[block.kind]?.label ?? '数式'} ${index + 1}${head ? ` (${head})` : ''}`;
}

/**
 * 文章の内容を、普通の文字 {text} と文中の数式 {math} ($...$ の中身) に分ける.
 * \$ や $$...$$ は文字のまま残す.
 */
export function splitInlineMath(content) {
  const parts = [];
  let last = 0;
  for (const m of content.matchAll(/\\[\\$]|\$\$[\s\S]*?\$\$|\$([^$]*)\$/g)) {
    if (m[1] === undefined) continue;
    if (m.index > last) parts.push({ text: content.slice(last, m.index) });
    parts.push({ math: m[1] });
    last = m.index + m[0].length;
  }
  if (last < content.length) parts.push({ text: content.slice(last) });
  return parts;
}

/**
 * 数式の 1 行を先頭から調べ、かっこ・環境・{} の外 (深さ 0) で test が真になる最初の位置を返す.
 * \left( \right) と \begin \end も 1 段の深さとして数える.
 */
function findTopLevel(line, test) {
  let depth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const rest = line.slice(i);
    if (depth === 0 && test(rest)) return i;
    const cmd = /^\\(?:[A-Za-z]+|.)/.exec(rest);
    if (cmd) {
      if (cmd[0] === '\\left' || cmd[0] === '\\begin') depth += 1;
      else if (cmd[0] === '\\right' || cmd[0] === '\\end') depth -= 1;
      i += cmd[0].length - 1;
      // \left< などの区切り記号は関係記号として扱わない
      const delim = /^\\(left|right)$/.test(cmd[0]) && /^\s*(\\(?:[A-Za-z]+|.)|.)/.exec(line.slice(i + 1));
      if (delim) i += delim[0].length;
    } else if (line[i] === '{') depth += 1;
    else if (line[i] === '}') depth -= 1;
  }
  return -1;
}

const RELATION = /^(?:[=<>]|\\(?:leq?|geq?|neq?|leqq|geqq|ll|gg|approx|equiv|sim|simeq|cong|propto|Rightarrow|Leftrightarrow|iff|implies)(?![A-Za-z]))/;

/**
 * 複数行の数式の 1 行に位置合わせの & を入れる: かっこの外にある最初の = や ≤ の前.
 * すでに & があればそのまま.
 */
export function alignAt(line) {
  if (findTopLevel(line, (r) => r[0] === '&') >= 0) return line;
  const i = findTopLevel(line, (r) => RELATION.test(r));
  if (i < 0) return line;
  const before = line.slice(0, i).trimEnd();
  return `${before}${before ? ' ' : ''}&${line.slice(i)}`;
}

/**
 * 複数行の数式の各行 (編集画面に出す形).
 * 行末の \\ と位置合わせの & は出力時に付け直すので外す (行列の中の & は残す).
 */
export function alignLines(content) {
  return content.split('\n').map((raw) => {
    let line = raw.replace(/\\\\\s*$/, '');
    for (let i; (i = findTopLevel(line, (r) => r[0] === '&')) >= 0; ) line = line.slice(0, i) + line.slice(i + 1);
    return line.replace(/\s+/g, ' ').trim();
  });
}

/**
 * 記号パレット (MathLive の挿入テンプレート).
 * #0 は選択中の部分 (なければ空欄)、#? は空欄、#@ は直前の文字 (x² の x など).
 * 3 つ目の要素があればボタンにその文字を出し、なければテンプレートを数式として描く.
 *
 * 高校の教科書の表記に合わせる: 不等号は ≦ ≧、ほぼ等しいは ≒、log は底を明示 (底のない log は数学Ⅲの自然対数)、
 * 指数関数は e^x、順列・組合せは nPr・nCr. 大学以降で使う書き方 (Π, exp, ln, 二項係数, ∀ など) は最後のまとまりに分ける.
 * 太字の R・Q・N・Z・C は高校でも使うことがあるので「矢印・その他」に置く.
 */
export const SYMBOL_GROUPS = [
  {
    title: '分数・根号・指数',
    wide: true,
    items: [
      ['\\frac{#0}{#?}', '分数'],
      ['\\sqrt{#0}', '平方根'],
      ['\\sqrt[#?]{#0}', 'n 乗根'],
      ['#@^{#?}', '累乗 (上付き)'],
      ['#@_{#?}', '添字 (下付き)'],
      ['#@_{#?}^{#?}', '添字と累乗'],
      ["#@'", '導関数 (′)'],
      ['\\text{#0}', '数式の中の普通の文字', '文字'],
    ],
  },
  {
    title: '関数・対数',
    wide: true,
    items: [
      ['\\sin #0', 'sin'],
      ['\\cos #0', 'cos'],
      ['\\tan #0', 'tan'],
      ['\\log_{#?}#0', '対数 (底を明示)'],
      ['\\log #0', '自然対数 (数学Ⅲ: 底 e を省略)'],
      ['e^{#0}', '指数関数 e の累乗'],
      ['\\left|#0\\right|', '絶対値'],
    ],
  },
  {
    title: '数列・極限・微分積分',
    wide: true,
    items: [
      ['\\sum_{k=1}^{#?}#0', '数列の和 (Σ)'],
      ['\\sum_{#?}^{#?}#0', '数列の和 (範囲を指定)'],
      ['\\lim_{n\\to\\infty}#0', '数列の極限'],
      ['\\lim_{x\\to #?}#0', '関数の極限'],
      ['\\frac{d#0}{dx}', '微分 (d/dx)'],
      ['\\int_{#?}^{#?}#0\\,dx', '定積分'],
      ['\\int #0\\,dx', '不定積分'],
      ['\\left[#0\\right]_{#?}^{#?}', '定積分の計算 [F(x)]'],
    ],
  },
  {
    title: '場合の数・確率',
    wide: true,
    items: [
      ['{}_{#?}\\mathrm{P}_{#?}', '順列 (nPr)'],
      ['{}_{#?}\\mathrm{C}_{#?}', '組合せ (nCr)'],
      ['#@!', '階乗'],
      ['\\overline{#0}', '余事象・補集合 (上線)'],
    ],
  },
  {
    title: 'かっこ',
    wide: true,
    items: [
      ['\\left(#0\\right)', '丸かっこ (大きさ自動)'],
      ['\\left[#0\\right]', '角かっこ (大きさ自動)'],
      ['\\left\\{#0\\right\\}', '波かっこ (大きさ自動)'],
      ['\\begin{cases}#0 & #?\\\\ #? & #?\\end{cases}', '場合分け'],
    ],
  },
  {
    title: 'ベクトル・図形',
    wide: true,
    items: [
      ['\\vec{#0}', 'ベクトル'],
      ['\\overrightarrow{#0}', 'ベクトル (AB→)'],
      ['\\left(#0, #?\\right)', '成分・座標'],
      ['\\overline{#0}', '共役な複素数・上線'],
      ['\\overset{\\frown}{#0}', '弧'],
      ['\\dot{#0}', '循環小数の点'],
      ['\\begin{pmatrix}#0 & #?\\\\ #? & #?\\end{pmatrix}', '行列 (数学C)'],
    ],
  },
  {
    title: 'ギリシャ文字',
    items: [
      ['\\alpha', 'α'], ['\\beta', 'β'], ['\\gamma', 'γ'], ['\\delta', 'δ'], ['\\varepsilon', 'ε'], ['\\zeta', 'ζ'], ['\\eta', 'η'], ['\\theta', 'θ'],
      ['\\kappa', 'κ'], ['\\lambda', 'λ'], ['\\mu', 'μ'], ['\\nu', 'ν'], ['\\xi', 'ξ'], ['\\pi', 'π'], ['\\rho', 'ρ'], ['\\sigma', 'σ'],
      ['\\tau', 'τ'], ['\\varphi', 'φ'], ['\\chi', 'χ'], ['\\psi', 'ψ'], ['\\omega', 'ω'], ['\\Gamma', 'Γ'], ['\\Delta', 'Δ'], ['\\Theta', 'Θ'],
      ['\\Lambda', 'Λ'], ['\\Pi', 'Π'], ['\\Sigma', 'Σ'], ['\\Phi', 'Φ'], ['\\Psi', 'Ψ'], ['\\Omega', 'Ω'],
    ].map(([t, g]) => [t, t, g]),
  },
  {
    title: '演算・関係',
    items: [
      ['\\times', '×'], ['\\cdot', '·'], ['\\div', '÷'], ['\\pm', '±'], ['\\mp', '∓'], ['\\leqq', '≦'], ['\\geqq', '≧'], ['\\neq', '≠'],
      ['\\fallingdotseq', '≒'], ['\\equiv', '≡'], ['\\backsim', '∽'], ['\\infty', '∞'], ['\\in', '∈'], ['\\ni', '∋'], ['\\notin', '∉'], ['\\subset', '⊂'],
      ['\\supset', '⊃'], ['\\cup', '∪'], ['\\cap', '∩'], ['\\emptyset', '∅'],
    ].map(([t, g]) => [t, t, g]),
  },
  {
    title: '矢印・その他',
    items: [
      ['\\to', '→'], ['\\Rightarrow', '⇒'], ['\\Leftarrow', '⇐'], ['\\Leftrightarrow', '⇔'],
      ['\\angle', '∠'], ['\\triangle', '△'], ['\\perp', '⊥'], ['\\parallel', '∥'], ['#@^{\\circ}', '°'], ['\\ldots', '…'], ['\\cdots', '⋯'], ['\\therefore', '∴'], ['\\because', '∵'],
      ['\\mathbb{R}', 'ℝ'], ['\\mathbb{N}', 'ℕ'], ['\\mathbb{Z}', 'ℤ'], ['\\mathbb{Q}', 'ℚ'], ['\\mathbb{C}', 'ℂ'],
    ].map(([t, g]) => [t, t.replace('#@', ''), g]),
  },
  {
    title: '大学以降：演算・関数',
    wide: true,
    items: [
      ['\\prod_{#?}^{#?}#0', '総積 (Π)'],
      ['\\exp #0', 'exp (指数関数)'],
      ['\\ln #0', 'ln (自然対数)'],
      ['\\binom{#0}{#?}', '二項係数'],
      ['\\oint_{#?}#0', '周回積分'],
      ['\\iint #0\\,dx\\,dy', '重積分'],
      ['\\frac{\\partial #0}{\\partial #?}', '偏微分'],
      ['\\left\\|#0\\right\\|', 'ノルム'],
      ['\\hat{#0}', 'ハット'],
      ['\\tilde{#0}', 'チルダ'],
      ['\\begin{pmatrix}#0 & #? & #?\\\\ #? & #? & #?\\\\ #? & #? & #?\\end{pmatrix}', '3×3 行列'],
      ['\\begin{bmatrix}#0 & #?\\\\ #? & #?\\end{bmatrix}', '角かっこの行列'],
      ['\\begin{vmatrix}#0 & #?\\\\ #? & #?\\end{vmatrix}', '行列式'],
      ['\\begin{pmatrix}#0\\\\ #?\\end{pmatrix}', '列ベクトル'],
    ],
  },
  {
    title: '大学以降：記号',
    items: [
      ['\\leq', '≤'], ['\\geq', '≥'], ['\\approx', '≈'], ['\\sim', '∼'], ['\\simeq', '≃'], ['\\propto', '∝'], ['\\subseteq', '⊆'], ['\\setminus', '∖'],
      ['\\forall', '∀'], ['\\exists', '∃'], ['\\neg', '¬'], ['\\land', '∧'], ['\\lor', '∨'], ['\\mapsto', '↦'], ['\\leftarrow', '←'], ['\\partial', '∂'],
      ['\\nabla', '∇'],
    ].map(([t, g]) => [t, t, g]),
  },
];
