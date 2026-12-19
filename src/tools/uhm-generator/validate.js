// Checks a generated .uhm script against the documented Hive 2 script language
// (u-he Hive-Wavetables reference) and evaluates its Wave formulas, so tests can
// confirm the script computes the same frames as the browser preview.

export const COMMANDS = ['Info', 'NumFrames', 'Seed', 'Wave', 'Spectrum', 'Phase', 'Import', 'Export', 'Move', 'Interpolate', 'Normalize', 'Envelope'];

const PARAMS = {
  Wave: ['start', 'end', 'blend', 'direction', 'target'],
  Spectrum: ['start', 'end', 'lowest', 'highest', 'blend', 'direction', 'target'],
  Phase: ['start', 'end', 'lowest', 'highest', 'blend', 'direction', 'target'],
  Move: ['start', 'end', 'to', 'blend', 'source', 'target'],
  Interpolate: ['start', 'end', 'type', 'target', 'snippets', 'threshold', 'weighting'],
  Normalize: ['start', 'end', 'metric', 'db', 'base', 'target'],
  Import: ['start', 'end', 'blend', 'from', 'target'],
  Export: ['source'],
  Envelope: ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 'l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'curve'],
};

export const FUNCTIONS = {
  acos: 1, asin: 1, atan: 1, atan2: 2, cos: 1, cosh: 1, sin: 1, sinh: 1, tan: 1, tanh: 1,
  abs: 1, ceil: 1, floor: 1, frac: 1, round: 1, select: 3,
  exp: 1, fac: 1, ln: 1, log: 1, log10: 1, pow: 2, sqrt: 1, lin_db: 1, db_lin: 1,
  env: 1, lowpass: 3, bandpass: 3, highpass: 3,
  main_fi: 2, main_fp: 2, aux1_fi: 2, aux1_fp: 2, aux2_fi: 2, aux2_fp: 2,
};
export const VARIABLES = ['e', 'pi', 'x', 'y', 'frame', 'table', 'index', 'phase', 'rand', 'randf', 'rands', 'main', 'aux1', 'aux2'];

const BLENDS = ['replace', 'add', 'sub', 'multiply', 'multiplyabs', 'divide', 'divideabs', 'min', 'max'];

// Tokenizer and recursive-descent parser for formula strings.
export function parseFormula(src) {
  let i = 0;
  const s = src;
  const skip = () => { while (i < s.length && s[i] === ' ') i++; };
  function primary() {
    skip();
    const c = s[i];
    if (c === '(') {
      i++;
      const e = comparison();
      skip();
      if (s[i] !== ')') throw new Error(`missing ) at ${i}`);
      i++;
      return e;
    }
    const numMatch = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (numMatch) { i += numMatch[0].length; return { t: 'num', v: Number(numMatch[0]) }; }
    const idMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (idMatch) {
      const name = idMatch[0];
      i += name.length;
      skip();
      if (s[i] === '(') {
        if (!(name in FUNCTIONS)) throw new Error(`unknown function ${name}`);
        i++;
        const args = [];
        skip();
        if (s[i] !== ')') {
          args.push(comparison());
          skip();
          while (s[i] === ',') { i++; args.push(comparison()); skip(); }
        }
        if (s[i] !== ')') throw new Error(`missing ) after ${name}`);
        i++;
        if (args.length !== FUNCTIONS[name]) throw new Error(`${name} expects ${FUNCTIONS[name]} argument(s)`);
        return { t: 'call', name, args };
      }
      if (!VARIABLES.includes(name)) throw new Error(`unknown variable ${name}`);
      return { t: 'var', name };
    }
    throw new Error(`unexpected '${c ?? 'end'}' at ${i}`);
  }
  function unary() {
    skip();
    if (s[i] === '-') { i++; return { t: 'neg', a: unary() }; }
    if (s[i] === '+') { i++; return unary(); }
    return primary();
  }
  function power() {
    const a = unary();
    skip();
    if (s[i] === '^') { i++; return { t: 'bin', op: '^', a, b: power() }; }
    return a;
  }
  function term() {
    let a = power();
    for (;;) {
      skip();
      if (s[i] === '*' || s[i] === '/' || s[i] === '%') { const op = s[i++]; a = { t: 'bin', op, a, b: power() }; } else return a;
    }
  }
  function sum() {
    let a = term();
    for (;;) {
      skip();
      if (s[i] === '+' || s[i] === '-') { const op = s[i++]; a = { t: 'bin', op, a, b: term() }; } else return a;
    }
  }
  function comparison() {
    let a = sum();
    for (;;) {
      skip();
      const two = s.slice(i, i + 2);
      if (['<=', '>=', '==', '!='].includes(two)) { i += 2; a = { t: 'bin', op: two, a, b: sum() }; }
      else if (s[i] === '<' || s[i] === '>') { const op = s[i++]; a = { t: 'bin', op, a, b: sum() }; }
      else return a;
    }
  }
  const ast = comparison();
  skip();
  if (i !== s.length) throw new Error(`trailing '${s.slice(i)}'`);
  return ast;
}

const frac = (x) => x - Math.floor(x);
const FN = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, abs: Math.abs, ceil: Math.ceil, floor: Math.floor, frac,
  round: Math.round, exp: Math.exp, ln: Math.log, log: Math.log, log10: Math.log10, pow: Math.pow, sqrt: Math.sqrt,
  select: (x, y, z) => (x === 1 ? y : z),
};

export function evalAst(ast, vars) {
  switch (ast.t) {
    case 'num': return ast.v;
    case 'var':
      if (ast.name === 'pi') return Math.PI;
      if (ast.name === 'e') return Math.E;
      if (!(ast.name in vars)) throw new Error(`variable ${ast.name} not provided`);
      return vars[ast.name];
    case 'neg': return -evalAst(ast.a, vars);
    case 'call': {
      const f = FN[ast.name];
      if (!f) throw new Error(`function ${ast.name} not evaluated`);
      return f(...ast.args.map((a) => evalAst(a, vars)));
    }
    case 'bin': {
      const a = evalAst(ast.a, vars);
      const b = evalAst(ast.b, vars);
      switch (ast.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '%': return a - b * Math.floor(a / b);
        case '^': return a ** b;
        case '<': return a < b ? 1 : 0;
        case '>': return a > b ? 1 : 0;
        case '<=': return a <= b ? 1 : 0;
        case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0;
        case '!=': return a !== b ? 1 : 0;
      }
    }
  }
  throw new Error('bad node');
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).split('\n').map((l) => l.replace(/\/\/.*$/, ''));
}

// Split a command line into words, keeping quoted strings whole.
function splitArgs(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') { quoted = !quoted; cur += ch; continue; }
    if (!quoted && /\s/.test(ch)) { if (cur) out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (quoted) throw new Error('unbalanced quotes');
  if (cur) out.push(cur);
  return out;
}

// Hive 2 rejects script lines around 1,000 characters; stay well under that.
export const MAX_LINE_LENGTH = 900;

export function validateScript(text) {
  const errors = [];
  const commands = [];
  if (/[\u201c\u201d\u2018\u2019]/.test(text)) errors.push('curly quotes');
  if (/[^\x00-\x7f]/.test(text)) errors.push('non-ASCII characters');
  if ((text.match(/\/\*/g) || []).length !== (text.match(/\*\//g) || []).length) errors.push('unbalanced block comment');
  let numFrames = 256;
  text.split(/\r?\n/).forEach((raw, idx) => {
    if (raw.length > MAX_LINE_LENGTH) errors.push(`line ${idx + 1}: ${raw.length} characters, over the ${MAX_LINE_LENGTH} limit`);
  });
  const lines = stripComments(text);
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) return;
    const where = `line ${idx + 1}`;
    let parts;
    try { parts = splitArgs(line); } catch (e) { errors.push(`${where}: ${e.message}`); return; }
    let name = parts[0];
    let assign = null;
    const eq = /^([A-Za-z]+)(=(.*))?$/.exec(name);
    if (eq && parts.length >= 1 && (name.includes('=') || parts[1] === '=')) {
      name = eq[1];
      if (eq[2]) assign = eq[3];
      else assign = parts[2] ?? '';
    }
    if (!COMMANDS.includes(name)) { errors.push(`${where}: unknown command ${name}`); return; }
    const rec = { name, params: {}, formula: null, line: idx + 1 };
    if (name === 'NumFrames' || name === 'Seed') {
      if (assign == null || !/^\d+$/.test(assign)) { errors.push(`${where}: ${name} needs = integer`); return; }
      rec.value = Number(assign);
      if (name === 'NumFrames') {
        if (rec.value < 1 || rec.value > 256) errors.push(`${where}: NumFrames out of range`);
        numFrames = rec.value;
      }
      commands.push(rec);
      return;
    }
    const rest = parts.slice(1);
    for (const tok of rest) {
      if (tok.startsWith('"')) {
        if (!tok.endsWith('"') || tok.length < 2) { errors.push(`${where}: bad quoted string`); continue; }
        if (rec.formula != null) errors.push(`${where}: more than one quoted string`);
        rec.formula = tok.slice(1, -1);
        continue;
      }
      const m = /^([A-Za-z]+)=(\S+)$/.exec(tok);
      if (!m) { errors.push(`${where}: bad token ${tok}`); continue; }
      const key = m[1].toLowerCase();
      if (!(PARAMS[name] || []).includes(key)) { errors.push(`${where}: ${name} has no parameter ${m[1]}`); continue; }
      rec.params[key] = m[2];
    }
    if (name === 'Info' && rec.formula == null) errors.push(`${where}: Info needs a quoted message`);
    if (['Wave', 'Spectrum', 'Phase'].includes(name)) {
      if (rec.formula == null) errors.push(`${where}: ${name} needs a quoted formula`);
      else {
        try { parseFormula(rec.formula); } catch (e) { errors.push(`${where}: formula error: ${e.message}`); }
      }
    }
    for (const key of ['start', 'end', 'to', 'from']) {
      if (key in rec.params) {
        const v = Number(rec.params[key]);
        if (!Number.isInteger(v) || v < 0 || v > numFrames - 1) errors.push(`${where}: ${key}=${rec.params[key]} outside frames 0-${numFrames - 1}`);
      }
    }
    if ('blend' in rec.params && !BLENDS.includes(rec.params.blend.toLowerCase())) errors.push(`${where}: unknown blend ${rec.params.blend}`);
    if ('target' in rec.params && !['main', 'aux1', 'aux2'].includes(rec.params.target.toLowerCase())) errors.push(`${where}: unknown target`);
    if (name === 'Normalize') {
      if ('metric' in rec.params && !['rms', 'peak', 'average', 'ptp'].includes(rec.params.metric.toLowerCase())) errors.push(`${where}: unknown metric`);
      if ('base' in rec.params && !['all', 'each'].includes(rec.params.base.toLowerCase())) errors.push(`${where}: unknown base`);
    }
    commands.push(rec);
  });
  return { ok: errors.length === 0, errors, commands, numFrames };
}

// Render frames from a validated script (supports the subset the generator
// emits: NumFrames, Wave, Spectrum DC removal, Normalize metric=Peak).
export function renderScript(text) {
  const v = validateScript(text);
  if (!v.ok) throw new Error(v.errors.join('; '));
  const n = v.numFrames;
  const size = 2048;
  let frames = Array.from({ length: n }, () => new Float64Array(size));
  for (const c of v.commands) {
    if (c.name === 'Wave') {
      const ast = parseFormula(c.formula);
      const start = c.params.start != null ? Number(c.params.start) : 0;
      const end = c.params.end != null ? Number(c.params.end) : n - 1;
      for (let f = start; f <= end; f++) {
        const table = end > start ? (f - start) / (end - start) : 0;
        const blend = (c.params.blend || 'replace').toLowerCase();
        if (blend !== 'replace' && blend !== 'add') throw new Error(`unsupported blend ${blend} in test renderer`);
        for (let i = 0; i < size; i++) {
          const y = evalAst(ast, { phase: i / size, index: i, frame: f, table, x: frames[f][i] });
          frames[f][i] = blend === 'add' ? frames[f][i] + y : y;
        }
      }
    } else if (c.name === 'Spectrum') {
      if (c.params.lowest === '0' && c.params.highest === '0' && c.formula.trim() === '0') {
        for (const fr of frames) {
          let mean = 0;
          for (const x of fr) mean += x;
          mean /= size;
          for (let i = 0; i < size; i++) fr[i] -= mean;
        }
      } else throw new Error('unsupported Spectrum in test renderer');
    } else if (c.name === 'Normalize') {
      if ((c.params.metric || 'rms').toLowerCase() !== 'peak') throw new Error('unsupported Normalize metric');
      const target = 10 ** (Number(c.params.db || 0) / 20);
      for (const fr of frames) {
        let peak = 0;
        for (const x of fr) peak = Math.max(peak, Math.abs(x));
        if (peak > 0) for (let i = 0; i < size; i++) fr[i] = (fr[i] / peak) * target;
      }
    }
  }
  return frames;
}
