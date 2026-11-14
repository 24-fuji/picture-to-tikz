# ブラウザ内 LuaLaTeX のファイルを作る

アプリが使うのは `web/vendor/busytex/` のファイルです (中身と出どころは `web/vendor/busytex/README.md`)。

| スクリプト | すること |
| --- | --- |
| `fetch-assets.mjs` | リリース `lualatex-assets-v1` から `web/vendor/busytex/` に置く (`npm run fetch-lualatex`。GitHub Pages への公開時にも使う。非公開のリポジトリでは `GITHUB_TOKEN` が必要) |
| `build.sh <作業ディレクトリ>` | リリースに載せるファイル一式を作り直す |
| `extract-texlive.mjs` | BusyTeX のデータパッケージ (Emscripten の LZ4 形式) からファイルを取り出す |
| `pack-bundle.mjs` | 追加ファイルを `japanese.bin.gz` にまとめる |
| `fontcache.mjs` | ヘッドレスの Chromium でコンパイルして、日本語フォントのキャッシュを作る |
| `extra-dirs.txt` | BusyTeX の basic に入っていない、追加で同梱するパッケージのディレクトリ |

作り直す手順:

```sh
npm i --no-save playwright-core && npx playwright-core install chromium
tools/lualatex/build.sh /tmp/lualatex-build
gh release upload lualatex-assets-v1 /tmp/lualatex-build/release/* --clobber
```

パッケージを足すときは `extra-dirs.txt` にディレクトリを書き足します。
`fetch-assets.mjs` のタグを変えずにファイルを差し替えるとブラウザのキャッシュに古いものが残ることがあるので、
中身を変えたときはタグ (`lualatex-assets-v2` など) を上げてください。
