// 追加ファイル (日本語用 texmf とフォントのキャッシュ) を 1 つの .bin.gz にまとめる
// 形式: [索引の長さ (4 バイト, little endian)][索引 JSON: [[Emscripten FS 上のパス, 開始, 長さ], ...]][中身を連結したもの] を gzip
// 使い方: node pack-bundle.mjs <出力> <FS のパス>=<ディレクトリ> ...
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const [out, ...mappings] = process.argv.slice(2);
const entries = [];
const walk = (dir, fsDir) => {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, `${fsDir}/${name}`);
    else entries.push([`${fsDir}/${name}`, readFileSync(p)]);
  }
};
for (const m of mappings) {
  const [fsRoot, dir] = m.split('=');
  walk(dir, fsRoot);
}
let offset = 0;
const index = entries.map(([path, data]) => {
  const e = [path, offset, data.length];
  offset += data.length;
  return e;
});
const head = Buffer.from(JSON.stringify(index));
const len = Buffer.alloc(4);
len.writeUInt32LE(head.length);
const raw = Buffer.concat([len, head, ...entries.map(([, d]) => d)]);
const gz = gzipSync(raw, { level: 9 });
writeFileSync(out, gz);
console.log(`${entries.length} files, ${(raw.length / 1048576).toFixed(1)} MB → ${(gz.length / 1048576).toFixed(1)} MB gzip`);
