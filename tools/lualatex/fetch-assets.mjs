// ブラウザ内 LuaLaTeX のファイル (BusyTeX と日本語用の追加ファイル) を web/vendor/busytex/ に置く.
// ファイルが大きい (合計約 140MB) ので git には入れず、このリポジトリのリリースから取ってくる.
//
// 使い方: npm run fetch-lualatex
//   リポジトリが非公開のときはトークンが必要: GITHUB_TOKEN=$(gh auth token) npm run fetch-lualatex
//   (GitHub Pages への公開時は、ワークフローの GITHUB_TOKEN で同じスクリプトを使う)

import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const TAG = 'lualatex-assets-v1';
const REPO = '24-fuji/picture-to-tikz';
const ASSETS = [
  'busytex.js',
  'busytex.wasm',
  'busytex_pipeline.js',
  'busytex_biber.js',
  'texlive-basic.js',
  'texlive-basic.data',
  'japanese.bin.gz',
  'LICENSE-busytex.txt',
];

const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'web/vendor/busytex');
mkdirSync(out, { recursive: true });

/** ファイル名 → ダウンロード先 (トークンがあれば API 経由. 非公開のリポジトリでも取れる) */
async function sources() {
  if (!token) return new Map(ASSETS.map((name) => [name, { url: `https://github.com/${REPO}/releases/download/${TAG}/${name}`, headers: {} }]));
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`リリース ${TAG} を取得できませんでした (${res.status})`);
  const release = await res.json();
  return new Map(release.assets.map((a) => [a.name, { url: a.url, headers: { Authorization: `Bearer ${token}`, Accept: 'application/octet-stream' } }]));
}

const found = await sources();
for (const name of ASSETS) {
  const target = join(out, name);
  if (existsSync(target) && statSync(target).size > 0) {
    console.log(`✓ ${name} (取得済み)`);
    continue;
  }
  const src = found.get(name);
  if (!src) throw new Error(`リリース ${TAG} に ${name} がありません`);
  const res = await fetch(src.url, { headers: src.headers, redirect: 'follow' });
  if (!res.ok) {
    const hint = res.status === 404 && !token ? ' (リポジトリが非公開なら GITHUB_TOKEN=$(gh auth token) を付けて実行してください)' : '';
    throw new Error(`${name} を取得できませんでした (${res.status})${hint}`);
  }
  await pipeline(Readable.fromWeb(res.body), createWriteStream(target));
  console.log(`↓ ${name} (${(statSync(target).size / 1048576).toFixed(1)} MB)`);
}
console.log(`ブラウザ内 LuaLaTeX のファイルを ${out} に置きました`);
