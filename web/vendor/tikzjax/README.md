# TikZJax (同梱)

ブラウザ内で TeX を動かして TikZ を SVG にするライブラリです。TeX 環境がない場合のプレビューに使います。

- 配布元: npm `@drgrice1/tikzjax` 1.0.0-beta24 (https://github.com/drgrice1/tikzjax)
- 元の作者: Jim Fowler (https://github.com/kisonecat/tikzjax)
- ライセンス: GPL-3.0-or-later
- 同梱したのは `dist/` のうち実行に必要なファイルのみ (未使用の `bakoma/` とソースマップは除外)。中身は変更していません
- 使えるパッケージ: amsmath, amssymb, array, pgfplots (1.18.1), tikz-cd など。TikZ ライブラリはほぼすべて使えます
- 日本語 (luatexja) には対応していません
