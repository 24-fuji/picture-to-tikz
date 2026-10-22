// 数式モードの文書定義 (DOM 非依存)

import { uid } from '../util.js';

/** ブロックの種類: 文章はテキストと数式 ($...$) を混在して書ける */
export const BLOCK_KINDS = {
  text: { label: '文章', hint: '文章の中に $x^2$ のように数式を混ぜて書けます', placeholder: '例: 二次方程式 $ax^2+bx+c=0$ の解は次の式で表せる。', icon: 'mtext' },
  display: { label: '数式', hint: '別行立ての数式 (\\[ ... \\])', placeholder: '例: x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}', icon: 'mdisplay' },
  equation: { label: '番号付き数式', hint: '式番号が付く数式 (equation)', placeholder: '例: E = mc^2', icon: 'mequation' },
  align: { label: '複数行の数式', hint: '改行ごとに 1 行。& で位置をそろえる (align*)', placeholder: '例:\nf(x) &= (x+1)^2 \\\\\n&= x^2 + 2x + 1', icon: 'malign' },
};

export const WIDTHS = [8, 10, 12, 14, 16];

export function createMathDoc() {
  return {
    settings: { width: 12, size: 'normalsize', autoEscape: true },
    blocks: [],
  };
}

export function createBlock(kind = 'text', content = '') {
  return { id: uid('m'), kind, name: '', content };
}

export function blockName(block, index) {
  if (block.name) return block.name;
  const head = block.content.trim().split('\n')[0].slice(0, 16);
  return `${BLOCK_KINDS[block.kind]?.label ?? '数式'} ${index + 1}${head ? ` (${head})` : ''}`;
}

/** 記号パレット. $0 は挿入後のカーソル位置 */
export const SYMBOL_GROUPS = [
  {
    title: '構造',
    wide: true,
    items: [
      ['\\frac{$0}{}', '分数', 'a/b'],
      ['\\sqrt{$0}', '平方根', '√'],
      ['\\sqrt[n]{$0}', 'n 乗根', 'ⁿ√'],
      ['^{$0}', '上付き', 'xⁿ'],
      ['_{$0}', '下付き', 'xₙ'],
      ['\\sum_{i=1}^{n} $0', '総和', 'Σ'],
      ['\\int_{a}^{b} $0\\,dx', '積分', '∫'],
      ['\\lim_{x \\to \\infty} $0', '極限', 'lim'],
      ['\\left( $0 \\right)', '括弧 (大きさ自動)', '( )'],
      ['\\begin{pmatrix} $0 & \\\\ & \\end{pmatrix}', '行列', '行列'],
      ['\\begin{cases} $0 & (\\text{のとき}) \\\\ & (\\text{のとき}) \\end{cases}', '場合分け', '{'],
      ['\\overrightarrow{$0}', 'ベクトル', 'AB→'],
      ['\\binom{$0}{}', '二項係数', 'C'],
      ['\\text{$0}', '数式内の文字', 'T'],
    ],
  },
  {
    title: 'ギリシャ文字',
    items: [
      ['\\alpha', 'α'], ['\\beta', 'β'], ['\\gamma', 'γ'], ['\\delta', 'δ'], ['\\varepsilon', 'ε'], ['\\theta', 'θ'], ['\\lambda', 'λ'], ['\\mu', 'μ'],
      ['\\pi', 'π'], ['\\rho', 'ρ'], ['\\sigma', 'σ'], ['\\varphi', 'φ'], ['\\omega', 'ω'], ['\\Delta', 'Δ'], ['\\Sigma', 'Σ'], ['\\Omega', 'Ω'],
    ].map(([t, g]) => [t, t, g]),
  },
  {
    title: '演算・関係',
    items: [
      ['\\times', '×'], ['\\cdot', '·'], ['\\div', '÷'], ['\\pm', '±'], ['\\leq', '≤'], ['\\geq', '≥'], ['\\neq', '≠'], ['\\approx', '≈'],
      ['\\equiv', '≡'], ['\\propto', '∝'], ['\\infty', '∞'], ['\\in', '∈'], ['\\subset', '⊂'], ['\\cup', '∪'], ['\\cap', '∩'], ['\\forall', '∀'], ['\\exists', '∃'],
    ].map(([t, g]) => [t, t, g]),
  },
  {
    title: '矢印・その他',
    items: [
      ['\\to', '→'], ['\\Rightarrow', '⇒'], ['\\Leftrightarrow', '⇔'], ['\\mapsto', '↦'], ['\\partial', '∂'], ['\\nabla', '∇'], ['\\angle', '∠'], ['\\triangle', '△'],
      ['\\perp', '⊥'], ['\\parallel', '∥'], ['^\\circ', '°'], ['\\ldots', '…'], ['\\therefore', '∴'], ['\\sin', 'sin'], ['\\cos', 'cos'], ['\\log', 'log'],
    ].map(([t, g]) => [t, t, g]),
  },
];
