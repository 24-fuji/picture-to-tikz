// 数式パーサ: "2x^2 - sin(x)" のような式を構文木にし、
//   - 画面プレビュー用の JavaScript 関数
//   - pgfplots 用の式 (三角関数は度数法なので sin(deg(x)) に変換)
//   - 凡例用の TeX (y = 2x^{2} - \sin x)
// を作る. DOM 非依存.

export class ExprError extends Error {
  constructor(message, pos) {
    super(message);
    this.pos = pos;
  }
}

const FUNCS = {
  sin: { js: Math.sin, pgf: (a) => `sin(deg(${a}))`, tex: '\\sin' },
  cos: { js: Math.cos, pgf: (a) => `cos(deg(${a}))`, tex: '\\cos' },
  tan: { js: Math.tan, pgf: (a) => `tan(deg(${a}))`, tex: '\\tan' },
  asin: { js: Math.asin, pgf: (a) => `rad(asin(${a}))`, tex: '\\arcsin' },
  acos: { js: Math.acos, pgf: (a) => `rad(acos(${a}))`, tex: '\\arccos' },
  atan: { js: Math.atan, pgf: (a) => `rad(atan(${a}))`, tex: '\\arctan' },
  sinh: { js: Math.sinh, pgf: (a) => `sinh(${a})`, tex: '\\sinh' },
  cosh: { js: Math.cosh, pgf: (a) => `cosh(${a})`, tex: '\\cosh' },
  tanh: { js: Math.tanh, pgf: (a) => `tanh(${a})`, tex: '\\tanh' },
  exp: { js: Math.exp, pgf: (a) => `exp(${a})`, tex: null },
  // 高校 (数学Ⅲ) の表記に合わせ、自然対数は ln でも log x と表示する
  ln: { js: Math.log, pgf: (a) => `ln(${a})`, tex: '\\log' },
  log: { js: Math.log, pgf: (a) => `ln(${a})`, tex: '\\log' },
  log10: { js: Math.log10, pgf: (a) => `log10(${a})`, tex: '\\log_{10}' },
  log2: { js: Math.log2, pgf: (a) => `log2(${a})`, tex: '\\log_{2}' },
  // 底つきの対数 logb(底, x). 高校では log_{1/2} x のように底を明示する
  logb: { args: 2, js: (b, x) => Math.log(x) / Math.log(b), pgf: (b, x) => `(ln(${x})/ln(${b}))`, tex: null },
  sqrt: { js: Math.sqrt, pgf: (a) => `sqrt(${a})`, tex: null },
  abs: { js: Math.abs, pgf: (a) => `abs(${a})`, tex: null },
  floor: { js: Math.floor, pgf: (a) => `floor(${a})`, tex: null },
  ceil: { js: Math.ceil, pgf: (a) => `ceil(${a})`, tex: null },
  round: { js: Math.round, pgf: (a) => `round(${a})`, tex: null },
  sign: { js: Math.sign, pgf: (a) => `sign(${a})`, tex: '\\operatorname{sgn}' },
};
const ALIASES = { arcsin: 'asin', arccos: 'acos', arctan: 'atan', sgn: 'sign' };
const CONSTS = { pi: Math.PI, e: Math.E };

export const FUNCTION_NAMES = Object.keys(FUNCS);

/* ---------------- 字句解析 ---------------- */

function tokenize(src) {
  const tokens = [];
  let i = 0;
  const s = src.replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/π/g, 'pi').replace(/²/g, '^2').replace(/³/g, '^3');
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new ExprError('数値の書き方が正しくありません', i);
      tokens.push({ type: 'num', value: Number(m[0]), pos: i });
      i += m[0].length;
    } else if (/[A-Za-z]/.test(ch)) {
      const m = /^[A-Za-z][A-Za-z0-9]*/.exec(s.slice(i));
      tokens.push({ type: 'id', value: m[0], pos: i });
      i += m[0].length;
    } else if ('+-*/^(),|'.includes(ch)) {
      tokens.push({ type: ch, pos: i });
      i++;
    } else if (ch === '[' || ch === '{') {
      tokens.push({ type: '(', pos: i });
      i++;
    } else if (ch === ']' || ch === '}') {
      tokens.push({ type: ')', pos: i });
      i++;
    } else {
      throw new ExprError(`使えない文字です: 「${ch}」`, i);
    }
  }
  tokens.push({ type: 'end', pos: s.length });
  return tokens;
}

/* ---------------- 構文解析 (再帰下降) ---------------- */

/**
 * @param {string} src
 * @param {string[]} vars 使える変数 (例: ['x'] や ['t'])
 */
export function parseExpr(src, vars = ['x']) {
  if (!String(src).trim()) throw new ExprError('式が空です', 0);
  const tokens = tokenize(String(src));
  let k = 0;
  let absDepth = 0;
  const peek = () => tokens[k];
  const next = () => tokens[k++];
  const expect = (type, msg) => {
    if (peek().type !== type) throw new ExprError(msg, peek().pos);
    return next();
  };

  // 変数・定数・関数名が連続した識別子 (例: "xy", "pix") を分割する
  const splitIdent = (name, pos) => {
    const known = [...vars, ...Object.keys(CONSTS)].sort((a, b) => b.length - a.length);
    const parts = [];
    let rest = name;
    while (rest) {
      const hit = known.find((kname) => rest.startsWith(kname));
      if (!hit) throw new ExprError(`「${name}」は使えない名前です (使える変数: ${vars.join(', ')})`, pos);
      parts.push(hit);
      rest = rest.slice(hit.length);
    }
    return parts.map((p) => (vars.includes(p) ? { type: 'var', name: p } : { type: 'const', name: p }));
  };

  const startsPrimary = (t) => t.type === 'num' || t.type === 'id' || t.type === '(' || (t.type === '|' && absDepth === 0);

  function parseSum() {
    let node = parseProduct();
    while (peek().type === '+' || peek().type === '-') {
      const op = next().type;
      node = { type: 'bin', op, a: node, b: parseProduct() };
    }
    return node;
  }

  function parseProduct() {
    let node = parseUnary();
    for (;;) {
      const t = peek();
      if (t.type === '*' || t.type === '/') {
        next();
        node = { type: 'bin', op: t.type, a: node, b: parseUnary() };
      } else if (startsPrimary(t)) {
        // 暗黙の掛け算: 2x, 3(x+1), x sin(x)
        node = { type: 'bin', op: '*', a: node, b: parsePower(), implicit: true };
      } else {
        return node;
      }
    }
  }

  function parseUnary() {
    if (peek().type === '-') {
      next();
      return { type: 'neg', a: parseUnary() };
    }
    if (peek().type === '+') {
      next();
      return parseUnary();
    }
    return parsePower();
  }

  function parsePower() {
    const base = parsePrimary();
    if (peek().type === '^') {
      next();
      return { type: 'pow', a: base, b: parseUnary() };
    }
    return base;
  }

  function parsePrimary() {
    const t = next();
    if (t.type === 'num') return { type: 'num', value: t.value };
    if (t.type === '(') {
      const e = parseSum();
      expect(')', '「)」が足りません');
      return e;
    }
    if (t.type === '|') {
      absDepth++;
      const e = parseSum();
      absDepth--;
      expect('|', '絶対値の「|」が閉じていません');
      return { type: 'call', name: 'abs', args: [e] };
    }
    if (t.type === 'id') {
      const name = ALIASES[t.value] || t.value;
      if (FUNCS[name]) {
        let arg;
        if (FUNCS[name].args === 2) {
          // logb(底, x)
          expect('(', `${t.value} の後に「(」が必要です`);
          const first = parseSum();
          expect(',', `${t.value}(底, 真数) の「,」が足りません`);
          const second = parseSum();
          expect(')', `${t.value}( の「)」が足りません`);
          return { type: 'call', name, args: [first, second] };
        }
        if (peek().type === '(') {
          next();
          arg = parseSum();
          expect(')', `${t.value}( の「)」が足りません`);
        } else if (startsPrimary(peek())) {
          // sin x のような括弧なしの書き方
          arg = parsePower();
        } else {
          throw new ExprError(`${t.value} の後に引数が必要です`, peek().pos);
        }
        let call = { type: 'call', name, args: [arg] };
        if (peek().type === '^') {
          // sin^2 x ではなく sin(x)^2 の形のみ対応
          next();
          call = { type: 'pow', a: call, b: parseUnary() };
        }
        return call;
      }
      const parts = splitIdent(t.value, t.pos);
      return parts.reduce((acc, p) => (acc ? { type: 'bin', op: '*', a: acc, b: p, implicit: true } : p), null);
    }
    if (t.type === 'end') throw new ExprError('式が途中で終わっています', t.pos);
    throw new ExprError(`ここに「${t.type}」は置けません`, t.pos);
  }

  const ast = parseSum();
  if (peek().type !== 'end') throw new ExprError(`余分な「${peek().type === 'id' ? peek().value : peek().type}」があります`, peek().pos);
  return ast;
}

/* ---------------- JavaScript 関数へ ---------------- */

export function compileJS(ast) {
  const build = (n) => {
    switch (n.type) {
      case 'num':
        return () => n.value;
      case 'var':
        return (env) => env[n.name];
      case 'const': {
        const v = CONSTS[n.name];
        return () => v;
      }
      case 'neg': {
        const a = build(n.a);
        return (env) => -a(env);
      }
      case 'pow': {
        const a = build(n.a);
        const b = build(n.b);
        return (env) => a(env) ** b(env);
      }
      case 'bin': {
        const a = build(n.a);
        const b = build(n.b);
        if (n.op === '+') return (env) => a(env) + b(env);
        if (n.op === '-') return (env) => a(env) - b(env);
        if (n.op === '*') return (env) => a(env) * b(env);
        return (env) => a(env) / b(env);
      }
      case 'call': {
        const f = FUNCS[n.name].js;
        const args = n.args.map(build);
        return args.length === 2 ? (env) => f(args[0](env), args[1](env)) : (env) => f(args[0](env));
      }
      default:
        throw new Error(`unknown node ${n.type}`);
    }
  };
  return build(ast);
}

/* ---------------- pgfplots の式へ ---------------- */

const PREC = { '+': 1, '-': 1, '*': 2, '/': 2, neg: 3, pow: 4, atom: 5 };

function precOf(n) {
  if (n.type === 'bin') return PREC[n.op];
  if (n.type === 'neg') return PREC.neg;
  if (n.type === 'pow') return PREC.pow;
  if (n.type === 'num' && n.value < 0) return PREC.neg;
  return PREC.atom;
}

export function formatNumber(v) {
  if (Number.isInteger(v)) return String(v);
  // 指数表記 (1e-7) は pgf で読めないので固定小数にする
  let str = v.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
  if (str === '-0') str = '0';
  return str;
}

/**
 * @param {object} ast
 * @param {Record<string,string>} rename 変数名の置き換え (例: {t: 'x'})
 */
export function toPgf(ast, rename = {}) {
  const emit = (n) => {
    switch (n.type) {
      case 'num':
        return formatNumber(n.value);
      case 'var':
        return rename[n.name] || n.name;
      case 'const':
        return n.name === 'pi' ? 'pi' : 'e';
      case 'neg': {
        // pgf では -x^2 が (-x)^2 と解釈されることがあるため、累乗には必ず括弧を付ける
        const inner = emit(n.a);
        return precOf(n.a) <= PREC.pow ? `-(${inner})` : `-${inner}`;
      }
      case 'pow': {
        const a = emit(n.a);
        const b = emit(n.b);
        const base = precOf(n.a) <= PREC.pow ? `(${a})` : a;
        const exp = n.b.type === 'num' && n.b.value >= 0 ? b : n.b.type === 'var' || n.b.type === 'const' ? b : `(${b})`;
        return `${base}^${exp}`;
      }
      case 'bin': {
        const p = PREC[n.op];
        let a = emit(n.a);
        let b = emit(n.b);
        if (precOf(n.a) < p) a = `(${a})`;
        // 右側は同じ優先度でも括弧が必要 (a-(b-c), a/(b*c))
        if (precOf(n.b) < p || (precOf(n.b) === p && (n.op === '-' || n.op === '/'))) b = `(${b})`;
        if (n.op === '*') return `${a}*${b}`;
        return `${a}${n.op === '+' ? ' + ' : n.op === '-' ? ' - ' : '/'}${b}`;
      }
      case 'call':
        return FUNCS[n.name].pgf(...n.args.map((a) => emit(a)));
      default:
        return '';
    }
  };
  return emit(ast);
}

/* ---------------- 凡例などに使う TeX へ ---------------- */

export function toTeX(ast) {
  const emit = (n, parent = null) => {
    switch (n.type) {
      case 'num':
        return formatNumber(n.value);
      case 'var':
        return n.name;
      case 'const':
        return n.name === 'pi' ? '\\pi' : 'e';
      case 'neg': {
        const inner = emit(n.a, n);
        return precOf(n.a) < PREC.neg ? `-\\left(${inner}\\right)` : `-${inner}`;
      }
      case 'pow': {
        if (n.a.type === 'call' && FUNCS[n.a.name].tex && n.a.name !== 'sign') {
          // sin(x)^2 → \sin^{2} x
          return `${FUNCS[n.a.name].tex}^{${emit(n.b)}}${callArg(n.a.args[0])}`;
        }
        const base = precOf(n.a) <= PREC.pow || n.a.type === 'call' ? `\\left(${emit(n.a)}\\right)` : emit(n.a);
        return `${base}^{${emit(n.b)}}`;
      }
      case 'bin': {
        if (n.op === '/') return `\\frac{${emit(n.a)}}{${emit(n.b)}}`;
        const p = PREC[n.op];
        let a = emit(n.a, n);
        let b = emit(n.b, n);
        if (precOf(n.a) < p) a = `\\left(${a}\\right)`;
        if (precOf(n.b) < p || (precOf(n.b) === p && n.op === '-')) b = `\\left(${b}\\right)`;
        if (n.op === '*') {
          // 2x, 3\sin x のように書けるときは記号を省く
          const tight = n.b.type !== 'num' && !(n.b.type === 'neg') && !/^[0-9]/.test(b);
          return tight ? `${a}${/[A-Za-z]$/.test(a) && /^[A-Za-z]/.test(b) ? ' ' : ''}${b}` : `${a} \\cdot ${b}`;
        }
        return `${a} ${n.op} ${b}`;
      }
      case 'call': {
        const f = FUNCS[n.name];
        const arg = n.args[0];
        if (n.name === 'sqrt') return `\\sqrt{${emit(arg)}}`;
        if (n.name === 'abs') return `\\left|${emit(arg)}\\right|`;
        if (n.name === 'exp') return `e^{${emit(arg)}}`;
        if (n.name === 'logb') return `\\log_{${emit(arg)}}${callArg(n.args[1])}`;
        if (n.name === 'floor') return `\\lfloor ${emit(arg)} \\rfloor`;
        if (n.name === 'ceil') return `\\lceil ${emit(arg)} \\rceil`;
        if (!f.tex) return `\\operatorname{${n.name}}\\left(${emit(arg)}\\right)`;
        return `${f.tex}${callArg(arg)}`;
      }
      default:
        return '';
    }
  };
  // sin x / sin(2x+1) の書き分け
  const callArg = (arg) => (arg.type === 'var' || arg.type === 'num' || arg.type === 'const' ? ` ${emit(arg)}` : `\\left(${emit(arg)}\\right)`);
  return emit(ast);
}

/** 解析結果をまとめて返す (エラーは error に入る) */
export function analyze(src, vars = ['x']) {
  try {
    const ast = parseExpr(src, vars);
    return { ok: true, ast, fn: compileJS(ast) };
  } catch (err) {
    if (err instanceof ExprError) return { ok: false, error: err.message, pos: err.pos };
    throw err;
  }
}

/* ---------------- 見たまま入力 (MathLive) の LaTeX → 式 ---------------- */

const LATEX_FUNCS = new Set(['sin', 'cos', 'tan', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'ln', 'log', 'exp']);
const LATEX_DROP = new Set([',', ';', ':', '!', ' ', 'quad', 'qquad', 'displaystyle', 'textstyle']);

/**
 * 数式欄 (MathLive) の LaTeX を、グラフの式 (2x^2 - 3x + 1, sin(x), sqrt(x), (1/x) など) にする.
 * 分数は 2\frac{1}{x} が 21/x にならないよう、全体をかっこで包む. 変換できない書き方は ExprError.
 */
export function latexToExpr(src) {
  const s = String(src);
  let i = 0;
  const atom = (t) => (/^(\d+(\.\d+)?|[A-Za-z]|pi)$/.test(t) ? t : `(${t})`);
  const skip = () => {
    while (i < s.length && /\s/.test(s[i])) i++;
  };
  const command = () => {
    // s[i] は '\'
    i++;
    const m = /^[A-Za-z]+/.exec(s.slice(i));
    const name = m ? m[0] : s[i];
    i += m ? name.length : 1;
    return name;
  };
  /** { ... } か 1 文字分 */
  const group = () => {
    skip();
    if (s[i] === '{') {
      i++;
      const r = seq('}');
      i++;
      return r;
    }
    return token();
  };
  /** 関数の引数: (...) / \left( ... \right) / 1 つの項 */
  const argument = () => {
    skip();
    if (s[i] === '(' || s.startsWith('\\left(', i)) {
      i += s[i] === '(' ? 1 : 6;
      let depth = 1;
      let out = '';
      while (i < s.length) {
        if (s[i] === '(' || s.startsWith('\\left(', i)) depth++;
        if (s[i] === ')' || s.startsWith('\\right)', i)) {
          depth--;
          if (!depth) {
            i += s[i] === ')' ? 1 : 7;
            return out;
          }
        }
        out += token();
      }
      return out;
    }
    let out = token();
    // 2x のような数字と文字の並びはまとめて 1 つの引数にする
    while (i < s.length && /[0-9A-Za-z.]/.test(s[i])) out += token();
    return out;
  };
  const seq = (end) => {
    let out = '';
    while (i < s.length && s[i] !== end) out += token();
    return out;
  };
  const token = () => {
    skip();
    const ch = s[i];
    if (ch === undefined) return '';
    if (ch === '{') return `(${group()})`;
    if (ch === '^') {
      i++;
      return `^${atom(group())}`;
    }
    if (ch === '_') throw new ExprError('添字 (_) は式に使えません');
    if (ch !== '\\') {
      i++;
      return ch;
    }
    const name = command();
    if (LATEX_DROP.has(name)) return '';
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
      const a = group();
      const b = group();
      return `(${atom(a)}/${atom(b)})`;
    }
    if (name === 'sqrt') {
      skip();
      if (s[i] === '[') {
        i++;
        const n = seq(']');
        i++;
        return `(${atom(group())}^(1/${atom(n)}))`;
      }
      return `sqrt(${group()})`;
    }
    if (name === 'left' || name === 'right') {
      skip();
      const d = s[i] === '\\' ? command() : s[i++];
      if (d === '|') return name === 'left' ? 'abs(' : ')';
      if (d === '.') return '';
      return name === 'left' ? '(' : ')';
    }
    if (name === 'cdot' || name === 'times') return '*';
    if (name === 'div') return '/';
    if (name === 'pi') return ' pi ';
    if (name === 'exponentialE') return 'e';
    if (name === 'placeholder') {
      group();
      throw new ExprError('空欄 (□) があります');
    }
    if (name === 'mathrm' || name === 'operatorname' || name === 'text' || name === 'mathit') return group().replace(/[()]/g, '');
    if (name === 'log') {
      skip();
      if (s[i] === '_') {
        i++;
        const base = group();
        if (base === 'e') return `log(${argument()})`;
        if (base === '10') return `log10(${argument()})`;
        if (base === '2') return `log2(${argument()})`;
        return `logb(${base}, ${argument()})`;
      }
      // 底を書かない log x は自然対数 (高校の数学Ⅲと同じ)
      return `log(${argument()})`;
    }
    if (LATEX_FUNCS.has(name)) {
      skip();
      // \sin^{2} x → (sin(x))^2
      if (s[i] === '^') {
        i++;
        const p = atom(group());
        return `(${name}(${argument()}))^${p}`;
      }
      return `${name}(${argument()})`;
    }
    throw new ExprError(`「${name}」は式に使えません`);
  };
  let out = '';
  while (i < s.length) out += token();
  return out.replace(/\s+/g, ' ').trim();
}

/** 式 → 数式欄に表示する LaTeX (解析できなければそのまま) */
export function exprToLatex(src, vars = ['x']) {
  try {
    return toTeX(parseExpr(src, vars));
  } catch {
    return String(src ?? '');
  }
}
