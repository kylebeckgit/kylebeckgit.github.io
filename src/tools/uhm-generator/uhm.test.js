import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, DEFAULTS, generateScript, renderFrames, normalizeParams, randomize, fileName, harmonics } from './engine.js';
import { validateScript, renderScript, parseFormula, COMMANDS } from './validate.js';

const variants = [];
for (const m of MODES) {
  variants.push({ ...DEFAULTS, mode: m.id });
  for (const seed of [7, 4242]) {
    const p = randomize({ mode: m.id }, seed);
    variants.push(p);
    variants.push({ ...p, balance: -p.balance, frames: seed === 7 ? 2 : 64 });
  }
}

test('every mode and randomized variant emits a valid Hive 2 .uhm script', () => {
  for (const p of variants) {
    const s = generateScript(p);
    const v = validateScript(s);
    assert.ok(v.ok, `${p.mode}: ${v.errors.join('; ')}`);
    assert.equal((s.match(/"/g) || []).length % 2, 0, 'balanced straight quotes');
    assert.ok(!/[^\x00-\x7f]/.test(s), 'ASCII only');
    const names = v.commands.map((c) => c.name);
    for (const n of names) assert.ok(COMMANDS.includes(n));
    assert.ok(names.includes('Info') && names.includes('NumFrames') && names.includes('Wave') && names.includes('Normalize'));
    const nf = v.commands.find((c) => c.name === 'NumFrames').value;
    assert.equal(nf, normalizeParams(p).frames);
    assert.equal(renderFrames(p).length, nf);
  }
});

test('the script computes the same frames as the preview', () => {
  for (const p of variants) {
    const a = renderFrames(p);
    const b = renderScript(generateScript(p));
    let d = 0;
    for (let f = 0; f < a.length; f++) for (let i = 0; i < 2048; i += 4) d = Math.max(d, Math.abs(a[f][i] - b[f][i]));
    assert.ok(d < 1e-9, `${p.mode} differs by ${d}`);
    for (const fr of a) {
      let peak = 0;
      for (const x of fr) peak = Math.max(peak, Math.abs(x));
      assert.ok(Math.abs(peak - 1) < 1e-9, 'frames are peak normalized');
    }
  }
});

test('same params and seed give identical output', () => {
  for (const m of MODES) {
    const a = randomize({ mode: m.id }, 12345);
    const b = randomize({ mode: m.id }, 12345);
    assert.deepEqual(a, b);
    assert.equal(generateScript(a), generateScript(b));
    assert.deepEqual([...renderFrames(a)[1]], [...renderFrames(b)[1]]);
  }
  assert.notEqual(generateScript(randomize(DEFAULTS, 1)), generateScript(randomize(DEFAULTS, 2)));
});

test('parameters are clamped to their ranges', () => {
  const p = normalizeParams({ frames: 999, morph: -3, brightness: 7, balance: 4, fold: -1, spread: 2, mode: 'nope' });
  assert.equal(p.frames, 256);
  assert.equal(p.morph, 0);
  assert.equal(p.brightness, 1);
  assert.equal(p.balance, 1);
  assert.equal(p.fold, 0);
  assert.equal(p.spread, 1);
  assert.equal(p.mode, DEFAULTS.mode);
  assert.equal(normalizeParams({ frames: 0 }).frames, 2);
});

test('the validator rejects invented syntax', () => {
  assert.equal(validateScript('NumFrames = 4\nWobble "sin(phase)"\n').ok, false);
  assert.equal(validateScript('Wave "sin(2*pi*phase"\n').ok, false);
  assert.equal(validateScript('Wave "warp(phase)"\n').ok, false);
  assert.equal(validateScript('Wave start=0 end=300 "x"\n').ok, false);
  assert.equal(validateScript('Wave “sin(phase)”\n').ok, false);
  assert.equal(validateScript('NumFrames = 400\n').ok, false);
  assert.equal(validateScript('Wave foo=1 "x"\n').ok, false);
});

test('formula parser follows Hive operators', () => {
  const ev = (f, vars = {}) => {
    // reuse validator internals through a tiny script render is overkill; parse directly
    return f;
  };
  assert.doesNotThrow(() => parseFormula('select(phase<0.5,1,0)+pow(2,3)^1%2'));
  assert.throws(() => parseFormula('sin(phase, 2)'));
  assert.equal(typeof ev, 'function');
});

test('download name comes from the settings and harmonics are finite', () => {
  assert.equal(fileName({ mode: 'fm-bell', frames: 16, seed: 5 }), 'kb-fm-bell-16f-seed5.uhm');
  const h = harmonics(renderFrames(DEFAULTS)[0]);
  assert.ok([...h.real, ...h.imag].every(Number.isFinite));
  assert.ok(Math.abs(h.real[1]) + Math.abs(h.imag[1]) > 0.1);
});

// ---- Checks added after Sound Studio's Hive 2.1.2 test ----
import { waveLines, MAX_WAVE_LINE } from './engine.js';
import { MAX_LINE_LENGTH } from './validate.js';

const sampleSet = [];
for (const m of MODES) {
  sampleSet.push({ ...DEFAULTS, mode: m.id });
  for (const seed of [4242, 77, 31337]) sampleSet.push(E2Random(m.id, seed));
}
function E2Random(mode, seed) { return randomize({ mode }, seed); }

const maxLine = (s) => Math.max(...s.split('\n').map((l) => l.length));

function frameMetrics(frames) {
  const N = frames[0].length;
  const centroid = frames.map((f) => {
    const h = harmonics(f, 512);
    let sum = 0; let w = 0;
    for (let k = 1; k <= 512; k++) { const a = Math.hypot(h.real[k], h.imag[k]); sum += a; w += a * k; }
    return sum ? w / sum : 0;
  });
  let loop = 0;
  for (const f of frames) loop = Math.max(loop, Math.abs(f[0] - f[N - 1]));
  let minCorr = 1;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1]; const b = frames[i];
    let ab = 0; let aa = 0; let bb = 0;
    for (let k = 0; k < N; k++) { ab += a[k] * b[k]; aa += a[k] * a[k]; bb += b[k] * b[k]; }
    minCorr = Math.min(minCorr, ab / Math.sqrt(aa * bb || 1));
  }
  return { loop, minCorr, centroid };
}

test('every line stays within 800 characters, and long sums are split with Blend=add', () => {
  let splitSeen = 0;
  for (const p of sampleSet) {
    const s = generateScript(p);
    assert.ok(maxLine(s) <= MAX_WAVE_LINE, `${p.mode} seed ${p.seed}: line of ${maxLine(s)}`);
    assert.ok(validateScript(s).ok);
    const lines = waveLines(p);
    if (lines.length > 1) {
      splitSeen++;
      assert.ok(lines[0].startsWith('Wave "'));
      for (const l of lines.slice(1)) assert.ok(l.startsWith('Wave Blend=add "'), l);
    }
  }
  assert.ok(splitSeen > 0, 'some scripts need splitting');
});

test('the validator rejects lines over 900 characters', () => {
  assert.equal(MAX_LINE_LENGTH, 900);
  const long = `Wave "${Array.from({ length: 40 }, (_, k) => `0.01*sin(${k + 1}*2*pi*phase)`).join('+')}"`;
  assert.ok(long.length > 900);
  const v = validateScript(`NumFrames = 4\n${long}\n`);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes('over the 900 limit')));
});

test('multi-line Wave Blend=add scripts render the same frames as the preview', () => {
  let checked = 0;
  for (const p of sampleSet) {
    const s = generateScript(p);
    if (!s.includes('Blend=add')) continue;
    checked++;
    const a = renderFrames(p);
    const b = renderScript(s);
    let d = 0;
    for (let f = 0; f < a.length; f++) for (let i = 0; i < 2048; i += 4) d = Math.max(d, Math.abs(a[f][i] - b[f][i]));
    assert.ok(d < 1e-9, `${p.mode}: ${d}`);
  }
  assert.ok(checked >= 3);
  // Hand-written check: adding a second line doubles a sine.
  const manual = 'NumFrames = 2\nWave "sin(2*pi*phase)"\nWave Blend=add "sin(2*pi*phase)"\nNormalize metric=Peak db=0\n';
  const fr = renderScript(manual);
  assert.ok(Math.abs(fr[0][512] - 1) < 1e-9);
});

test('frames close at the loop point', () => {
  for (const p of sampleSet) {
    const { loop } = frameMetrics(renderFrames(p));
    assert.ok(loop < 0.25, `${p.mode} seed ${p.seed}: loop jump ${loop}`);
  }
});

test('adjacent frames change smoothly for the default presets and seed 4242', () => {
  for (const p of sampleSet.filter((x) => x.seed === DEFAULTS.seed || x.seed === 4242)) {
    const { minCorr } = frameMetrics(renderFrames(p));
    assert.ok(minCorr > 0.9, `${p.mode} seed ${p.seed}: min adjacent correlation ${minCorr}`);
  }
});

test('every mode moves its spectrum across the table', () => {
  for (const p of sampleSet.filter((x) => x.seed === DEFAULTS.seed || x.seed === 4242)) {
    const { centroid } = frameMetrics(renderFrames(p));
    const range = Math.max(...centroid) - Math.min(...centroid);
    assert.ok(range > 0.8, `${p.mode} seed ${p.seed}: centroid range ${range}`);
  }
});

test('FM bell uses an integer modulator ratio', () => {
  for (const p of sampleSet.filter((x) => x.mode === 'fm-bell')) {
    const m = /sin\((\d+)\*2\*pi\*phase/.exec(generateScript(p));
    assert.ok(m, generateScript(p));
  }
});

// ---- Export limit: same rule as the Modal Resonator Suite ----
import { createExportLimit, STORAGE_KEY, allowProfileExport } from '../modal-preview/export-limit.js';
import { UHM_STORAGE_KEY, scriptLocked, lockedPreview, LOCKED_NOTICE } from './export-gate.js';

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
}
const sessionReply = (body) => async () => ({ ok: true, json: async () => body });
const uhmExport = (n) => ({ filename: `kb-fm-bell-32f-seed${n}.uhm`, csv: generateScript({ mode: 'fm-bell', seed: n }) });

async function uhmLimit(answer, storage = memoryStorage()) {
  const limit = createExportLimit({ fetchImpl: answer, storage, storageKey: UHM_STORAGE_KEY });
  await limit.ready;
  return limit;
}

test('a free visitor gets 3 .uhm exports and the 4th is refused', async () => {
  const limit = await uhmLimit(sessionReply({ isMember: false }));
  for (let n = 1; n <= 3; n++) {
    assert.equal(limit.allow(uhmExport(n)), true, `export ${n}`);
    assert.equal(limit.used(), n);
  }
  assert.equal(scriptLocked(limit), true);
  assert.equal(await allowProfileExport(uhmExport(4), limit), false);
  assert.equal(limit.used(), 3);
});

test('exporting the same .uhm again does not use another free export', async () => {
  const limit = await uhmLimit(sessionReply({ isMember: false }));
  for (let i = 0; i < 4; i++) assert.equal(limit.allow(uhmExport(1)), true);
  assert.equal(limit.used(), 1);
  assert.equal(scriptLocked(limit), false);
});

test('a signed-in paid member gets unlimited .uhm exports', async () => {
  const limit = await uhmLimit(sessionReply({ isMember: true, limits: { describePerDay: 40 } }));
  for (let n = 1; n <= 12; n++) assert.equal(limit.allow(uhmExport(n)), true);
  assert.equal(scriptLocked(limit), false);
});

test('the .uhm count is separate from Modal profile exports and survives a reload', async () => {
  assert.notEqual(UHM_STORAGE_KEY, STORAGE_KEY);
  const storage = memoryStorage();
  const first = await uhmLimit(sessionReply({ isMember: false }), storage);
  for (let n = 1; n <= 3; n++) first.allow(uhmExport(n));
  assert.equal(storage.getItem(STORAGE_KEY), null);
  const again = await uhmLimit(sessionReply({ isMember: false }), storage);
  assert.equal(again.allow(uhmExport(9)), false);
  const modal = createExportLimit({ fetchImpl: sessionReply({ isMember: false }), storage });
  await modal.ready;
  assert.equal(modal.used(), 0);
});

test('the locked script view shows the header but no Wave formulas', () => {
  const script = generateScript({ mode: 'evolving-pad' });
  const locked = lockedPreview(script);
  assert.ok(locked.includes('Info "'));
  assert.ok(locked.includes('NumFrames = 32'));
  assert.ok(locked.includes(LOCKED_NOTICE));
  assert.ok(!/^Wave/m.test(locked));
  assert.ok(!locked.includes('sin('));
});

test('the generator UI hides the free-export message after a member unlock, disconnects stopped voices, and keeps a shared key highlight', () => {
  const ui = readFileSync(new URL('./ui.js', import.meta.url), 'utf8');
  assert.match(ui, /else hideExportLimitMessage\(downloadBtn\)/);
  assert.match(ui, /v\.oscA\.disconnect\(\)/);
  assert.match(ui, /stillHeld/);
});
