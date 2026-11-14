// 日本語フォントのキャッシュ (luaotfload が作る .luc と名前の索引) を、ブラウザ内 LuaLaTeX で作って取り出す.
// 同梱すると初回のコンパイルでフォントを読み込み直さずに済む (10 秒ほど速くなる).
//
// 使い方: node fontcache.mjs <ブラウザ内 LuaLaTeX のファイルを置いたディレクトリ> <出力先>
//   ディレクトリには busytex.* と texlive-basic.* と、キャッシュなしで作った japanese.bin.gz を置く.
//   ヘッドレスの Chromium が必要 (npm i --no-save playwright-core && npx playwright-core install chromium)

import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [assetDir, outDir] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = await import('playwright-core');

// 確認用の文書: 明朝・ゴシック・欧文の各書体を一度ずつ使う
const DOC = String.raw`\documentclass{article}
\usepackage{luatexja}
\usepackage{amsmath,amssymb}
\begin{document}
明朝 {\gtfamily ゴシック} \textbf{太字} \texttt{mono} \textit{it} $x^2+\alpha$
\end{document}
`;

const PAGE = `<!doctype html><meta charset="utf-8"><script>
let seq = 0; const waiting = new Map();
const w = new Worker('/worker.js');
w.onmessage = (e) => { const d = e.data; if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
window.call = (msg) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); w.postMessage({ ...msg, id }); });
</script>`;

const TYPES = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    let body;
    if (path === '/') body = PAGE;
    else if (path === '/worker.js') body = await readFile(join(here, '../../web/js/lualatex-worker.js'));
    else body = await readFile(join(assetDir, path.slice(1)));
    res.writeHead(200, { 'content-type': path === '/' ? TYPES['.html'] : TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  const init = await page.evaluate(() => window.call({ type: 'init', base: '/', bundle: '/japanese.bin.gz', makeCache: true }));
  if (init.type === 'error') throw new Error(init.message);
  const result = await page.evaluate((source) => window.call({ type: 'compile', source }), DOC);
  if (!result.pdf) throw new Error(`コンパイルに失敗しました\n${result.log}`);
  const files = await page.evaluate(async () => (await window.call({ type: 'dump', dir: '/texlive/texmf-dist/texmf-var/luatex-cache' })).files.map((f) => ({ path: f.path, data: Array.from(f.contents) })));
  let count = 0;
  for (const f of files) {
    // 同じ内容の .lua は不要 (.luc を読む)
    if (f.path.endsWith('.lua') && files.some((g) => g.path === `${f.path.slice(0, -4)}.luc`)) continue;
    const target = join(outDir, f.path.replace('/texlive/texmf-dist/texmf-var/luatex-cache/', ''));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(f.data));
    count++;
  }
  console.log(`${count} 個のキャッシュを ${outDir} に書き出しました`);
} finally {
  await browser.close();
  server.close();
}
