// ブラウザ内 LuaLaTeX (日本語対応) の Web Worker.
//
// BusyTeX (TeX Live 2026 を WebAssembly にしたもの, web/vendor/busytex/) をそのまま使い、
// 起動時に日本語用の追加ファイル (luatexja・原ノ味フォント・TikZ・pgfplots など) と、
// 作成済みのフォントのキャッシュを書き込んでからコンパイルする. 作り方は tools/lualatex/ を参照.

// 追加ファイルの更新時刻を固定する (同梱したフォントのキャッシュが「古い」と判定されて作り直されないように)
const FIXED_TIME = Date.UTC(2026, 0, 1);
// 追加ファイルを置く木 (TeX Live 本体の木は読み取り専用なので別にする)
const EXTRA_ROOT = '/texmf/texmf-dist';
// フォントのキャッシュ (同梱した作成済みのものも、ここに置く)
const VAR_ROOT = '/texmf/texmf-var';

let pipeline = null;
let ready = null;
let base = '';

/** まとめたファイル (.bin.gz) を Emscripten の FS に展開する. 形式は tools/lualatex/pack-bundle.mjs */
async function install(FS, url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`日本語用のファイルを読み込めませんでした (${res.status})`);
  const raw = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const headLen = raw[0] | (raw[1] << 8) | (raw[2] << 16) | (raw[3] << 24);
  const index = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + headLen)));
  const start0 = 4 + headLen;
  const made = new Set();
  const mkdirs = (dir) => {
    if (!dir || made.has(dir)) return;
    mkdirs(dir.slice(0, dir.lastIndexOf('/')));
    if (!FS.analyzePath(dir).exists) FS.mkdir(dir);
    made.add(dir);
  };
  // フォントのキャッシュの書き込み先 (同梱のキャッシュがなくても作っておく)
  mkdirs(VAR_ROOT);
  const dirs = new Map();
  for (const [path, start, length] of index) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    mkdirs(dir);
    FS.writeFile(path, raw.subarray(start0 + start, start0 + start + length));
    FS.utime(path, FIXED_TIME, FIXED_TIME);
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push(path.slice(dir.length + 1));
  }
  // 追加した木の索引 (ls-R). 索引がないとファイルを探すたびに木全体をたどるので、とても遅くなる
  let lsR = '% ls-R -- filename database for kpathsea; do not change this line.\n';
  for (const [dir, names] of dirs) if (dir.startsWith(`${EXTRA_ROOT}/`)) lsR += `\n.${dir.slice(EXTRA_ROOT.length)}:\n${names.join('\n')}\n`;
  FS.writeFile(`${EXTRA_ROOT}/ls-R`, lsR);
  return index.length;
}

/** dir 以下のファイルをすべて読む (tools/lualatex でフォントのキャッシュを作るとき用) */
function dump(FS, dir) {
  const out = [];
  const walk = (d) => {
    if (!FS.analyzePath(d).exists) return;
    for (const name of FS.readdir(d)) {
      if (name === '.' || name === '..') continue;
      const p = `${d}/${name}`;
      if (FS.isDir(FS.stat(p).mode)) walk(p);
      else out.push({ path: p, contents: FS.readFile(p) });
    }
  };
  walk(dir);
  return out;
}

onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'init') {
      base = data.base;
      importScripts(`${base}busytex_biber.js`, `${base}busytex_pipeline.js`);
      const print = (msg) => {
        // データの読み込みの進み具合 ("Downloading data... (12/345)") を知らせる
        const m = /Downloading data\.\.\. \((\d+)\/(\d+)\)/.exec(msg);
        if (m) postMessage({ type: 'progress', loaded: Number(m[1]), total: Number(m[2]) });
      };
      const pkg = `${base}texlive-basic.js`;
      pipeline = new BusytexPipeline(`${base}busytex.js`, `${base}busytex.wasm`, [pkg], [pkg], [], print, () => {}, true, BusytexPipeline.ScriptLoaderWorker);
      // texmf.cnf の TEXMF は !!$TEXMFDIST. {a,b} の形にすると、両方の木を索引 (ls-R) だけで探す
      pipeline.env.TEXMFDIST = `{/texlive/texmf-dist,${EXTRA_ROOT}}`;
      // 同梱したフォントのキャッシュは自分の木から読む. 地図ファイルなどは TeX Live 本体の texmf-var から読む
      // (キャッシュを作るとき (makeCache) は元の設定のまま. この設定ではフォントの索引を作り直せないため)
      if (!data.makeCache) Object.assign(pipeline.env, { TEXMFSYSVAR: '/texlive/texmf-dist/texmf-var', TEXMFVAR: VAR_ROOT, TEXMFCACHE: VAR_ROOT });
      ready = (async () => {
        const Module = await pipeline.Module;
        return install(Module.FS, data.bundle);
      })();
      postMessage({ id, type: 'ready', files: await ready });
    } else if (type === 'compile') {
      await ready;
      const res = await pipeline.compile([{ path: 'main.tex', contents: data.source }], 'main.tex', false, null, null, null, 'silent', 'luahbtex_bibtex8', [`${base}texlive-basic.js`]);
      const pdf = res.pdf && res.pdf.length ? res.pdf : null;
      postMessage({ id, type: 'result', pdf, log: res.log || '', exitCode: res.exit_code }, pdf ? [pdf.buffer] : []);
    } else if (type === 'dump') {
      const Module = await pipeline.Module;
      postMessage({ id, type: 'files', files: dump(Module.FS, data.dir) });
    }
  } catch (err) {
    postMessage({ id, type: 'error', message: String(err?.message || err) });
  }
};
