// ヘルプ: モードごとの使い方. ヘッダーの「ヘルプ」を押したときだけ展開して表示する

import { h } from './util.js';
import { ICONS } from './icons.js';
import { TOOLS, TOOL_GROUPS } from './figure/editor.js';
import { SOLID_TOOLS, SOLID_TOOL_GROUPS } from './solid/editor.js';
import { BLOCK_KINDS } from './math/model.js';
import { SERIES_TYPES } from './graph/model.js';

const list = (...items) => h('ul', { class: 'tips' }, items.map((x) => h('li', null, x)));
const code = (t) => h('code', null, t);
const kbd = (t) => h('kbd', null, t);

/** 開閉できる 1 項目 (最初の項目だけ開いておく) */
const topic = (title, open, ...body) => h('details', { class: 'help-topic', open }, h('summary', null, title), ...body);

/** ツールの一覧 (まとまりごと) */
function toolTable(tools, groups) {
  return h(
    'div',
    { class: 'help-tools' },
    groups.map((g) =>
      h(
        'div',
        { class: 'help-tool-group' },
        h('div', { class: 'help-group-name' }, g.label),
        g.tools.map((id) => {
          const t = tools.find((x) => x.id === id);
          return h(
            'div',
            { class: 'help-tool' },
            h('span', { class: 'icon', innerHTML: ICONS[id] }),
            h('span', { class: 'help-tool-name' }, t.label, t.key ? kbd(t.key) : null),
            h('span', { class: 'help-tool-hint' }, t.hint),
          );
        }),
      ),
    ),
  );
}

/** ラベル・文字の欄の書き方 (平面図形・立体図形・グラフで共通) */
const labelTopic = () =>
  topic(
    '名前・ラベル・文字の書き方',
    false,
    list(
      '文字や数字はそのまま入力します。A や 60° のような短いものは自動で数式の書体 (斜体など) になります',
      ['分数・ルート・上付き文字などは、欄の右の Σ ボタン (', kbd('Alt+='), ') で数式の枠を入れ、その中に見たまま書きます。枠の中にいる間は、画面の下に記号のキーボードが出ます'],
      ['数式の枠の中では、', kbd('/'), ' で分数、', kbd('^'), ' で上付き、theta と打つと θ、sqrt と打つと √ になります。矢印キーで枠の外に出ます'],
    ),
  );

const common = () =>
  topic(
    'コードの出力・保存',
    false,
    list(
      '右側は「コード」と「プレビュー」をタブで切り替えます。プレビューはブラウザ内の LuaLaTeX (日本語対応) でコンパイルした結果で、TeX のインストールは不要です (初回は約 140MB を読み込むので少し待ちます。2 回目からはすぐ)',
      '数値の欄 (大きさ・グラフの表示範囲など) は、左右にドラッグするか、欄の上でホイールを回すと、図を見ながら増減できます。クリックすると数字を入力できます',
      'プレビューの「PDF」「PNG」で、プリントに貼る画像や PDF を保存できます',
      '作図エリアの線・枠・文字の位置は、TeX でコンパイルした結果と同じ寸法で描いています (変わるのは文字の書体だけです)',
      '「文書全体」はそのままコンパイルできる文書、「tikzpicture のみ」「本文のみ」は自分の文書に貼る部分です。コピーか .tex で保存します',
      'ヘッダーの「保存」で作業内容を .json に保存し、「開く」で続きから編集できます。作業内容はブラウザにも自動で保存されます',
      ['設定 (プロパティ・グラフの設定・数式の記号) は、作図エリア右上のボタンで右のパネルを開いて使います。パネルの中の設定は見出しを押すと開き、開いたものは次も開いたままです。パネルの左端をドラッグで幅を変更 (ダブルクリックで元の幅)'],
      [kbd('Ctrl+Z'), ' 元に戻す、', kbd('Ctrl+Shift+Z'), ' / ', kbd('Ctrl+Y'), ' やり直す、', kbd('Ctrl+S'), ' 保存'],
    ),
  );

const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

/** 同梱・読み込みしているソフトウェアとライセンス (配布物のソースの入手先も示す) */
const licenses = () =>
  topic(
    '使っているソフトウェア',
    false,
    list(
      [link('https://github.com/TeXlyre/texlyre-busytex', 'TeXlyre-BusyTeX'), ' (ブラウザ内 LuaLaTeX, TeX Live 2026): AGPL-3.0。変更せずに配布しています。ソース: ', link('https://github.com/TeXlyre/texlyre-busytex-build', 'texlyre-busytex-build'), '、', link('vendor/busytex/LICENSE-busytex.txt', 'ライセンス'), '、', link('vendor/busytex/README.md', '詳細')],
      [link('https://github.com/arnog/mathlive', 'MathLive'), ' (数式の見たまま入力): MIT'],
      [link('https://github.com/mozilla/pdf.js', 'PDF.js'), ' (PDF の表示): Apache-2.0'],
      [link('https://ctan.org/pkg/luatexja', 'LuaTeX-ja'), ': BSD-3-Clause、', link('https://github.com/trueroad/HaranoAjiFonts', '原ノ味フォント'), ': SIL OFL 1.1、そのほかの TeX のパッケージはそれぞれのライセンス'],
    ),
  );

const CONTENT = {
  figure: () => [
    topic(
      '作図のしかた',
      true,
      list(
        'GeoGebra と同じく、座標を入力せずにクリックで作図します。左のツールを選び、点をクリックで置いていきます',
        'クリックした場所に既存の点があればその点を、図形が交わるところなら交点を、図形の上なら図形上の点を使います (Alt を押しながらで自由な点)',
        '選択ツールで点をドラッグすると、つながっている図形がすべて追従します。中点や交点などは元の点から決まるので、元の点を動かします',
        '円は、円周か半径 (中心と円周を結ぶ線分) をつかんで動かすと大きさが変わります。楕円の周・角度マークも同じです。円を選んでから内側をつかむと、大きさを変えずに動かせます',
        'ラベル (点の名前・辺の長さ・角の記号など) は、文字をつかんでドラッグすると置く位置を変えられます (Alt を押しながらで細かく)。右のパネルの「ラベルを元の位置に戻す」で戻せます',
        'ツールは Esc で選択に戻るまで続けて使えます。図形を選ぶと右のパネルで色・線種・ラベルを編集できます',
      ),
    ),
    topic('ツール', false, h('p', { class: 'muted' }, 'ツールボタンを押すと、同じまとまりのほかのツールを選べます。キーでも切り替えられます'), toolTable(TOOLS, TOOL_GROUPS)),
    labelTopic(),
    topic(
      'キャンバスの操作',
      false,
      list(
        'ホイールで拡大縮小、中ボタン / 右ボタン / Space + ドラッグで移動、右下のボタンで全体を表示',
        '空白をドラッグで範囲選択、Ctrl / Shift + クリックで選択に追加',
        [kbd('Ctrl+D'), ' 複製、', kbd('Delete'), ' 削除 (依存する図形も消えます)、', kbd('['), ' ', kbd(']'), ' で重なり順、矢印キーで少しずつ移動'],
        '図形をダブルクリックすると、ラベルの入力欄に移ります',
      ),
    ),
    common(),
    licenses(),
  ],
  solid: () => [
    topic(
      '作図のしかた',
      true,
      list(
        'GeoGebra 3D と同じく、床面をクリックして点を置き、左のツールで立体を作ります。立方体は底面の 1 辺、円柱は中心 → 半径 → 高さの順にクリックします',
        '高さを決めるときは、ポインタを上下に動かしてクリックします (既存の点の上ならその高さ)',
        '立体の頂点も点なので、頂点どうしを線分で結ぶと対角線、面ツールで頂点や辺上の点を囲むと切り口を描けます。見えない線は自動で破線になります',
        '辺の上をクリックすると、その辺に沿って動く点になります',
      ),
    ),
    topic('ツール', false, h('p', { class: 'muted' }, 'ツールボタンを押すと、同じまとまりのほかのツールを選べます。キーでも切り替えられます'), toolTable(SOLID_TOOLS, SOLID_TOOL_GROUPS)),
    labelTopic(),
    topic(
      '視点と移動',
      false,
      list(
        '何もない所をドラッグすると視点が回ります (正射影のとき)。右のパネルの「視点」でも向きを変えられ、斜投影 (教科書の見取図) にもできます',
        '点はドラッグで水平に、Shift + ドラッグで上下に動きます。上面の頂点 (円柱・円錐は上面の中心・頂点) をドラッグすると高さが変わります',
        '球・円柱・円錐は、輪郭の線をつかんで動かすと半径が変わります。内側をつかむと、大きさを変えずに動かせます',
        '点の名前や線分・角のラベルは、文字をつかんでドラッグすると置く位置を変えられます',
        'ホイールで拡大縮小、右ボタン / 中ボタン / Space + ドラッグで移動',
        [kbd('Delete'), ' 削除 (立体を消すと頂点の点も消えます)'],
      ),
    ),
    common(),
    licenses(),
  ],
  graph: () => [
    topic(
      'グラフの作り方',
      true,
      list(
        `左のボタンか右のパネルの「追加」で、${Object.values(SERIES_TYPES).map((t) => t.label).join('・')}を追加します`,
        '何もない所をつかんでドラッグすると、表示範囲が動きます。ホイールを回すと、ポインタの位置を中心に表示範囲を狭く・広くできます',
        'グラフの線をクリックすると選択され、右のパネルで式・ラベル・色などを編集できます',
        'ラベル (凡例に出す文字) は式とは別に書きます。式には 2x、ラベルには αx のように、グラフは数値で描いてラベルは文字のまま表示できます',
        '軸の数字 (−2, −1, 1, 2 など) は、「座標軸」の「軸の数字」で書く / 書かないを選べます',
        'データ点はグラフ上のクリックで追加、ドラッグで移動します。点・補助線もドラッグで動かせます (Alt を押しながらで吸着なし)',
        '点や補助線のラベル、軸の名前、タイトル、原点の O、凡例 (y = x² − 2x − 1 などの式) は、文字をつかんでドラッグすると置く位置を変えられます',
        [kbd('Delete'), ' で選択中の要素を削除'],
      ),
    ),
    topic(
      '式の書き方',
      false,
      list(
        '式の欄は見たまま入力します。欄をクリックすると、画面の下に記号のキーボードが出ます',
        ['分数は ', kbd('/'), '、累乗は ', kbd('^'), '、ルートは sqrt と打つか、キーボードのボタンで入れます。掛け算の記号はいりません (2x と書けます)'],
        'sin・cos・tan、π (pi と打つ)、絶対値 | | などが使えます。三角関数の角度はラジアンです',
        '対数は高校の教科書と同じく底を書きます (log の後に _ で底: log₂x、log_{1/2} x など)。底を書かない log x は自然対数 (数学Ⅲ) です。指数関数は e の累乗 (eˣ) で書きます',
        '書けない形のときは、欄の下に理由が出ます',
      ),
    ),
    labelTopic(),
    common(),
    licenses(),
  ],
  math: () => [
    topic(
      'ブロック',
      true,
      h('p', { class: 'muted' }, '左のツールバーでブロックを追加します。ブロックの種類は後から変えられます'),
      list(...Object.values(BLOCK_KINDS).map((k) => [h('strong', null, k.label), `: ${k.hint}`])),
    ),
    topic(
      '数式の入れ方',
      false,
      list(
        '右のパネルの記号ボタンを押すと、カーソル位置に分数・根号・総和・行列などが入ります。□ の空欄は Tab や矢印キーで移動して書き込みます',
        ['数式の中で ', code('x^2'), '、', code('a/b'), '、', code('sqrt'), '、', code('pi'), '、', code('<='), ' のように打っても形になります。行列の行・列の追加は数式を右クリックしたメニューから'],
        ['文章の中に数式を入れるには、文章のカーソル位置で記号ボタンか「文中に数式を挿入」(', kbd('Alt+='), ') を押します。数式の端で矢印キー (または Esc / Enter) で文章に戻ります'],
        '複数行の数式は Enter で次の行、空の行で Backspace なら行を削除。各行の最初の = (≦ などでも可) で位置をそろえます',
        '記号は高校の教科書の表記に合わせています: 不等号は ≦ ≧ (<= と打っても ≦)、ほぼ等しいは ≒、相似は ∽、log は底を明示、順列・組合せは ₙPᵣ・ₙCᵣ。大学以降で使う書き方 (総積 Π、exp、ln、二項係数、∀ など) は「大学以降」のまとまりにあります',
      ),
    ),
    common(),
    licenses(),
  ],
};

/** ヘルプの中身 (モードごと) */
export function helpContent(mode) {
  const title = { figure: '平面図形', solid: '立体図形', graph: 'グラフ', math: '数式' }[mode];
  return [h('div', { class: 'help-title' }, `ヘルプ — ${title}`), ...CONTENT[mode]()];
}
