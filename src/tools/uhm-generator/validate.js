// Checks a .uhm script against the documented Hive 2 script language
// (u-he Hive-Wavetables reference) and renders multi-technique scripts
// (Wave, Spectrum, Phase, all 9 Blend modes, aux1/aux2 buffers, Envelope,
// SVF filters, Move, Interpolate, Normalize) for the browser preview and tests.

import { frameSpectrum, fromSpectrum } from './dsp.js';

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

export const BLENDS = ['replace', 'add', 'sub', 'multiply', 'multiplyabs', 'divide', 'divideabs', 'min', 'max'];
export const INTERPOLATE_TYPES = ['switch', 'crossfade', 'spectrum', 'zerophase', 'morph1', 'morph2'];
const ENVELOPE_CURVES = ['linear', 'logarithmic', 'exponential', 'quadric'];
const BUFFERS = ['main', 'aux1', 'aux2'];
const DIRECTIONS = ['forward', 'backward'];
const FRAME_SIZE = 2048;

// Tokenizer and recursive-descent parser for formula strings.
export function parseFormula(src) {
  let i = 0;
  let nextSite = 0;
  const s = src;
  const skip = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  function primary() {
    skip();
    const c = s[i];
    if (c === '(') {
      i++;
      const e = comparison();
      skip();
      if (s[i] !== ')') throw new Error(`missing ) at ${i}`);
      i++;
      if (e && typeof e === 'object') e.paren = true;
      return e;
    }
    const numMatch = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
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
        if (name === 'select' && args[0]?.t === 'bin' && ['<', '>', '<=', '>=', '==', '!='].includes(args[0].op) && !args[0].paren) {
          throw new Error('select() comparison condition must be parenthesized, e.g. select((a>b), x, y)');
        }
        return { t: 'call', name, args, site: nextSite++ };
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

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const frac = (x) => x - Math.floor(x);
function factorial(n) {
  const k = Math.max(0, Math.min(170, Math.floor(n)));
  let r = 1;
  for (let j = 2; j <= k; j++) r *= j;
  return r;
}

const FN = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: (x) => Math.asin(clamp(x, -1, 1)),
  acos: (x) => Math.acos(clamp(x, -1, 1)), atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, abs: Math.abs, ceil: Math.ceil,
  floor: Math.floor, frac, round: Math.round, exp: Math.exp, fac: factorial,
  ln: (x) => Math.log(Math.max(1e-12, x)), log: (x) => Math.log(Math.max(1e-12, x)),
  log10: (x) => Math.log10(Math.max(1e-12, x)),
  pow: (a, b) => (a < 0 && !Number.isInteger(b) ? -Math.pow(-a, b) : Math.pow(a, b)),
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  lin_db: (x) => 20 * Math.log10(Math.max(1e-6, Math.abs(x))),
  db_lin: (x) => Math.pow(10, x / 20),
  select: (x, y, z) => (x > 0 ? y : z),
};

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readBufferSample(bufs, name, frameVal, sampleVal) {
  const arr = bufs[name];
  if (!arr || !arr.length) return 0;
  const f = clamp(Math.round(frameVal), 0, arr.length - 1);
  const fr = arr[f];
  const n = fr.length;
  const wrapped = ((sampleVal % n) + n) % n;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % n;
  const t = wrapped - i0;
  return fr[i0] * (1 - t) + fr[i1] * t;
}

function evalEnvelope(env, pos) {
  if (!env || !env.times.length) return 0;
  const x = clamp(Number.isFinite(pos) ? pos : 0, 0, 1);
  const { times, levels, curve } = env;
  const total = times[times.length - 1];
  const target = total > 0 ? x * total : 0;
  for (let i = 1; i < times.length; i++) {
    if (target <= times[i] || i === times.length - 1) {
      const span = times[i] - times[i - 1];
      let t = span > 0 ? clamp((target - times[i - 1]) / span, 0, 1) : 1;
      if (curve === 'exponential') t = t * t;
      else if (curve === 'logarithmic') t = Math.sqrt(t);
      else if (curve === 'quadric') t = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
      return levels[i - 1] + (levels[i] - levels[i - 1]) * t;
    }
  }
  return levels[levels.length - 1] || 0;
}

function stepSvf(state, input, cutoff, resonance, mode) {
  const c = clamp(Number.isFinite(cutoff) ? cutoff : 0.5, 0.002, 0.96);
  const r = clamp(Number.isFinite(resonance) ? resonance : 0, 0, 0.98);
  const g = Math.tan(Math.PI * c * 0.48);
  const k = 2 * (1 - r * 0.96);
  const a1 = 1 / (1 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  const v3 = input - state.ic2;
  const v1 = a1 * state.ic1 + a2 * v3;
  const v2 = state.ic2 + a2 * state.ic1 + a3 * v3;
  state.ic1 = 2 * v1 - state.ic1;
  state.ic2 = 2 * v2 - state.ic2;
  if (mode === 'lowpass') return v2;
  if (mode === 'bandpass') return v1;
  return input - k * v1 - v2;
}

function astUsesFilter(ast) {
  if (!ast) return false;
  if (ast.t === 'call') {
    if (ast.name === 'lowpass' || ast.name === 'bandpass' || ast.name === 'highpass') return true;
    return ast.args.some(astUsesFilter);
  }
  if (ast.t === 'neg') return astUsesFilter(ast.a);
  if (ast.t === 'bin') return astUsesFilter(ast.a) || astUsesFilter(ast.b);
  return false;
}

function astUsesVar(ast, name) {
  if (!ast) return false;
  if (ast.t === 'var') return ast.name === name;
  if (ast.t === 'call') return ast.args.some((a) => astUsesVar(a, name));
  if (ast.t === 'neg') return astUsesVar(ast.a, name);
  if (ast.t === 'bin') return astUsesVar(ast.a, name) || astUsesVar(ast.b, name);
  return false;
}

export function evalAst(ast, vars, ctx = null) {
  switch (ast.t) {
    case 'num': return ast.v;
    case 'var':
      if (ast.name === 'pi') return Math.PI;
      if (ast.name === 'e') return Math.E;
      if (ast.name === 'rand') return ctx?.rand ? ctx.rand() * 2 - 1 : 0;
      if (ast.name === 'randf') return vars.randf ?? 0;
      if (ast.name === 'rands') return vars.rands ?? 0;
      if (!(ast.name in vars)) throw new Error(`variable ${ast.name} not provided`);
      return vars[ast.name];
    case 'neg': return -evalAst(ast.a, vars, ctx);
    case 'call': {
      const name = ast.name;
      if (name === 'env') {
        const p = evalAst(ast.args[0], vars, ctx);
        return evalEnvelope(ctx?.envelope, p);
      }
      if (name === 'lowpass' || name === 'bandpass' || name === 'highpass') {
        const input = evalAst(ast.args[0], vars, ctx);
        const cutoff = evalAst(ast.args[1], vars, ctx);
        const res = evalAst(ast.args[2], vars, ctx);
        if (!ctx?.svf) return input;
        let st = ctx.svf.get(ast.site);
        if (!st) { st = { ic1: 0, ic2: 0 }; ctx.svf.set(ast.site, st); }
        return stepSvf(st, input, cutoff, res, name);
      }
      if (name === 'main_fi' || name === 'aux1_fi' || name === 'aux2_fi') {
        const bufName = name.slice(0, -3);
        const fi = evalAst(ast.args[0], vars, ctx);
        const si = evalAst(ast.args[1], vars, ctx);
        return ctx?.buffers ? readBufferSample(ctx.buffers, bufName, fi, si) : 0;
      }
      if (name === 'main_fp' || name === 'aux1_fp' || name === 'aux2_fp') {
        const bufName = name.slice(0, -3);
        const fi = evalAst(ast.args[0], vars, ctx);
        const ph = evalAst(ast.args[1], vars, ctx);
        return ctx?.buffers ? readBufferSample(ctx.buffers, bufName, fi, ph * FRAME_SIZE) : 0;
      }
      const f = FN[name];
      if (!f) throw new Error(`function ${name} not evaluated`);
      return f(...ast.args.map((a) => evalAst(a, vars, ctx)));
    }
    case 'bin': {
      const a = evalAst(ast.a, vars, ctx);
      const b = evalAst(ast.b, vars, ctx);
      switch (ast.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? 0 : a / b;
        case '%': return b === 0 ? 0 : a - b * Math.floor(a / b);
        case '^': return a < 0 && !Number.isInteger(b) ? -Math.pow(-a, b) : a ** b;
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
export const STRICT_MAX_LINE_LENGTH = 800;

export function validateScript(text, options = {}) {
  const maxLineLength = options.maxLineLength ?? MAX_LINE_LENGTH;
  const disallowIO = Boolean(options.disallowIO);
  const requireSource = Boolean(options.requireSource);
  const errors = [];
  const commands = [];
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, errors: ['empty script'], commands: [], numFrames: 0 };
  }
  if (/[\u201c\u201d\u2018\u2019]/.test(text)) errors.push('curly quotes');
  if (/[^\x00-\x7f]/.test(text)) errors.push('non-ASCII characters');
  if ((text.match(/\/\*/g) || []).length !== (text.match(/\*\//g) || []).length) errors.push('unbalanced block comment');
  let numFrames = 256;
  text.split(/\r?\n/).forEach((raw, idx) => {
    if (raw.length > maxLineLength) errors.push(`line ${idx + 1}: ${raw.length} characters, over the ${maxLineLength} limit`);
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
    if (disallowIO && (name === 'Import' || name === 'Export')) {
      errors.push(`${where}: ${name} is not allowed`);
      return;
    }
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
      const m = /^([A-Za-z0-9_]+)=(\S+)$/.exec(tok);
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
    if ('lowest' in rec.params || 'highest' in rec.params) {
      const lo = 'lowest' in rec.params ? Number(rec.params.lowest) : 0;
      const hi = 'highest' in rec.params ? Number(rec.params.highest) : 1024;
      if (!Number.isInteger(lo) || lo < 0 || lo > 1024) errors.push(`${where}: lowest out of range 0-1024`);
      if (!Number.isInteger(hi) || hi < 0 || hi > 1024) errors.push(`${where}: highest out of range 0-1024`);
      if (Number.isInteger(lo) && Number.isInteger(hi) && lo > hi) errors.push(`${where}: lowest > highest`);
    }
    if ('blend' in rec.params && !BLENDS.includes(rec.params.blend.toLowerCase())) errors.push(`${where}: unknown blend ${rec.params.blend}`);
    if ('direction' in rec.params && !DIRECTIONS.includes(rec.params.direction.toLowerCase())) errors.push(`${where}: unknown direction ${rec.params.direction}`);
    if ('target' in rec.params && !BUFFERS.includes(rec.params.target.toLowerCase())) errors.push(`${where}: unknown target`);
    if ('source' in rec.params && !BUFFERS.includes(rec.params.source.toLowerCase())) errors.push(`${where}: unknown source`);
    if (name === 'Normalize') {
      if ('metric' in rec.params && !['rms', 'peak', 'average', 'ptp'].includes(rec.params.metric.toLowerCase())) errors.push(`${where}: unknown metric`);
      if ('base' in rec.params && !['all', 'each'].includes(rec.params.base.toLowerCase())) errors.push(`${where}: unknown base`);
      if ('db' in rec.params && !Number.isFinite(Number(rec.params.db))) errors.push(`${where}: bad db value`);
    }
    if (name === 'Move') {
      if (!('end' in rec.params)) errors.push(`${where}: Move requires end=`);
      if (!('to' in rec.params)) errors.push(`${where}: Move requires to=`);
      if ('start' in rec.params && 'end' in rec.params && Number(rec.params.start) > Number(rec.params.end)) {
        errors.push(`${where}: Move start > end`);
      }
    }
    if (name === 'Interpolate') {
      if ('type' in rec.params && !INTERPOLATE_TYPES.includes(rec.params.type.toLowerCase())) errors.push(`${where}: unknown interpolate type ${rec.params.type}`);
    }
    if (name === 'Envelope') {
      if ('curve' in rec.params && !ENVELOPE_CURVES.includes(rec.params.curve.toLowerCase())) errors.push(`${where}: unknown envelope curve ${rec.params.curve}`);
      for (const [k, v] of Object.entries(rec.params)) {
        if (k === 'curve') continue;
        if (!Number.isFinite(Number(v))) errors.push(`${where}: Envelope ${k} must be numeric`);
      }
    }
    commands.push(rec);
  });
  if (requireSource && !commands.some((c) => c.name === 'Wave' || c.name === 'Spectrum')) {
    errors.push('script must contain at least one Wave or Spectrum command');
  }
  return { ok: errors.length === 0, errors, commands, numFrames };
}

function applyBlend(prev, next, blend) {
  switch (blend) {
    case 'replace': return next;
    case 'add': return prev + next;
    case 'sub': return prev - next;
    case 'multiply': return prev * next;
    case 'multiplyabs': return prev * Math.abs(next);
    case 'divide': return Math.abs(next) > 1e-12 ? prev / next : prev;
    case 'divideabs': return Math.abs(next) > 1e-12 ? prev / Math.abs(next) : prev;
    case 'min': return Math.min(prev, next);
    case 'max': return Math.max(prev, next);
    default: return next;
  }
}

function buildEnvelope(params) {
  const curve = (params.curve || 'linear').toLowerCase();
  const times = [0];
  const levels = [Number(params.l0 ?? 0)];
  let tAcc = 0;
  for (let k = 1; k <= 8; k++) {
    const tk = params[`t${k}`];
    const lk = params[`l${k}`];
    if (tk == null && lk == null) continue;
    const dt = Math.max(0, Number(tk ?? 0));
    tAcc += dt;
    times.push(tAcc);
    levels.push(Number(lk ?? levels[levels.length - 1]));
  }
  if (times.length === 1) {
    times.push(1);
    levels.push(levels[0]);
  }
  return { times, levels, curve };
}

function frameMetric(fr, metric) {
  const n = fr.length;
  if (metric === 'peak') {
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(fr[i]));
    return peak;
  }
  if (metric === 'rms') {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += fr[i] * fr[i];
    return Math.sqrt(sum / n);
  }
  if (metric === 'average') {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Math.abs(fr[i]);
    return sum / n;
  }
  // ptp (peak-to-peak / 2)
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    if (fr[i] < lo) lo = fr[i];
    if (fr[i] > hi) hi = fr[i];
  }
  return (hi - lo) * 0.5;
}

// Render all frames from a validated Hive 2 .uhm script.
export function renderScript(text, options = {}) {
  const v = validateScript(text, options);
  if (!v.ok) throw new Error(v.errors.join('; '));
  const n = v.numFrames;
  const size = FRAME_SIZE;
  const buffers = {
    main: Array.from({ length: n }, () => new Float64Array(size)),
    aux1: Array.from({ length: n }, () => new Float64Array(size)),
    aux2: Array.from({ length: n }, () => new Float64Array(size)),
  };
  let seed = 1234;
  let rand = mulberry32(seed);
  let envelope = null;

  for (const c of v.commands) {
    if (c.name === 'Seed') {
      seed = c.value || 1;
      rand = mulberry32(seed);
      continue;
    }
    if (c.name === 'Envelope') {
      envelope = buildEnvelope(c.params);
      continue;
    }
    if (c.name === 'Wave') {
      const ast = parseFormula(c.formula);
      const start = c.params.start != null ? Number(c.params.start) : 0;
      const end = c.params.end != null ? Number(c.params.end) : n - 1;
      const blend = (c.params.blend || 'replace').toLowerCase();
      const targetName = (c.params.target || 'main').toLowerCase();
      const target = buffers[targetName];
      const backward = (c.params.direction || 'forward').toLowerCase() === 'backward';
      const usesSvf = astUsesFilter(ast);
      const rands = rand() * 2 - 1;
      for (let f = start; f <= end; f++) {
        const table = end > start ? (f - start) / (end - start) : 0;
        const randf = rand() * 2 - 1;
        const ctx = { rand, envelope, buffers, svf: new Map() };
        const fr = target[f];
        const nextFrame = new Float64Array(size);
        // Pre-warm SVF filters over 1 cycle so periodic wave filtering closes smoothly.
        if (usesSvf) {
          let warmY = 0;
          for (let step = 0; step < size; step++) {
            const i = backward ? size - 1 - step : step;
            warmY = evalAst(ast, {
              phase: i / size, index: i, frame: f, table,
              x: fr[i], y: warmY,
              main: buffers.main[f][i], aux1: buffers.aux1[f][i], aux2: buffers.aux2[f][i],
              randf, rands,
            }, ctx);
          }
        }
        let y = 0;
        for (let step = 0; step < size; step++) {
          const i = backward ? size - 1 - step : step;
          const out = evalAst(ast, {
            phase: i / size, index: i, frame: f, table,
            x: fr[i], y,
            main: buffers.main[f][i], aux1: buffers.aux1[f][i], aux2: buffers.aux2[f][i],
            randf, rands,
          }, ctx);
          y = Number.isFinite(out) ? out : 0;
          nextFrame[i] = applyBlend(fr[i], y, blend);
        }
        target[f] = nextFrame;
      }
      continue;
    }
    if (c.name === 'Spectrum' || c.name === 'Phase') {
      const ast = parseFormula(c.formula);
      const start = c.params.start != null ? Number(c.params.start) : 0;
      const end = c.params.end != null ? Number(c.params.end) : n - 1;
      const lowest = c.params.lowest != null ? Number(c.params.lowest) : 0;
      const highest = c.params.highest != null ? Number(c.params.highest) : size / 2;
      const blend = (c.params.blend || 'replace').toLowerCase();
      const targetName = (c.params.target || 'main').toLowerCase();
      const target = buffers[targetName];
      const backward = (c.params.direction || 'forward').toLowerCase() === 'backward';
      const isPhase = c.name === 'Phase';
      const rands = rand() * 2 - 1;
      const half = size >>> 1;

      // Fast path for DC removal: Spectrum lowest=0 highest=0 "0"
      if (!isPhase && lowest === 0 && highest === 0 && blend === 'replace' && c.formula.trim() === '0') {
        for (let f = start; f <= end; f++) {
          const fr = target[f];
          let mean = 0;
          for (let i = 0; i < size; i++) mean += fr[i];
          mean /= size;
          for (let i = 0; i < size; i++) fr[i] -= mean;
        }
        continue;
      }

      const needMain = targetName !== 'main' && astUsesVar(ast, 'main');
      const needAux1 = targetName !== 'aux1' && astUsesVar(ast, 'aux1');
      const needAux2 = targetName !== 'aux2' && astUsesVar(ast, 'aux2');

      for (let f = start; f <= end; f++) {
        const table = end > start ? (f - start) / (end - start) : 0;
        const randf = rand() * 2 - 1;
        const ctx = { rand, envelope, buffers, svf: new Map() };
        const { mag, phase } = frameSpectrum(target[f]);
        const auxMain = targetName === 'main' ? { mag, phase } : (needMain ? frameSpectrum(buffers.main[f]) : null);
        const aux1Sp = targetName === 'aux1' ? { mag, phase } : (needAux1 ? frameSpectrum(buffers.aux1[f]) : null);
        const aux2Sp = targetName === 'aux2' ? { mag, phase } : (needAux2 ? frameSpectrum(buffers.aux2[f]) : null);
        const arr = isPhase ? phase : mag;
        const count = highest - lowest + 1;
        let y = 0;
        for (let step = 0; step < count; step++) {
          const bin = backward ? highest - step : lowest + step;
          const out = evalAst(ast, {
            phase: bin / half, index: bin, frame: f, table,
            x: arr[bin], y,
            main: auxMain ? (isPhase ? auxMain.phase : auxMain.mag)[bin] : 0,
            aux1: aux1Sp ? (isPhase ? aux1Sp.phase : aux1Sp.mag)[bin] : 0,
            aux2: aux2Sp ? (isPhase ? aux2Sp.phase : aux2Sp.mag)[bin] : 0,
            randf, rands,
          }, ctx);
          y = Number.isFinite(out) ? out : 0;
          arr[bin] = applyBlend(arr[bin], y, blend);
        }
        target[f] = fromSpectrum(mag, phase, size);
      }
      continue;
    }
    if (c.name === 'Move') {
      const start = c.params.start != null ? Number(c.params.start) : 0;
      const end = c.params.end != null ? Number(c.params.end) : n - 1;
      const to = c.params.to != null ? Number(c.params.to) : 0;
      const blend = (c.params.blend || 'replace').toLowerCase();
      const srcName = (c.params.source || 'main').toLowerCase();
      const dstName = (c.params.target || 'main').toLowerCase();
      const snap = [];
      for (let f = start; f <= end; f++) snap.push(new Float64Array(buffers[srcName][f]));
      for (let k = 0; k < snap.length; k++) {
        const destIdx = to + k;
        if (destIdx < 0 || destIdx >= n) break;
        const srcFr = snap[k];
        const dstFr = buffers[dstName][destIdx];
        for (let i = 0; i < size; i++) dstFr[i] = applyBlend(dstFr[i], srcFr[i], blend);
      }
      continue;
    }
    if (c.name === 'Interpolate') {
      const start = c.params.start != null ? Number(c.params.start) : 0;
      const end = c.params.end != null ? Number(c.params.end) : n - 1;
      const type = (c.params.type || 'crossfade').toLowerCase();
      const targetName = (c.params.target || 'main').toLowerCase();
      const target = buffers[targetName];
      if (end - start <= 1) continue;
      const first = target[start];
      const last = target[end];
      if (type === 'switch') {
        const mid = (start + end) / 2;
        for (let f = start + 1; f < end; f++) {
          target[f] = new Float64Array(f < mid ? first : last);
        }
      } else if (type === 'crossfade') {
        for (let f = start + 1; f < end; f++) {
          const t = (f - start) / (end - start);
          const out = new Float64Array(size);
          for (let i = 0; i < size; i++) out[i] = first[i] * (1 - t) + last[i] * t;
          target[f] = out;
        }
      } else {
        // spectrum / morph1 / morph2 / zerophase
        const spA = frameSpectrum(first);
        const spB = frameSpectrum(last);
        const zeroPhase = type === 'zerophase';
        const bins = spA.mag.length;
        for (let f = start + 1; f < end; f++) {
          const t = (f - start) / (end - start);
          const mag = new Float64Array(bins);
          const ph = new Float64Array(bins);
          for (let k = 0; k < bins; k++) {
            mag[k] = spA.mag[k] * (1 - t) + spB.mag[k] * t;
            if (zeroPhase) {
              ph[k] = 0;
            } else {
              let diff = spB.phase[k] - spA.phase[k];
              while (diff > Math.PI) diff -= 2 * Math.PI;
              while (diff < -Math.PI) diff += 2 * Math.PI;
              ph[k] = spA.phase[k] + diff * t;
            }
          }
          target[f] = fromSpectrum(mag, ph, size);
        }
      }
      continue;
    }
    if (c.name === 'Normalize') {
      const start = c.params.start != null ? Number(c.params.start) : 0;
      const end = c.params.end != null ? Number(c.params.end) : n - 1;
      const metric = (c.params.metric || 'rms').toLowerCase();
      const base = (c.params.base || 'each').toLowerCase();
      const targetName = (c.params.target || 'main').toLowerCase();
      const target = buffers[targetName];
      const gainTarget = 10 ** (Number(c.params.db || 0) / 20);
      if (base === 'all') {
        let maxLevel = 0;
        for (let f = start; f <= end; f++) maxLevel = Math.max(maxLevel, frameMetric(target[f], metric));
        if (maxLevel > 1e-12) {
          const scale = gainTarget / maxLevel;
          for (let f = start; f <= end; f++) {
            const fr = target[f];
            for (let i = 0; i < size; i++) fr[i] *= scale;
          }
        }
      } else {
        for (let f = start; f <= end; f++) {
          const fr = target[f];
          const level = frameMetric(fr, metric);
          if (level > 1e-12) {
            const scale = gainTarget / level;
            for (let i = 0; i < size; i++) fr[i] *= scale;
          }
        }
      }
    }
  }
  return buffers.main;
}

// Strict validator + render sanity check (for AI-generated and custom .uhm scripts).
export function validateAndRender(text, options = {}) {
  const strictOpts = {
    maxLineLength: options.maxLineLength ?? STRICT_MAX_LINE_LENGTH,
    disallowIO: options.disallowIO ?? true,
    requireSource: options.requireSource ?? true,
  };
  const v = validateScript(text, strictOpts);
  if (!v.ok) return { ok: false, errors: v.errors, frames: null, numFrames: v.numFrames, commands: v.commands };
  let frames;
  try {
    frames = renderScript(text, strictOpts);
  } catch (err) {
    return { ok: false, errors: [err.message || 'render failed'], frames: null, numFrames: v.numFrames, commands: v.commands };
  }
  let maxPeak = 0;
  for (let f = 0; f < frames.length; f++) {
    const fr = frames[f];
    for (let i = 0; i < fr.length; i++) {
      const sample = fr[i];
      if (!Number.isFinite(sample)) {
        return { ok: false, errors: [`frame ${f} produced non-finite sample`], frames: null, numFrames: v.numFrames, commands: v.commands };
      }
      const a = Math.abs(sample);
      if (a > maxPeak) maxPeak = a;
    }
  }
  if (maxPeak < 1e-4) {
    return { ok: false, errors: ['rendered wavetable is silent'], frames: null, numFrames: v.numFrames, commands: v.commands };
  }
  const quality = analyzeWavetableQuality(frames);
  if (strictOpts.strictQuality && quality.warnings.length) {
    return {
      ok: false,
      errors: quality.warnings,
      warnings: quality.warnings,
      quality,
      frames,
      numFrames: v.numFrames,
      commands: v.commands,
    };
  }
  return {
    ok: true,
    errors: [],
    warnings: quality.warnings,
    quality,
    frames,
    numFrames: v.numFrames,
    commands: v.commands,
  };
}

/**
 * Auto-parenthesize bare comparison operators in the first argument of select(...)
 * inside quoted formulas so Hive 2's parser accepts them:
 *   select(a>0, x, y) -> select((a>0), x, y)
 */
export function parenthesizeSelectConditions(script) {
  return String(script || '').replace(/"([^"]*)"/g, (_whole, formula) => {
    let out = '';
    let idx = 0;
    while (idx < formula.length) {
      const m = /\bselect\s*\(/g;
      m.lastIndex = idx;
      const hit = m.exec(formula);
      if (!hit) {
        out += formula.slice(idx);
        break;
      }
      out += formula.slice(idx, hit.index + hit[0].length);
      let pos = hit.index + hit[0].length;
      let depth = 0;
      let commaPos = -1;
      while (pos < formula.length) {
        const ch = formula[pos];
        if (ch === '(') depth += 1;
        else if (ch === ')') {
          if (depth === 0) break;
          depth -= 1;
        } else if (ch === ',' && depth === 0) {
          commaPos = pos;
          break;
        }
        pos += 1;
      }
      if (commaPos === -1) {
        out += formula.slice(hit.index + hit[0].length);
        break;
      }
      const condRaw = formula.slice(hit.index + hit[0].length, commaPos);
      const cond = condRaw.trim();
      let alreadyWrapped = false;
      if (cond.startsWith('(') && cond.endsWith(')')) {
        let d = 0;
        alreadyWrapped = true;
        for (let k = 0; k < cond.length - 1; k += 1) {
          if (cond[k] === '(') d += 1;
          else if (cond[k] === ')') d -= 1;
          if (d === 0) { alreadyWrapped = false; break; }
        }
      }
      let hasTopComparison = false;
      {
        let d = 0;
        for (let k = 0; k < cond.length; k += 1) {
          const ch = cond[k];
          if (ch === '(') d += 1;
          else if (ch === ')') d -= 1;
          else if (d === 0 && (ch === '<' || ch === '>' || cond.slice(k, k + 2) === '==' || cond.slice(k, k + 2) === '!=')) {
            hasTopComparison = true;
            break;
          }
        }
      }
      out += (hasTopComparison && !alreadyWrapped) ? `(${cond})` : condRaw;
      idx = commaPos;
    }
    return `"${out}"`;
  });
}

function pearsonCorr(a, b) {
  const n = Math.min(a.length, b.length);
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i += 1) { meanA += a[i]; meanB += b[i]; }
  meanA /= n;
  meanB /= n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-12 ? num / den : 1;
}

function frameRmsDb(fr) {
  let sum = 0;
  for (let i = 0; i < fr.length; i += 1) sum += fr[i] * fr[i];
  const rms = Math.sqrt(sum / fr.length);
  return 20 * Math.log10(Math.max(1e-6, rms));
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

/**
 * Heuristic audio-quality checks without Hive:
 * - Loop wrap discontinuity (especially on the last frame)
 * - Abrupt interior layer endings (sharp correlation drop or RMS lurch)
 * - Uneven morphs (low median adjacent-frame correlation)
 */
export function analyzeWavetableQuality(frames) {
  const warnings = [];
  const n = frames.length;
  if (!n) return { warnings, maxLoopJump: 0, lastFrameLoopJump: 0, minStepCorr: 1, maxRmsJumpDb: 0, medianStepCorr: 1 };

  const loopJumps = frames.map((fr) => Math.abs(fr[fr.length - 1] - fr[0]));
  const maxLoopJump = Math.max(...loopJumps);
  const lastFrameLoopJump = loopJumps[n - 1];
  const medLoop = median(loopJumps);
  if (lastFrameLoopJump > 0.08 || (lastFrameLoopJump > 0.05 && lastFrameLoopJump > Math.max(0.02, medLoop * 3))) {
    warnings.push(`last frame (${n - 1}) loop wrap discontinuity (${lastFrameLoopJump.toFixed(3)} vs median ${medLoop.toFixed(3)})`);
  } else if (maxLoopJump > 0.12) {
    const worstIdx = loopJumps.indexOf(maxLoopJump);
    warnings.push(`frame ${worstIdx} loop wrap discontinuity (${maxLoopJump.toFixed(3)})`);
  }

  const corrs = [];
  const rmsDbs = frames.map(frameRmsDb);
  let maxRmsJumpDb = 0;
  let worstRmsStep = -1;
  for (let f = 0; f < n - 1; f += 1) {
    corrs.push(pearsonCorr(frames[f], frames[f + 1]));
    const dRms = Math.abs(rmsDbs[f + 1] - rmsDbs[f]);
    if (dRms > maxRmsJumpDb) { maxRmsJumpDb = dRms; worstRmsStep = f; }
  }
  const minStepCorr = corrs.length ? Math.min(...corrs) : 1;
  const medianStepCorr = corrs.length ? median(corrs) : 1;

  if (n >= 8) {
    if (medianStepCorr < 0.6) {
      warnings.push(`uneven morph: median adjacent-frame correlation is ${medianStepCorr.toFixed(2)}`);
    } else {
      for (let f = 0; f < corrs.length; f += 1) {
        const neighbors = [];
        if (f > 0) neighbors.push(corrs[f - 1]);
        if (f + 1 < corrs.length) neighbors.push(corrs[f + 1]);
        const neighAvg = neighbors.length ? neighbors.reduce((a, b) => a + b, 0) / neighbors.length : medianStepCorr;
        if (corrs[f] < 0.65 && neighAvg - corrs[f] > 0.25) {
          warnings.push(`abrupt transition between frames ${f} and ${f + 1} (correlation ${corrs[f].toFixed(2)} vs neighbor ${neighAvg.toFixed(2)})`);
          break;
        }
      }
    }
    if (maxRmsJumpDb > 2.5 && worstRmsStep >= 0) {
      warnings.push(`abrupt level jump of ${maxRmsJumpDb.toFixed(1)} dB between frames ${worstRmsStep} and ${worstRmsStep + 1}`);
    }
  }

  return { warnings, maxLoopJump, lastFrameLoopJump, minStepCorr, maxRmsJumpDb, medianStepCorr };
}
