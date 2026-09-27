# picture-to-tikz: TeX 環境込みで動かすためのイメージ
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        texlive-latex-base texlive-latex-recommended texlive-latex-extra \
        texlive-pictures texlive-luatex texlive-lang-japanese \
        lmodern poppler-utils \
    && rm -rf /var/lib/apt/lists/*

# LuaLaTeX (日本語ラベル用) のフォントキャッシュを事前に作っておく
RUN mkdir -p /tmp/warm && cd /tmp/warm \
    && printf '%s\n' '\documentclass[tikz]{standalone}' '\usepackage{luatexja}' \
        '\begin{document}\tikz\node{日本語 $x^2$};\end{document}' > w.tex \
    && lualatex -interaction=nonstopmode w.tex > /dev/null \
    && cd / && rm -rf /tmp/warm

WORKDIR /app
COPY server.py ./
COPY web ./web

EXPOSE 8000
CMD ["python3", "server.py", "--host", "0.0.0.0", "--port", "8000"]
