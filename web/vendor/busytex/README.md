# ブラウザ内 LuaLaTeX (同梱しないファイル)

日本語を含む図・グラフ・数式を、ブラウザだけで LuaLaTeX (luatexja) でコンパイルするためのファイルです。
合計約 140MB と大きいので git には入れず、このリポジトリのリリース [`lualatex-assets-v1`](https://github.com/24-fuji/picture-to-tikz/releases/tag/lualatex-assets-v1) から取ってきます。

```sh
npm run fetch-lualatex   # このディレクトリに置く (GitHub Pages への公開時も同じスクリプトを使う)
GITHUB_TOKEN=$(gh auth token) npm run fetch-lualatex   # リポジトリが非公開のとき
```

| ファイル | 内容 | 出どころ・ライセンス |
| --- | --- | --- |
| `busytex.js` `busytex.wasm` `busytex_pipeline.js` `busytex_biber.js` | TeX Live 2026 の WebAssembly 版 (LuaHBTeX など) | [TeXlyre-BusyTeX](https://github.com/TeXlyre/texlyre-busytex) `assets-v1.4.1` を変更せずに再配布。AGPL-3.0 (`LICENSE-busytex.txt`)。ソース: [texlyre-busytex-build](https://github.com/TeXlyre/texlyre-busytex-build) (元は [BusyTeX](https://github.com/busytex/busytex), MIT)。中の TeX のプログラムはそれぞれ GPL などの自由なライセンス |
| `texlive-basic.js` `texlive-basic.data` | TeX Live 2026 の基本セット (LaTeX・LuaTeX・amsmath など) | 同上 (TeX Live の各パッケージのライセンス) |
| `japanese.bin.gz` | 日本語用の追加ファイルと、作成済みのフォントのキャッシュ | 下記 |

`japanese.bin.gz` の中身 (`tools/lualatex/build.sh` で作る):

- [luatexja](https://ctan.org/pkg/luatexja) (BSD-3-Clause) — CTAN の TeX Live 2026 から
- [原ノ味フォント](https://github.com/trueroad/HaranoAjiFonts) の明朝 Regular とゴシック Medium (SIL Open Font License 1.1) — 同上
- basic に入っていないパッケージ (pgf/TikZ, pgfplots, standalone, xcolor, xkeyval, varwidth) — BusyTeX の `texlive-extra` から取り出したもの (それぞれのライセンス)
- luaotfload が作るフォントのキャッシュ (初回のコンパイルを速くするため)

読み込みと実行は `web/js/browser-lualatex.js` と `web/js/lualatex-worker.js` (このリポジトリのコード) で行い、BusyTeX のファイル自体には手を加えていません。
