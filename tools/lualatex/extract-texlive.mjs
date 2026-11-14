// Emscripten の LZ4 データパッケージ (texlive-*.js / .data) から、指定したディレクトリ以下のファイルを取り出す
// 使い方: node extract-texlive.mjs <package.js> <package.data> <出力先> <パスの前方一致> ...
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [jsPath, dataPath, outDir, ...prefixes] = process.argv.slice(2);
const js = readFileSync(jsPath, 'utf8');

/** "key": の後に続く JSON の値 ({...} か [...]) を取り出す */
function jsonAfter(text, marker) {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`not found: ${marker}`);
  let i = text.indexOf(marker.endsWith('[') ? '[' : '{', at + marker.length - 1);
  const open = text[i];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === open) depth++;
    else if (text[j] === close && --depth === 0) return JSON.parse(text.slice(i, j + 1));
  }
  throw new Error('unbalanced');
}

const files = jsonAfter(js, '"files": [').filter((f) => !f.filename.endsWith('/'));
const compressed = jsonAfter(js, 'compressedData = {');
const data = readFileSync(dataPath);
const CHUNK = 2048;

function lz4Block(src, size) {
  const dst = new Uint8Array(size);
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const token = src[i++];
    let lit = token >> 4;
    if (lit === 15) for (let b = 255; b === 255; ) lit += b = src[i++];
    dst.set(src.subarray(i, i + lit), o);
    i += lit;
    o += lit;
    if (i >= src.length) break;
    const off = src[i] | (src[i + 1] << 8);
    i += 2;
    let len = token & 15;
    if (len === 15) for (let b = 255; b === 255; ) len += b = src[i++];
    len += 4;
    for (let k = 0; k < len; k++, o++) dst[o] = dst[o - off];
  }
  return dst;
}

const cache = new Map();
function chunk(n) {
  if (cache.has(n)) return cache.get(n);
  const raw = data.subarray(compressed.offsets[n], compressed.offsets[n] + compressed.sizes[n]);
  const out = compressed.successes[n] ? lz4Block(raw, CHUNK) : raw;
  cache.set(n, out);
  return out;
}

function read(start, end) {
  const out = new Uint8Array(end - start);
  for (let pos = start; pos < end; ) {
    const n = Math.floor(pos / CHUNK);
    const c = chunk(n);
    const from = pos - n * CHUNK;
    const take = Math.min(CHUNK - from, end - pos);
    out.set(c.subarray(from, from + take), pos - start);
    pos += take;
  }
  return out;
}

let count = 0;
let bytes = 0;
for (const f of files) {
  if (!prefixes.some((p) => f.filename.startsWith(p))) continue;
  const target = join(outDir, f.filename.replace(/^\/texlive\//, ''));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, read(f.start, f.end));
  count++;
  bytes += f.end - f.start;
}
console.log(`${count} files, ${(bytes / 1024 / 1024).toFixed(2)} MB`);
