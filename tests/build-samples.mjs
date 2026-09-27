// 同梱サンプルを .tex に書き出す (コンパイル確認用): node tests/build-samples.mjs [出力先]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIGURE_SAMPLES, GRAPH_SAMPLES } from '../web/js/samples.js';
import { generateFigure } from '../web/js/figure/tikz.js';
import { generateGraph } from '../web/js/graph/pgfplots.js';

const out = process.argv[2] || 'tests/out';
mkdirSync(out, { recursive: true });
for (const s of FIGURE_SAMPLES) {
  const r = generateFigure(s.build());
  writeFileSync(join(out, `figure-${s.id}.tex`), r.code);
  console.log(`figure-${s.id}.tex${r.needsLua ? ' (lualatex)' : ''}`);
}
for (const s of GRAPH_SAMPLES) {
  const r = generateGraph(s.build());
  writeFileSync(join(out, `graph-${s.id}.tex`), r.code);
  console.log(`graph-${s.id}.tex${r.needsLua ? ' (lualatex)' : ''}`);
}
