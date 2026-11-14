// 画面に描くラベル (TikZ のノードの中身) を、TeX と同じ寸法で組む.
//
// 数式・英字は MathLive の組版を使う (KaTeX のフォント = Computer Modern と同じ寸法で、TeX と同じ規則で組む).
// 和文は LuaLaTeX (luatexja, JFM ujis) と同じく、1 文字 = 0.962216em、高さ 0.88・深さ 0.12 (和文の字幅に対して)、
// 和文と英字・数式の間に 0.25 字の空き (xkanjiskip) を入れる.
// こうして求めた幅・高さ・深さから、TikZ と同じ規則でノードの位置を決める (renderLabel).
// MathLive の準備ができるまでは、文字の寸法を見積もって描く.

import { loadMathLive } from './richtext.js';

/** 和文 1 文字の幅 (em). luatexja は和文フォントを欧文の 0.962216 倍の大きさにする */
export const ZW = 0.962216;
const JA_HEIGHT = 0.88 * ZW;
const JA_DEPTH = 0.12 * ZW;
const XKANJISKIP = 0.25 * ZW;
/** 語の間の空白 (Latin Modern の 3.33pt / 10pt) */
const SPACE = 0.3333;
/** TikZ のノードの inner sep (0.3333em) */
export const INNER_SEP = 0.3333;

const CJK = /[　-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
const CJK_RUN = /([　-ヿ㐀-䶿一-鿿豈-﫿＀-￯]+)/;

let ml = null;
let ready = false;
const listeners = new Set();
const cache = new Map();

/** 準備ができたら (MathLive とフォントの読み込みが終わったら) 呼ぶ */
export function onLabelsReady(fn) {
  if (ready) fn();
  else listeners.add(fn);
}

export const labelsReady = () => ready;

let starting = null;
/** MathLive とフォントを読み込む (1 回だけ) */
export function prepareLabels() {
  starting ??= (async () => {
    ml = await loadMathLive();
    // フォントの定義 (mathlive-static.css) を読み終えてから、フォントを読み込む
    const link = document.querySelector('link[href*="mathlive-static.css"]');
    if (link && !link.sheet) await new Promise((resolve) => link.addEventListener('load', resolve, { once: true }));
    const fonts = ['KaTeX_Main', 'italic 10px KaTeX_Math', 'KaTeX_AMS', 'KaTeX_Size1', 'KaTeX_Size2', 'bold 10px KaTeX_Main', 'italic 10px KaTeX_Main'];
    await Promise.all(fonts.map((f) => document.fonts.load(f.includes('px') ? f : `10px ${f}`).catch(() => {})));
    await document.fonts.ready;
    ready = true;
    cache.clear();
    for (const fn of listeners) fn();
    listeners.clear();
  })().catch((err) => console.warn('ラベルの準備に失敗しました', err));
  return starting;
}

/** TeX のラベル ("文字 $数式$ 文字") を文字と数式に分ける */
export function splitLabel(tex) {
  const parts = [];
  let buf = '';
  let math = false;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === '\\' && i + 1 < tex.length) {
      buf += c + tex[i + 1];
      i++;
    } else if (c === '$') {
      if (buf) parts.push({ math, text: buf });
      buf = '';
      math = !math;
    } else buf += c;
  }
  if (buf) parts.push({ math, text: buf });
  return parts;
}

/** MathLive の出力から高さ・深さ (em) を読む */
function strutMetrics(markup) {
  const h = markup.match(/class="ML__strut" style="height:([\d.]+)em/);
  const d = markup.match(/class="ML__strut--bottom" style="height:[\d.]+em;vertical-align:-([\d.]+)em/);
  return { h: h ? Number(h[1]) : 0, d: d ? Number(d[1]) : 0 };
}

/**
 * MathLive で TeX と同じ寸法になるよう、画面に描くときだけ書き方を変える (出力の TeX は変えない).
 * - lim などの添字: 文中の数式では TeX は右下に付ける (MathLive は真下に付けるので \nolimits を足す)
 * - \overrightarrow: MathLive の矢印は TeX より高く幅も広いので、同じ寸法になる \vec で描く
 * - \triangle: TeX と同じ形・寸法の \bigtriangleup で描く
 * - かっこの後の ^ _ : 下のとおり
 */
export function forMathLive(math) {
  return math
    .replace(/\\(lim|liminf|limsup|max|min|sup|inf|det|gcd|Pr)(?![A-Za-z])(?!\s*\\(?:no)?limits)/g, '\\$1\\nolimits')
    .replace(/\\overrightarrow(?![A-Za-z])/g, '\\vec')
    .replace(/\\triangle(?![A-Za-z])/g, '\\bigtriangleup')
    // かっこの直後の指数・添字: TeX は普通の文字と同じ高さに付けるが、MathLive はかっこの高さに合わせて上げる
    .replace(/(\\right)?([)\]|])(\s*)(?=[\^_])/g, (m, right, c, sp) => (right ? m : `${c}\\vphantom{x}${sp}`));
}

/**
 * 文字の大きさごとの数式の文字の大きさ (pt): [本文, 上付き・下付き, 2 段目の上付き] (LaTeX の size10.clo と同じ)
 */
const MATH_SIZES = {
  5: [5, 5, 5],
  7: [7, 5, 5],
  8: [8, 6, 5],
  9: [9, 6, 5],
  10: [10, 7, 5],
  12: [12, 8, 6],
  14.4: [14.4, 10, 7],
  17.28: [17.28, 12, 10],
  20.74: [20.74, 14.4, 12],
  24.88: [24.88, 20.74, 14.4],
};

/**
 * TeX (Computer Modern / Latin Modern) は大きさごとに字形が違う (小さい字ほど幅が広い).
 * 10pt の字形を縮めた幅との差 (1 文字あたり、その大きさの em). 数字・英字の平均
 */
const OPTICAL = { 5: 0.19, 6: 0.12, 7: 0.08, 8: 0.033, 9: 0.015, 10: 0, 12: -0.01, 14.4: -0.01, 17.28: -0.04, 20.74: -0.04, 24.88: -0.04 };

const optical = (size) => OPTICAL[size] ?? 0;

/**
 * 上付き・下付きの文字を TeX と同じ大きさ・幅にする. MathLive は常に 70% (2 段目は 70% の 70%) で組むので、
 * 文字の大きさ size (pt) に応じて MATH_SIZES の大きさに直し、字形の幅の差 (OPTICAL) を字間で足す
 */
function fitScripts(markup, size) {
  const sizes = MATH_SIZES[size] || [size, size * 0.7, size * 0.5];
  const t = document.createElement('template');
  t.innerHTML = markup;
  const scripts = [...t.content.querySelectorAll('span')].filter((el) => el.style.fontSize === '70%');
  // 要素の文字の大きさ (pt): 上付き・下付きの何段目にあるか
  const localSize = (el) => {
    let depth = 0;
    for (let p = el.parentElement; p; p = p.parentElement) if (scripts.includes(p)) depth++;
    return sizes[Math.min(depth, 2)];
  };
  for (const el of scripts) {
    const parent = localSize(el);
    const mine = sizes[Math.min(sizes.indexOf(parent) + 1, 2)];
    el.style.fontSize = `${((mine / parent) * 100).toFixed(2)}%`;
    el.style.letterSpacing = `${optical(mine)}em`;
  }
  // TeX では大きさによらない長さ: 分数の左右の空き (\nulldelimiterspace = 1.2pt)、添字の後の空き (\scriptspace = 0.5pt)
  for (const el of t.content.querySelectorAll('.ML__nulldelimiter')) el.style.width = `${1.2 / localSize(el)}em`;
  for (const el of t.content.querySelectorAll('.ML__msubsup span')) {
    if (el.style.marginRight === '0.05em') el.style.marginRight = `${0.5 / localSize(el)}em`;
  }
  return t.innerHTML;
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** ラベルを部品 (数式・英字・和文・空き) に分け、HTML と高さ・深さを求める. size は文字の大きさ (pt) */
function pieces(tex, size) {
  const out = [];
  for (const part of splitLabel(tex)) {
    if (part.math) {
      // 文中の数式 ($...$) なので、分数や Σ は文中の大きさ (\textstyle) で組む
      const markup = fitScripts(ml.convertLatexToMarkup(`\\textstyle ${forMathLive(part.text)}`, { defaultMode: 'math' }), size);
      out.push({ kind: 'math', html: markup, ...strutMetrics(markup), edge: 'x' });
      continue;
    }
    for (const chunk of part.text.split(CJK_RUN)) {
      if (!chunk) continue;
      if (CJK.test(chunk[0])) {
        const html = [...chunk].map((c) => `<span class="lbl-ja">${escapeHtml(c)}</span>`).join('');
        out.push({ kind: 'ja', html, h: JA_HEIGHT, d: JA_DEPTH });
      } else {
        // 語の間の空白は TeX と同じ幅 (0.3333em、続く空白は 1 つ) にする
        const html = chunk
          .split(/(\s+)/)
          .filter(Boolean)
          .map((w) => (/^\s/.test(w) ? `<span class="lbl-skip" style="width:${SPACE}em"></span>` : ml.convertLatexToMarkup(w, { defaultMode: 'text' })))
          .join('');
        const markup = ml.convertLatexToMarkup(chunk, { defaultMode: 'text' });
        out.push({ kind: 'text', html, ...strutMetrics(markup), first: chunk[0], last: chunk[chunk.length - 1] });
      }
    }
  }
  // 和文と英字・数式の間の空き (空白で区切ってあれば入れない)
  const res = [];
  out.forEach((p, i) => {
    const prev = out[i - 1];
    if (prev && (prev.kind === 'ja') !== (p.kind === 'ja')) {
      const other = p.kind === 'ja' ? prev : p;
      const edge = p.kind === 'ja' ? other.last : other.first;
      if (other.kind === 'math' || !/\s/.test(edge ?? '')) res.push({ kind: 'skip', html: `<span class="lbl-skip" style="width:${XKANJISKIP}em"></span>`, h: 0, d: 0 });
    }
    res.push(p);
  });
  return res;
}

let measureBox = null;

/** 幅・高さ・深さと、上端から文字の基準線までの距離 (いずれも em). size は文字の大きさ (pt) */
function layoutLabel(tex, size) {
  const key = `${size}|${tex}`;
  if (cache.has(key)) return cache.get(key);
  const parts = pieces(tex, size);
  // 本文の字形の幅の差 (10pt 以外) は全体の字間で足す (和文は字幅を固定しているので変わらない)
  const html = `<span style="letter-spacing:${optical(size)}em">${parts.map((p) => p.html).join('')}</span>`;
  if (!measureBox) {
    measureBox = document.createElement('div');
    measureBox.className = 'lbl-measure';
    document.body.append(measureBox);
  }
  measureBox.innerHTML = `<span class="lbl">${html}<span class="lbl-base"></span></span>`;
  const outer = measureBox.firstChild;
  const r = outer.getBoundingClientRect();
  const base = outer.lastChild.getBoundingClientRect().top - r.top;
  const fs = 100; // .lbl-measure の文字の大きさ (px)
  const res = {
    html,
    w: r.width / fs,
    h: Math.max(0, ...parts.map((p) => p.h)),
    d: Math.max(0, ...parts.map((p) => p.d)),
    base: base / fs,
  };
  cache.set(key, res);
  return res;
}

/* ---------------- 準備ができる前の見積もり ---------------- */

let ctx2d = null;
function roughLayout(tex) {
  ctx2d ??= document.createElement('canvas').getContext('2d');
  let w = 0;
  let ja = false;
  for (const part of splitLabel(tex)) {
    const text = part.math ? part.text.replace(/\\[A-Za-z]+|[{}^_]/g, '') : part.text.replace(/\\(.)/g, '$1');
    for (const c of text) {
      if (CJK.test(c)) {
        w += ZW;
        ja = true;
      } else {
        ctx2d.font = `${part.math ? 'italic ' : ''}100px "Times New Roman", serif`;
        w += ctx2d.measureText(c).width / 100;
      }
    }
  }
  return { html: null, text: tex, w, h: ja ? JA_HEIGHT : 0.69, d: ja ? JA_DEPTH : 0.05, base: 0 };
}

/** ラベルの寸法 (em): { w, h, d } と描画用の情報. size は文字の大きさ (pt) */
export function measureLabel(tex, size = 10) {
  const pt = Math.round(size * 100) / 100;
  return ready ? layoutLabel(tex, pt) : roughLayout(tex);
}
