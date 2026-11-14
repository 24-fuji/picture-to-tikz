// ブラウザ内 LuaLaTeX (日本語対応). TeX のインストールもサーバも不要で、luatexja を使った文書をコンパイルする.
// 本体は Web Worker (lualatex-worker.js) で動かし、結果の PDF は PDF.js で画像にしてプレビューに出す.
// 初回は TeX Live 一式 (約 140MB) を読み込む. 2 回目からはブラウザのキャッシュを使う.

const VENDOR = new URL('../vendor/busytex/', import.meta.url);
const BUNDLE = 'japanese.bin.gz';
const TIMEOUT_MS = 240000;

let worker = null;
let starting = null;
let seq = 0;
const waiting = new Map();
let onProgress = () => {};

/** 必要なファイルが置かれているか (手元では npm run fetch-lualatex で入れる) */
export async function available() {
  try {
    const res = await fetch(new URL(BUNDLE, VENDOR), { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

function call(msg, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error('時間内に終わりませんでした'));
    }, TIMEOUT_MS);
    waiting.set(id, (d) => {
      clearTimeout(timer);
      if (d.type === 'error') reject(new Error(d.message));
      else resolve(d);
    });
    worker.postMessage({ ...msg, id }, transfer);
  });
}

/** Worker を起動し、TeX Live と日本語用のファイルを読み込む (初回だけ) */
function start() {
  starting ??= (async () => {
    if (!(await available())) throw new Error('ブラウザ内 LuaLaTeX のファイルがありません (手元で動かすときは npm run fetch-lualatex を実行してください)');
    worker = new Worker(new URL('./lualatex-worker.js', import.meta.url));
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.loaded / data.total);
      else if (waiting.has(data.id)) {
        const done = waiting.get(data.id);
        waiting.delete(data.id);
        done(data);
      }
    };
    await call({ type: 'init', base: VENDOR.href, bundle: new URL(BUNDLE, VENDOR).href });
  })().catch((err) => {
    starting = null;
    worker?.terminate();
    worker = null;
    throw err;
  });
  return starting;
}

/** TeX のログからエラー (! で始まる行と、その行番号 l.123) を抜き出す */
export function parseErrors(log) {
  const lines = log.split('\n');
  const errors = [];
  lines.forEach((line, i) => {
    if (!line.startsWith('! ') || /Emergency stop|Fatal error occurred/.test(line)) return;
    const at = lines.slice(i + 1, i + 8).map((l) => /^l\.(\d+)/.exec(l)).find(Boolean);
    const err = { line: at ? Number(at[1]) : null, message: line.slice(2).trim() };
    if (!errors.some((e) => e.line === err.line && e.message === err.message)) errors.push(err);
  });
  return errors.slice(0, 10);
}

let queue = Promise.resolve();

/**
 * 文書をコンパイルする. 同時に 1 つずつ.
 * 戻り値: { ok, engine, pdf (Uint8Array), ms } か { ok: false, engine, message, errors, log }
 */
export function compileLuaLaTeX(source, progress = () => {}) {
  const run = async () => {
    onProgress = progress;
    const engine = 'ブラウザ内 LuaLaTeX';
    try {
      await start();
      const started = performance.now();
      const res = await call({ type: 'compile', source });
      const ms = performance.now() - started;
      if (res.pdf) return { ok: true, engine, pdf: res.pdf, ms };
      return { ok: false, engine, message: 'コンパイルに失敗しました', errors: parseErrors(res.log), log: res.log };
    } catch (err) {
      return { ok: false, engine, message: err.message };
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

/* ---------------- PDF → 画像 (PDF.js) ---------------- */

const PDFJS = new URL('../vendor/pdfjs/', import.meta.url);
let pdfjs = null;

async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import(new URL('pdf.min.mjs', PDFJS).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', PDFJS).href;
  }
  return pdfjs;
}

/** PDF の 1 ページ目を PNG にする. scale は 1pt あたりの px (2 なら 144dpi 相当) */
export async function pdfToPng(pdf, scale = 2) {
  const lib = await loadPdfjs();
  const doc = await lib.getDocument({ data: pdf.slice() }).promise;
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    // 透明の部分は白にする (プレビューも保存した PNG も紙と同じに)
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  } finally {
    doc.destroy();
  }
}
