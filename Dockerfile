# picture-to-tikz: 静的ファイルを配信するだけのイメージ
# (プレビューはブラウザ内の LuaLaTeX でコンパイルするので TeX は入れない.
#  先に npm run fetch-lualatex で web/vendor/busytex/ にファイルを置いておく)
FROM python:3.12-slim

WORKDIR /app
COPY server.py ./
COPY web ./web

EXPOSE 8000
CMD ["python3", "server.py", "--host", "0.0.0.0", "--port", "8000"]
