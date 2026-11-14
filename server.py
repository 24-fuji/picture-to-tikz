#!/usr/bin/env python3
"""picture-to-tikz のローカルサーバ.

web/ 以下の静的ファイルを配信するだけ. プレビューのコンパイルはブラウザ内の LuaLaTeX で行うので、
TeX のインストールは不要。Python 標準ライブラリのみで動作する (追加インストール不要)。
"""

from __future__ import annotations

import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB_ROOT = Path(__file__).resolve().parent / "web"


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".svg": "image/svg+xml",
        ".wasm": "application/wasm",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_ROOT), **kwargs)

    def end_headers(self):
        # 開発用途なのでキャッシュさせない (編集がすぐ反映されるように)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description="picture-to-tikz local server")
    parser.add_argument("--host", default="127.0.0.1", help="待ち受けアドレス (既定: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="ポート番号 (既定: 8000)")
    args = parser.parse_args()

    print(f"picture-to-tikz: http://{args.host}:{args.port}/", flush=True)
    if not (WEB_ROOT / "vendor" / "busytex" / "busytex.wasm").exists():
        print("  ※ ブラウザ内 LuaLaTeX のファイルがありません。プレビューを使うには先に npm run fetch-lualatex を実行してください", flush=True)

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
