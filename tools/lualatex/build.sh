#!/usr/bin/env bash
# ブラウザ内 LuaLaTeX のファイル一式を作る (リリース lualatex-assets-v1 に載せるもの).
#
#   1. TeXlyre-BusyTeX (TeX Live 2026 の WebAssembly 版) の資材を取ってくる
#   2. 日本語用の追加ファイルを集める
#      - CTAN の TeX Live 2026 から luatexja と原ノ味フォント (明朝 Regular・ゴシック Medium の 2 書体)
#      - BusyTeX の texlive-extra から、basic に入っていないパッケージ (extra-dirs.txt)
#   3. 作成済みのフォントのキャッシュを足して japanese.bin.gz にまとめる
#
# 使い方: tools/lualatex/build.sh <作業ディレクトリ>
# 必要なもの: curl, tar, node, ヘッドレスの Chromium (fontcache.mjs を参照)
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mkdir -p "$1" && cd "$1" && pwd)
TEXLYRE_TAG=assets-v1.4.1
OUT=$WORK/release
mkdir -p "$WORK/dl" "$OUT"

# 1. BusyTeX の資材 (約 520MB. 取得済みなら使い回す)
if [ ! -f "$WORK/busytex/busytex.wasm" ]; then
  curl -fL -o "$WORK/dl/busytex-assets.tar.gz" "https://github.com/TeXlyre/texlyre-busytex/releases/download/$TEXLYRE_TAG/busytex-assets.tar.gz"
  tar -xzf "$WORK/dl/busytex-assets.tar.gz" -C "$WORK"
fi
B=$WORK/busytex
curl -fsSL -o "$OUT/LICENSE-busytex.txt" https://raw.githubusercontent.com/TeXlyre/texlyre-busytex-build/main/LICENSE
for f in busytex.js busytex.wasm busytex_pipeline.js busytex_biber.js texlive-basic.js texlive-basic.data; do cp "$B/$f" "$OUT/"; done

# 2. 日本語用の追加ファイル
for p in luatexja haranoaji; do
  [ -f "$WORK/dl/$p.tar.xz" ] || curl -fsSL -o "$WORK/dl/$p.tar.xz" "https://mirror.ctan.org/systems/texlive/tlnet/archive/$p.tar.xz"
done
TREE=$WORK/tree
rm -rf "$TREE" "$WORK/ctan" && mkdir -p "$TREE/texmf-dist" "$WORK/ctan"
for p in luatexja haranoaji; do tar -xJf "$WORK/dl/$p.tar.xz" -C "$WORK/ctan"; done
E=$TREE/texmf-dist
mkdir -p "$E/tex/luatex" "$E/tex/latex" "$E/fonts/opentype/public/haranoaji"
cp -r "$WORK/ctan/tex/luatex/luatexja" "$E/tex/luatex/"
cp -r "$WORK/ctan/texmf-dist/tex/latex/haranoaji" "$E/tex/latex/"
cp "$WORK/ctan/texmf-dist/fonts/opentype/public/haranoaji/HaranoAjiMincho-Regular.otf" \
   "$WORK/ctan/texmf-dist/fonts/opentype/public/haranoaji/HaranoAjiGothic-Medium.otf" "$E/fonts/opentype/public/haranoaji/"
node "$HERE/extract-texlive.mjs" "$B/texlive-extra.js" "$B/texlive-extra.data" "$TREE" $(sed -e 's#^#/texlive/texmf-dist/#' "$HERE/extra-dirs.txt")

# 3. フォントのキャッシュを作って、まとめ直す
node "$HERE/pack-bundle.mjs" "$OUT/japanese.bin.gz" /texmf/texmf-dist="$E"
rm -rf "$WORK/fontcache"
node "$HERE/fontcache.mjs" "$OUT" "$WORK/fontcache"
node "$HERE/pack-bundle.mjs" "$OUT/japanese.bin.gz" /texmf/texmf-dist="$E" /texmf/texmf-var/luatex-cache="$WORK/fontcache"

ls -la "$OUT"
echo "gh release upload lualatex-assets-v1 $OUT/* で公開できます"
