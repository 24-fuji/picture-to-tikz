// 数式モード → LaTeX 変換 (DOM 非依存)

import { needsUnicodeEngine, unicodeToMath } from '../tex.js';
import { BLOCK_KINDS, blockName, alignAt, spaceLines } from './model.js';

/** 文章中の数式 ($...$, $$...$$, \(...\), \[...\]) と、エスケープ済みの記号を見つける */
const SEGMENT = /\\[\\$%&#_{}]|\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g;

/** MathLive (見たまま編集の欄) だけが使う命令 → 普通の LaTeX */
const MATHLIVE_COMMANDS = { mleft: '\\left', mright: '\\right', differentialD: '\\mathrm{d}', exponentialE: '\\mathrm{e}', imaginaryI: '\\mathrm{i}' };

/** 数式の中身を出力用にする: 空欄を消し、MathLive 固有の命令と Unicode 記号を TeX コマンドにする */
export function normalizeMath(src) {
  const plain = src.replace(/\\placeholder(\[[^\]]*\])?\{\}/g, '').replace(/\\([A-Za-z]+)/g, (m, name) => MATHLIVE_COMMANDS[name] ?? m);
  return unicodeToMath(plain);
}

/** 数式の区切りは残し、中身だけ変換する */
function convertSegment(seg) {
  if (seg.length === 2 && seg[0] === '\\') return seg; // \% \$ など
  const edge = seg.startsWith('$$') ? 2 : seg.startsWith('$') ? 1 : 2;
  return seg.slice(0, edge) + normalizeMath(seg.slice(edge, seg.length - edge)) + seg.slice(seg.length - edge);
}

/**
 * 文章ブロックの TeX.
 * 数式部分は Unicode 記号 (θ, ≤ など) を TeX コマンドにし、
 * それ以外の部分は autoEscape のとき & % # _ をエスケープする (\% のように書かれたものはそのまま).
 */
export function textToTeX(content, { autoEscape = true } = {}) {
  let out = '';
  let last = 0;
  const plain = (s) => (autoEscape ? s.replace(/[&%#_]/g, (c) => `\\${c}`) : s);
  for (const m of content.matchAll(SEGMENT)) {
    out += plain(content.slice(last, m.index));
    out += convertSegment(m[0]);
    last = m.index + m[0].length;
  }
  return out + plain(content.slice(last));
}

/** 数式ブロックの中身. 前後に $ や \[ \] が付いていれば外す */
export function stripMathDelimiters(src) {
  let t = src.trim();
  let m;
  if ((m = /^\$\$([\s\S]*)\$\$$/.exec(t)) || (m = /^\\\[([\s\S]*)\\\]$/.exec(t)) || (m = /^\$([^$]*)\$$/.exec(t))) t = m[1].trim();
  return t;
}

function mathBody(block) {
  return normalizeMath(stripMathDelimiters(block.content));
}

/** ブロック 1 つ分の行 */
export function blockToTeX(block, settings = {}) {
  const content = block.content.replace(/\r\n?/g, '\n');
  if (!content.trim()) return [];
  if (block.kind === 'space') {
    const n = spaceLines(content);
    return n ? [`\\vspace{${n}\\baselineskip}`] : [];
  }
  if (block.kind === 'text') return textToTeX(content.replace(/^\n+|\s+$/g, ''), settings).split('\n');
  const body = mathBody(block).split('\n');
  if (block.kind === 'align') {
    const lines = body.map((l) => alignAt(l.trim())).filter(Boolean);
    const rows = lines.map((l, i) => (i < lines.length - 1 && !/\\\\$/.test(l) ? `${l} \\\\` : l));
    return ['\\begin{align*}', ...rows.map((l) => `  ${l}`), '\\end{align*}'];
  }
  const rows = body.map((l) => `  ${l.trim()}`).filter((l) => l.trim());
  if (block.kind === 'equation') return ['\\begin{equation}', ...rows, '\\end{equation}'];
  return ['\\[', ...rows, '\\]'];
}

/**
 * 数式モードの文書全体を LaTeX に変換する.
 * 文章どうしの間は空行 (段落)、数式の前後は空行を入れず、文章の途中に数式が入った形にする.
 * @returns {{code: string, compileSource: string, needsLua: boolean, ranges: {id, start, end}[], requirements: string[], bodyLabel: string}}
 */
export function generateMath(doc, { standalone = true, comments = true } = {}) {
  const settings = doc.settings || {};
  const blocks = [];
  doc.blocks.forEach((b, i) => {
    const lines = blockToTeX(b, settings);
    if (lines.length) blocks.push({ id: b.id, kind: b.kind, name: blockName(b, i), lines });
  });
  const needsLua = blocks.some((b) => needsUnicodeEngine(b.lines.join('\n')));
  const width = Number(settings.width) || 12;
  const size = settings.size && settings.size !== 'normalsize' ? `\\${settings.size}` : '';

  const preamble = [];
  if (needsLua) preamble.push('\\usepackage{luatexja} % 日本語用 (LuaLaTeX でコンパイル)');
  preamble.push('\\usepackage{amsmath, amssymb}');

  /**
   * kind: 'full' (表示用の文書全体) | 'body' (本文のみ) | 'compile' (プレビュー用).
   * ブラウザ内の TeX (TikZJax) は tikzpicture の中身しか出力できないので、
   * プレビュー用だけ文章全体を 1 つの node に入れる (内容は同じ).
   */
  const build = (kind, withComments) => {
    const out = [];
    const ranges = [];
    const full = kind !== 'body';
    const wrap = kind === 'compile';
    const indent = full ? '  ' : '';
    if (kind === 'full') {
      out.push(`\\documentclass[varwidth=${width}cm, border=8pt]{standalone}`, ...preamble, '\\setlength{\\parindent}{0pt}', '\\begin{document}');
      if (size) out.push(`${indent}${size}`);
    } else if (wrap) {
      out.push('\\documentclass[tikz, border=8pt]{standalone}', ...preamble, '\\setlength{\\parindent}{0pt}', '\\begin{document}');
      out.push('\\begin{tikzpicture}', `\\node[anchor=north west, inner sep=0pt] {\\begin{minipage}{${width}cm}`);
      if (size) out.push(`${indent}${size}`);
    } else if (withComments) {
      out.push(`% プリアンブルに必要: ${preamble.map((l) => l.replace(/ %.*$/, '')).join(' ')}`);
      if (needsLua) out.push('% ※ 日本語を含むため LuaLaTeX でコンパイルしてください');
    }
    blocks.forEach((b, i) => {
      const prev = blocks[i - 1];
      // 文章どうし、余白の前後は段落を分ける
      if (prev && ((prev.kind === 'text' && b.kind === 'text') || prev.kind === 'space' || b.kind === 'space')) out.push('');
      const start = out.length + 1;
      if (withComments) out.push(`${indent}% ${b.name.replace(/\s+/g, ' ')}`);
      out.push(...b.lines.map((l) => (l ? `${indent}${l}` : l)));
      ranges.push({ id: b.id, start, end: out.length });
    });
    if (!blocks.length && withComments) out.push(`${indent}% (左の画面で文章や数式を書くとここにコードが出ます)`);
    if (wrap) out.push('\\end{minipage}};', '\\end{tikzpicture}');
    if (full) out.push('\\end{document}');
    return { text: `${out.join('\n')}\n`, ranges };
  };

  const shown = build(standalone ? 'full' : 'body', comments);
  return {
    code: shown.text,
    ranges: shown.ranges,
    compileSource: build('compile', false).text,
    needsLua,
    requirements: ['amsmath', 'amssymb'],
    bodyLabel: '本文のみ',
    codeLabel: 'LaTeX コード',
    baseName: 'math',
  };
}
