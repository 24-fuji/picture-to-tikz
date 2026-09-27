#!/usr/bin/env python3
"""picture-to-tikz のローカルサーバ.

- web/ 以下の静的ファイルを配信する
- POST /api/compile で受け取った LaTeX 文書をローカルの TeX でコンパイルし、SVG と PDF を返す
- GET  /api/status  で利用可能な TeX エンジン・変換ツールを返す

Python 標準ライブラリのみで動作する (追加インストール不要)。
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from collections import OrderedDict
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB_ROOT = Path(__file__).resolve().parent / "web"
MAX_SOURCE_BYTES = 256 * 1024
COMPILE_TIMEOUT = {"pdflatex": 30, "lualatex": 90}
CACHE_SIZE = 64

ENGINES = ("pdflatex", "lualatex")
CONVERTERS = ("pdftocairo", "dvisvgm", "pdftoppm")

_cache: OrderedDict[str, dict] = OrderedDict()
_cache_lock = threading.Lock()
# TeX は重いので同時実行数を絞る
_compile_slots = threading.BoundedSemaphore(2)


def tool_status() -> dict:
    return {
        "engines": {name: shutil.which(name) is not None for name in ENGINES},
        "converters": {name: shutil.which(name) is not None for name in CONVERTERS},
    }


def choose_engine(requested: str, source: str) -> str | None:
    available = [e for e in ENGINES if shutil.which(e)]
    if requested in available:
        return requested
    if requested not in ("", "auto"):
        return None
    # 日本語など非 ASCII 文字や luatexja を含む場合は LuaLaTeX を使う
    wants_lua = "luatexja" in source or any(ord(ch) > 127 for ch in source)
    order = ("lualatex", "pdflatex") if wants_lua else ("pdflatex", "lualatex")
    for engine in order:
        if engine in available:
            return engine
    return None


_ERROR_LINE = re.compile(r"^(?:\./)?main\.tex:(\d+): (.*)$")


def parse_errors(log: str) -> list[dict]:
    """TeX のログからエラー行 (file-line-error 形式と ! 形式) を抜き出す."""
    errors: list[dict] = []
    lines = log.splitlines()
    for i, line in enumerate(lines):
        m = _ERROR_LINE.match(line)
        if m:
            errors.append({"line": int(m.group(1)), "message": m.group(2).strip()})
        elif line.startswith("! "):
            detail = None
            for follow in lines[i + 1 : i + 6]:
                lm = re.match(r"^l\.(\d+)", follow)
                if lm:
                    detail = int(lm.group(1))
                    break
            errors.append({"line": detail, "message": line[2:].strip()})
    # 同じエラーが 2 形式で出るので重複を除く
    seen, unique = set(), []
    for err in errors:
        key = (err["line"], err["message"])
        if key not in seen:
            seen.add(key)
            unique.append(err)
    return unique[:10]


def to_svg(workdir: Path) -> tuple[str | None, str | None]:
    """PDF を SVG (または PNG の data URL) に変換する. (svg, png_data_url) を返す."""
    pdf = workdir / "main.pdf"
    if shutil.which("pdftocairo"):
        subprocess.run(
            ["pdftocairo", "-svg", str(pdf), str(workdir / "main.svg")],
            capture_output=True,
            timeout=20,
        )
    elif shutil.which("dvisvgm"):
        subprocess.run(
            ["dvisvgm", "--pdf", "--no-fonts", "-o", str(workdir / "main.svg"), str(pdf)],
            capture_output=True,
            timeout=20,
        )
    svg_path = workdir / "main.svg"
    if svg_path.exists():
        return svg_path.read_text(encoding="utf-8", errors="replace"), None
    if shutil.which("pdftoppm"):
        subprocess.run(
            ["pdftoppm", "-png", "-r", "200", "-singlefile", str(pdf), str(workdir / "main")],
            capture_output=True,
            timeout=20,
        )
        png = workdir / "main.png"
        if png.exists():
            return None, "data:image/png;base64," + base64.b64encode(png.read_bytes()).decode()
    return None, None


def compile_tex(source: str, requested_engine: str) -> dict:
    engine = choose_engine(requested_engine, source)
    if engine is None:
        return {
            "ok": False,
            "error": "no-engine",
            "message": "利用できる TeX エンジン (pdflatex / lualatex) が見つかりません。",
        }

    key = hashlib.sha256(f"{engine}\0{source}".encode()).hexdigest()
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return {**_cache[key], "cached": True}

    started = time.monotonic()
    with _compile_slots, tempfile.TemporaryDirectory(prefix="p2t-") as tmp:
        workdir = Path(tmp)
        (workdir / "main.tex").write_text(source, encoding="utf-8")
        cmd = [
            engine,
            "-interaction=nonstopmode",
            "-halt-on-error",
            "-file-line-error",
            "-no-shell-escape",
            "main.tex",
        ]
        try:
            proc = subprocess.run(
                cmd,
                cwd=workdir,
                capture_output=True,
                timeout=COMPILE_TIMEOUT[engine],
                env={**os.environ, "openout_any": "p", "openin_any": "p"},
            )
        except subprocess.TimeoutExpired:
            return {
                "ok": False,
                "engine": engine,
                "error": "timeout",
                "message": f"{engine} が {COMPILE_TIMEOUT[engine]} 秒以内に終了しませんでした。",
            }
        log_path = workdir / "main.log"
        log = (
            log_path.read_text(encoding="utf-8", errors="replace")
            if log_path.exists()
            else proc.stdout.decode(errors="replace")
        )
        pdf_path = workdir / "main.pdf"
        elapsed = int((time.monotonic() - started) * 1000)
        if proc.returncode != 0 or not pdf_path.exists():
            return {
                "ok": False,
                "engine": engine,
                "error": "compile",
                "message": "コンパイルに失敗しました。",
                "errors": parse_errors(log),
                "log": log[-6000:],
                "ms": elapsed,
            }
        svg, png = to_svg(workdir)
        result = {
            "ok": True,
            "engine": engine,
            "svg": svg,
            "png": png,
            "pdf": base64.b64encode(pdf_path.read_bytes()).decode(),
            "ms": int((time.monotonic() - started) * 1000),
        }

    with _cache_lock:
        _cache[key] = result
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)
    return result


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".svg": "image/svg+xml",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_ROOT), **kwargs)

    def end_headers(self):
        # 開発用途なのでキャッシュさせない (編集がすぐ反映されるように)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/"):
            super().log_message(fmt, *args)

    def send_json(self, payload: dict, status: HTTPStatus = HTTPStatus.OK):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/status":
            self.send_json({"ok": True, **tool_status()})
            return
        super().do_GET()

    def do_POST(self):
        if self.path != "/api/compile":
            self.send_json({"ok": False, "message": "not found"}, HTTPStatus.NOT_FOUND)
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_SOURCE_BYTES:
            self.send_json({"ok": False, "message": "invalid size"}, HTTPStatus.BAD_REQUEST)
            return
        try:
            payload = json.loads(self.rfile.read(length))
            source = str(payload["source"])
            engine = str(payload.get("engine", "auto"))
        except (ValueError, KeyError, TypeError):
            self.send_json({"ok": False, "message": "invalid request"}, HTTPStatus.BAD_REQUEST)
            return
        self.send_json(compile_tex(source, engine))


def main():
    parser = argparse.ArgumentParser(description="picture-to-tikz local server")
    parser.add_argument("--host", default="127.0.0.1", help="待ち受けアドレス (既定: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="ポート番号 (既定: 8000)")
    args = parser.parse_args()

    status = tool_status()
    engines = [name for name, ok in status["engines"].items() if ok] or ["なし"]
    print(f"picture-to-tikz: http://{args.host}:{args.port}/", flush=True)
    print(f"  TeX エンジン: {', '.join(engines)}", flush=True)
    if not any(status["engines"].values()):
        print("  ※ TeX が見つからないためプレビューは無効です (コード生成は利用できます)", flush=True)

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
