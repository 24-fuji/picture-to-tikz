// ブラウザ内での TeX コンパイル (同梱の TikZJax = WebAssembly 版 TeX を使う)
// サーバや TeX のインストールなしでプレビューできる. 日本語 (luatexja) は非対応.

const BASE = new URL('../vendor/tikzjax/', import.meta.url);
const TIMEOUT_MS = 120000;

let loading = null;
let queue = Promise.resolve();

/** TikZJax の読み込み (初回だけ. core.dump など約 6MB をダウンロードする) */
function ensureLoaded() {
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL('fonts.css', BASE).href;
      document.head.append(link);
      const script = document.createElement('script');
      script.src = new URL('tikzjax.js', BASE).href;
      script.onload = resolve;
      script.onerror = () => {
        loading = null;
        reject(new Error('ブラウザ内 TeX (TikZJax) を読み込めませんでした'));
      };
      document.head.append(script);
    });
  }
  return loading;
}

/**
 * このアプリが出力する LaTeX 文書を TikZJax の入力 (パッケージ・ライブラリ・プリアンブル・本文) に分ける.
 * TikZJax は standalone + tikz を読み込み済みで、パッケージは data 属性で指定する必要がある.
 */
export function splitDocument(source) {
  const begin = source.indexOf('\\begin{document}');
  const end = source.lastIndexOf('\\end{document}');
  if (begin < 0 || end < 0) throw new Error('\\begin{document} が見つかりません');
  const preambleLines = source.slice(0, begin).split('\n');
  const packages = {};
  const libraries = [];
  const extra = [];
  const unsupported = [];
  for (const raw of preambleLines) {
    // コメントを除く (TikZJax はプリアンブルを 1 行につなげるので、% が残ると後ろが消える)
    const line = raw.replace(/(^|[^\\])%.*$/, '$1').trim();
    if (!line || line.startsWith('\\documentclass')) continue;
    let m;
    if ((m = /^\\usepackage(?:\[([^\]]*)\])?\{([^}]*)\}$/.exec(line))) {
      for (const name of m[2].split(',').map((x) => x.trim())) {
        if (name === 'tikz' || name === 'xcolor') continue;
        if (name === 'luatexja') unsupported.push(name);
        else packages[name] = m[1] || '';
      }
    } else if ((m = /^\\usetikzlibrary\{([^}]*)\}$/.exec(line))) {
      libraries.push(...m[1].split(',').map((x) => x.trim()));
    } else {
      extra.push(line);
    }
  }
  // 本文の 1 行目が TikZJax の入力ファイルの 2 行目になる (エラー行の対応付けに使う)
  const bodyStartLine = source.slice(0, begin).split('\n').length + 1;
  const body = source.slice(begin + '\\begin{document}'.length, end).replace(/^\n/, '').replace(/\n$/, '');
  return { packages, libraries, preamble: extra.join(''), body, bodyStartLine, unsupported };
}

/** TeX のログからエラーを取り出す. 行番号は元の文書の行番号に直す */
function parseErrors(lines, bodyStartLine) {
  const errors = [];
  lines.forEach((line, i) => {
    if (!line.startsWith('! ')) return;
    let texLine = null;
    for (const follow of lines.slice(i + 1, i + 8)) {
      const m = /^l\.(\d+)/.exec(follow);
      if (m) {
        texLine = Number(m[1]);
        break;
      }
    }
    errors.push({ line: texLine && texLine >= 2 ? bodyStartLine + texLine - 2 : null, message: line.slice(2) });
  });
  return errors.slice(0, 10);
}

/** 1 回分のコンパイル (TikZJax は同時に 1 つずつ処理するので直列に実行する) */
async function run(source) {
  const started = performance.now();
  const doc = splitDocument(source);
  if (doc.unsupported.length) {
    return {
      ok: false,
      error: 'unsupported',
      message: 'ブラウザ内の TeX は日本語 (luatexja) に対応していません',
      hint: '日本語の文字を英数字に置き換えるか、TeX をインストールしてローカルサーバ (python3 server.py) で動かすとプレビューできます。コードはそのまま LuaLaTeX で使えます。',
    };
  }
  if (!window.isSecureContext || !window.crypto?.subtle) {
    return {
      ok: false,
      message: 'ブラウザ内 TeX は https か localhost で開いたときだけ使えます',
      hint: 'GitHub Pages (https://…) か http://127.0.0.1 / http://localhost で開いてください。',
    };
  }
  await ensureLoaded();

  const host = document.createElement('div');
  host.className = 'tikzjax-host';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;';

  const script = document.createElement('script');
  script.type = 'text/tikz';
  script.dataset.texPackages = JSON.stringify(doc.packages);
  if (doc.libraries.length) script.dataset.tikzLibraries = doc.libraries.join(',');
  if (doc.preamble) script.dataset.addToPreamble = doc.preamble;
  script.dataset.showConsole = 'true';
  script.dataset.disableCache = 'true';
  script.textContent = doc.body;

  // TeX の出力はワーカーから console.log で届くので、コンパイル中だけ横取りする
  const log = [];
  const originalLog = console.log;
  console.log = (...args) => {
    if (typeof args[0] === 'string') log.push(args[0]);
    else originalLog(...args);
  };

  try {
    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, message: 'ブラウザ内 TeX が時間内に終わりませんでした' }), TIMEOUT_MS);
      const finish = (value) => {
        clearTimeout(timer);
        observer.disconnect();
        resolve(value);
      };
      host.addEventListener('tikzjax-load-finished', (e) => finish({ ok: true, svg: e.target.outerHTML }), { once: true });
      // 失敗すると TikZJax は <img> に置き換える
      const observer = new MutationObserver(() => {
        if (host.querySelector('img')) finish({ ok: false, message: 'コンパイルに失敗しました' });
      });
      observer.observe(host, { childList: true, subtree: true });
      // スクリプトを入れてから一度に追加する (先に空の枠を追加すると TikZJax が同じ図を 2 回処理してしまう)
      host.append(script);
      document.body.append(host);
    });
    const ms = Math.round(performance.now() - started);
    const text = log.join('\n');
    if (!result.ok) return { ...result, engine: 'ブラウザ内 TeX', errors: parseErrors(log, doc.bodyStartLine), log: text.slice(-6000), ms };
    return { ok: true, engine: 'ブラウザ内 TeX', svg: result.svg, ms };
  } finally {
    console.log = originalLog;
    host.remove();
  }
}

export function compileInBrowser(source) {
  const job = queue.then(() => run(source));
  queue = job.catch(() => {});
  return job;
}

/* ---------------- 保存用: フォントを埋め込んだ SVG / PNG ---------------- */

const fontCache = new Map();

async function fontDataUrl(family) {
  if (!fontCache.has(family)) {
    fontCache.set(
      family,
      fetch(new URL(`fonts/${family}.woff2`, BASE))
        .then((r) => (r.ok ? r.blob() : null))
        .then((blob) => blob && new Promise((res) => {
          const reader = new FileReader();
          reader.onload = () => res(reader.result);
          reader.readAsDataURL(blob);
        }))
        .catch(() => null),
    );
  }
  return fontCache.get(family);
}

/** 使っている Computer Modern フォントを @font-face で埋め込み、単体で表示できる SVG にする */
export async function standaloneSvg(svgText) {
  const families = [...new Set([...svgText.matchAll(/font-family[:=]\s*["']?([a-z]+\d*)/gi)].map((m) => m[1]))];
  const faces = [];
  for (const family of families) {
    const url = await fontDataUrl(family);
    if (url) faces.push(`@font-face{font-family:${family};src:url(${url}) format('woff2');}`);
  }
  let svg = svgText;
  if (!/xmlns=/.test(svg)) svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  return faces.length ? svg.replace(/(<svg[^>]*>)/, `$1<style>${faces.join('')}</style>`) : svg;
}

/** SVG を PNG に変換する (scale 倍の解像度) */
export async function svgToPng(svgText, scale = 3) {
  const svg = await standaloneSvg(svgText);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(img.naturalWidth * scale);
    canvas.height = Math.ceil(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((res) => canvas.toBlob(res, 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
