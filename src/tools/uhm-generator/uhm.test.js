import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, DEFAULTS, generateScript, renderFrames, normalizeParams, randomize, fileName, harmonics } from './engine.js';
import { validateScript, renderScript, validateAndRender, parenthesizeSelectConditions, parseFormula, COMMANDS, MAX_LINE_LENGTH, STRICT_MAX_LINE_LENGTH } from './validate.js';
import { waveLines, MAX_WAVE_LINE } from './engine.js';
import { fft, ifft, frameSpectrum, fromSpectrum, encodeWavetableWav } from './dsp.js';
import { LLM_EXAMPLES } from './samples.js';
import {
  createHistory, createAB, switchAB, copyAB,
  encodeParamsToQuery, decodeParamsFromSearch, scriptFileName,
  readUhmPresets, saveUhmPreset, deleteUhmPreset,
} from './panel-state.js';
import { createExportLimit, STORAGE_KEY, allowProfileExport } from '../modal-preview/export-limit.js';
import { UHM_STORAGE_KEY, scriptLocked, lockedPreview, LOCKED_NOTICE } from './export-gate.js';
import {
  BODY_IMPRINTS, HARMONIC_SCALES, IMAGE_STARTER_PATTERNS, MODIFIER_CURVES,
  MODIFIER_ORDERS, PAINTER_HARMONICS, VARIATION_PRESETS, WAV_EXPORT_FORMATS,
  appendModifiersToScript, applyHarmonicScale, applyModifiersFast,
  buildHybridMorphScript, buildKeyframeTableScript, buildPaintedScript,
  buildVariationPackZip, encodeWavForTarget, generateStarterImageLuma,
  harmonicMacro, hasActiveModifiers, imageLumaToKeyframes, keyframeToWaveform,
  makeKeyframe, normalizeModifiers, renderKeyframeTableFast,
  renderPaintedFramesFast, waveformToKeyframe,
} from './sculpt.js';
import { listZip } from '../zebra-theme/zip.js';
import { packHandoffFrames, unpackHandoffFrames } from '../wavetable-shared/handoff.js';
import { framesToUhm } from '../spline-studio/uhm-bridge.js';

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
  assert.equal(validateScript('Wave \u201csin(phase)\u201d\n').ok, false);
  assert.equal(validateScript('NumFrames = 400\n').ok, false);
  assert.equal(validateScript('Wave foo=1 "x"\n').ok, false);
});

test('formula parser follows Hive operators', () => {
  assert.doesNotThrow(() => parseFormula('select((phase<0.5),1,0)+pow(2,3)^1%2'));
  assert.throws(() => parseFormula('sin(phase, 2)'));
});

test('download name comes from the settings and harmonics are finite', () => {
  assert.equal(fileName({ mode: 'fm-bell', frames: 16, seed: 5 }), 'kb-fm-bell-16f-seed5.uhm');
  const h = harmonics(renderFrames(DEFAULTS)[0]);
  assert.ok([...h.real, ...h.imag].every(Number.isFinite));
  assert.ok(Math.abs(h.real[1]) + Math.abs(h.imag[1]) > 0.1);
});

// ---- FFT accuracy & wavefold odd/even direction ----
test('FFT harmonics matches direct DFT and spectrum roundtrips cleanly', () => {
  const frame = renderFrames({ ...DEFAULTS, mode: 'fm-bell', frames: 8 })[3];
  const fast = harmonics(frame, 32);
  const n = frame.length;
  for (let k = 1; k <= 32; k++) {
    let re = 0; let im = 0;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * k * i) / n;
      re += frame[i] * Math.cos(a);
      im += frame[i] * Math.sin(a);
    }
    assert.ok(Math.abs(fast.real[k] - (2 / n) * re) < 1e-5, `real[${k}]`);
    assert.ok(Math.abs(fast.imag[k] - (2 / n) * im) < 1e-5, `imag[${k}]`);
  }
  const { mag, phase } = frameSpectrum(frame);
  const back = fromSpectrum(mag, phase, n);
  let err = 0;
  for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(frame[i] - back[i]));
  assert.ok(err < 1e-10, `spectrum roundtrip err ${err}`);
  // Direct fft/ifft check
  const r = Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const j = new Float64Array(8);
  fft(r, j);
  ifft(r, j);
  for (let i = 0; i < 8; i++) assert.ok(Math.abs(r[i] - (i + 1)) < 1e-10);
});

test('wavefold-pwm odd/even balance adds the octave pulse for even-heavy (negative) balance, not odd-heavy', () => {
  const oddScript = generateScript({ ...DEFAULTS, mode: 'wavefold-pwm', balance: 1 });
  const evenScript = generateScript({ ...DEFAULTS, mode: 'wavefold-pwm', balance: -1 });
  assert.ok(!oddScript.includes('frac(2*phase'), 'odd-heavy should not add octave even pulse');
  assert.ok(evenScript.includes('frac(2*phase'), 'even-heavy should add octave even pulse');
  const evenFrame = renderFrames({ ...DEFAULTS, mode: 'wavefold-pwm', balance: -1, frames: 8 })[4];
  const oddFrame = renderFrames({ ...DEFAULTS, mode: 'wavefold-pwm', balance: 1, frames: 8 })[4];
  const hEven = harmonics(evenFrame, 16);
  const hOdd = harmonics(oddFrame, 16);
  let evenRatioNeg = 0; let evenRatioPos = 0;
  for (let k = 2; k <= 16; k += 2) {
    evenRatioNeg += Math.hypot(hEven.real[k], hEven.imag[k]);
    evenRatioPos += Math.hypot(hOdd.real[k], hOdd.imag[k]);
  }
  assert.ok(evenRatioNeg > evenRatioPos, `even balance should have more even-harmonic energy (${evenRatioNeg} vs ${evenRatioPos})`);
});

// ---- Multi-technique renderer & strict validator ----
test('multi-technique renderer supports aux1/aux2, Envelope, SVF filters, Spectrum, Phase, Move, Interpolate, all 9 Blends, and Normalize', () => {
  const script = [
    'Info "Multi-technique integration test"',
    'NumFrames = 8',
    'Seed = 99',
    'Envelope l0=0.2 t1=0.5 l1=1 t2=0.5 l2=0.4 curve=linear',
    'Wave target=aux1 "sin(2*pi*phase) + 0.5*sin(4*pi*phase)"',
    'Wave target=aux2 "lowpass(aux1, 0.2 + 0.4*table, 0.4)"',
    'Wave "bandpass(aux1, 0.15 + 0.3*table, 0.5) + highpass(aux2, 0.2, 0.2) * env(table)"',
    'Wave Blend=add "0.3*sin(2*pi*phase)"',
    'Wave Blend=sub "0.05*sin(6*pi*phase)"',
    'Wave Blend=multiply "0.8 + 0.2*cos(2*pi*phase)"',
    'Wave Blend=multiplyabs "0.9 + 0.1*sin(2*pi*phase)"',
    'Wave Blend=divide "1.1"',
    'Wave Blend=divideabs "1.05"',
    'Wave Blend=min "0.95"',
    'Wave Blend=max "-0.95"',
    'Spectrum lowest=1 highest=16 Blend=multiply "1/(1 + 0.05*index)"',
    'Phase lowest=2 highest=16 Blend=add "0.2*table"',
    'Move start=0 end=0 to=7 source=aux1 target=aux2 Blend=replace',
    'Interpolate start=0 end=7 type=morph1 target=aux2',
    'Wave Blend=add "0.2*aux2"',
    'Spectrum lowest=0 highest=0 "0"',
    'Normalize metric=rms db=-3 base=all',
    'Normalize metric=Peak db=0 base=each',
  ].join('\n') + '\n';
  const res = validateAndRender(script);
  assert.ok(res.ok, res.errors.join('; '));
  assert.equal(res.frames.length, 8);
  for (const fr of res.frames) {
    let peak = 0;
    for (const x of fr) {
      assert.ok(Number.isFinite(x));
      peak = Math.max(peak, Math.abs(x));
    }
    assert.ok(Math.abs(peak - 1) < 1e-6);
  }
});

test('strict validator rejects Import/Export, silent scripts, and lines over 800 characters', () => {
  assert.equal(STRICT_MAX_LINE_LENGTH, 800);
  const io = validateAndRender('NumFrames = 4\nImport "foo.wav"\nWave "sin(2*pi*phase)"\n');
  assert.equal(io.ok, false);
  assert.ok(io.errors.some((e) => e.includes('Import is not allowed')));

  const silent = validateAndRender('NumFrames = 4\nWave "0"\n');
  assert.equal(silent.ok, false);
  assert.ok(silent.errors.some((e) => e.includes('silent')));

  const over800 = `NumFrames = 4\nWave "${Array.from({ length: 36 }, (_, k) => `0.01*sin(${k + 1}*2*pi*phase)`).join('+')}"\n`;
  assert.ok(over800.split('\n')[1].length > 800);
  assert.equal(validateAndRender(over800).ok, false);
});

test('all 4 curated multi-technique LLM_EXAMPLES pass strict validation and rendering', () => {
  assert.equal(LLM_EXAMPLES.length, 4);
  for (const ex of LLM_EXAMPLES) {
    const res = validateAndRender(ex.script);
    assert.ok(res.ok, `${ex.id}: ${res.errors.join('; ')}`);
    assert.equal(res.frames.length, 64);
    for (const line of ex.script.split('\n')) {
      assert.ok(line.length <= STRICT_MAX_LINE_LENGTH, `${ex.id} line too long: ${line.length}`);
    }
  }
});

// ---- Panel state: history, A/B, share links, saved presets ----
test('panel history, A/B compare, share query, and saved presets work cleanly', () => {
  const s1 = { kind: 'builtin', params: { ...DEFAULTS, seed: 1 } };
  const s2 = { kind: 'builtin', params: { ...DEFAULTS, seed: 2 } };
  const h = createHistory(s1);
  assert.equal(h.canUndo(), false);
  assert.equal(h.commit(s2), true);
  assert.equal(h.canUndo(), true);
  assert.deepEqual(h.undo(), s1);
  assert.equal(h.canRedo(), true);
  assert.deepEqual(h.redo(), s2);

  let ab = createAB();
  const toB = switchAB(ab, s1, 'b');
  ab = toB.ab;
  assert.equal(ab.active, 'b');
  assert.deepEqual(toB.load, s1);
  const backA = switchAB(ab, s2, 'a');
  ab = backA.ab;
  assert.deepEqual(backA.load, s1);
  ab = copyAB(ab, s2);
  assert.deepEqual(ab.b, s2);

  const q = encodeParamsToQuery({ ...DEFAULTS, mode: 'fm-bell', frames: 64, fold: 0.75, seed: 777 });
  const decoded = decodeParamsFromSearch(q);
  assert.equal(decoded.mode, 'fm-bell');
  assert.equal(decoded.frames, 64);
  assert.equal(decoded.fold, 0.75);
  assert.equal(decoded.seed, 777);
  assert.equal(decodeParamsFromSearch('?unrelated=1'), null);
  assert.equal(scriptFileName('Glassy FM bell!', 64), 'kb-glassy-fm-bell-64f.uhm');

  const store = memoryStorage();
  saveUhmPreset(store, { name: 'My Bell', state: s2 });
  assert.equal(readUhmPresets(store).length, 1);
  assert.equal(deleteUhmPreset(store, 'My Bell'), true);
  assert.equal(readUhmPresets(store).length, 0);
});

// ---- Checks added after Sound Studio's Hive 2.1.2 test ----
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

test('the generator UI keeps member unlock cleanup, voice cleanup, linear crossfade, and touch-glide keys', () => {
  const ui = readFileSync(new URL('./ui.js', import.meta.url), 'utf8');
  assert.match(ui, /else hideExportLimitMessage\(downloadBtn\)/);
  assert.match(ui, /v\.oscA\.disconnect\(\)/);
  assert.match(ui, /stillHeld/);
  assert.match(ui, /const gainA = 1 - t;/);
  assert.match(ui, /setPointerCapture/);
  assert.ok(!ui.includes('blended with a saw'), 'wavefold-pwm note updated from saw to triangle');
  const syncBlock = ui.match(/function syncControls\(\) \{[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(syncBlock.length > 0, 'found syncControls');
  assert.ok(!syncBlock.includes('addEventListener'), 'syncControls must never attach duplicate event listeners');
});

test('encodeWavetableWav emits a 32-bit float 48 kHz mono WAV matching rendered frames', () => {
  const frames = renderFrames({ ...DEFAULTS, frames: 8 });
  const wav = encodeWavetableWav(frames, 48000);
  assert.equal(wav.length, 44 + 8 * 2048 * 4);
  const view = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  assert.equal(view.getUint16(20, true), 3, 'IEEE float format');
  assert.equal(view.getUint16(22, true), 1, 'mono');
  assert.equal(view.getUint32(24, true), 48000, '48 kHz');
  assert.equal(view.getUint16(34, true), 32, '32-bit float');
  assert.ok(Math.abs(view.getFloat32(44, true) - frames[0][0]) < 1e-6);
});

test('Harmonic Painter emits valid <=800-char Hive 2 .uhm scripts for every macro pair', () => {
  const pairs = [
    ['saw', 'vocal'],
    ['square', 'bell'],
    ['octaves', 'sub-air'],
    ['clear', 'random'],
  ];
  for (const [aName, bName] of pairs) {
    const a = harmonicMacro(aName, PAINTER_HARMONICS);
    const b = harmonicMacro(bName, PAINTER_HARMONICS);
    const script = buildPaintedScript(a, b, { numFrames: 32, phaseSpread: 0.25 });
    for (const line of script.split('\n')) {
      assert.ok(line.length <= STRICT_MAX_LINE_LENGTH, `${aName}->${bName} line too long: ${line.length}`);
    }
    const res = validateAndRender(script);
    assert.ok(res.ok, `${aName}->${bName}: ${res.errors.join('; ')}`);
    assert.equal(res.frames.length, 32);
    const fast = renderPaintedFramesFast(a, b, { numFrames: 32, phaseSpread: 0.25 });
    let err = 0;
    for (let f = 0; f < 32; f += 7) {
      for (let i = 0; i < 2048; i += 4) err = Math.max(err, Math.abs(res.frames[f][i] - fast[f][i]));
    }
    assert.ok(err < 1e-6, `renderPaintedFramesFast(${aName}->${bName}) err=${err}`);
  }
});

test('Animated Modifier Rack appends valid native Hive 2 .uhm commands and alters the rendered table', () => {
  const base = generateScript({ ...DEFAULTS, mode: 'harmonic-morph', frames: 16 });
  assert.equal(hasActiveModifiers({ fold: 0, tilt: 0, sub: 0, grit: 0 }), false);
  assert.equal(appendModifiersToScript(base, normalizeModifiers({})), base);

  const modded = appendModifiersToScript(base, { fold: 0.65, tilt: 0.4, sub: 0.5, grit: 0.35 });
  assert.notEqual(modded, base);
  const baseRes = validateAndRender(base);
  const modRes = validateAndRender(modded);
  assert.ok(modRes.ok, modRes.errors.join('; '));
  assert.equal(modRes.frames.length, 16);
  // Last frame should clearly differ after Wavefold + Tilt + Sub + Grit
  let maxDiff = 0;
  for (let i = 0; i < 2048; i += 1) {
    maxDiff = Math.max(maxDiff, Math.abs(baseRes.frames[15][i] - modRes.frames[15][i]));
  }
  assert.ok(maxDiff > 0.15, `expected audible frame difference, got ${maxDiff}`);
});

test('Handoff binary pack/unpack preserves frames and Bridge framesToUhm passes Generator strict validator', () => {
  const frames = renderFrames({ ...DEFAULTS, mode: 'fm-bell', frames: 8 });
  const packed = packHandoffFrames(frames);
  const unpacked = unpackHandoffFrames(packed);
  assert.equal(unpacked.length, 8);
  assert.equal(unpacked[0].length, 2048);
  assert.ok(Math.abs(unpacked[3][512] - frames[3][512]) < 1e-6);

  const bridgeUhm = framesToUhm(unpacked, { keyframes: 4, harmonics: 20, numFrames: 16, name: 'Bridge Handoff' });
  const checked = validateAndRender(bridgeUhm.script);
  assert.ok(checked.ok, `Bridge -> Generator .uhm must pass strict validator: ${checked.errors.join('; ')}`);
  assert.equal(checked.frames.length, 16);
});

test('Phase Dispersion, Vowel Formant, Comb Phaser, and Spectral Hybrid Morph A->B pass strict .uhm validation', () => {
  const base = generateScript({ ...DEFAULTS, mode: 'harmonic-morph', frames: 16 });
  const baseRes = validateAndRender(base);

  const dispScript = appendModifiersToScript(base, { disperse: 0.8 });
  assert.match(dispScript, /Phase lowest=2 highest=64 Blend=add/);
  const dispRes = validateAndRender(dispScript);
  assert.ok(dispRes.ok, dispRes.errors.join('; '));
  let dispDiff = 0;
  for (let i = 0; i < 2048; i += 1) dispDiff = Math.max(dispDiff, Math.abs(baseRes.frames[15][i] - dispRes.frames[15][i]));
  assert.ok(dispDiff > 0.15, `phase dispersion should visibly smear the cycle, diff=${dispDiff}`);

  const vowelRes = validateAndRender(appendModifiersToScript(base, { comb: -0.85 }));
  assert.ok(vowelRes.ok, vowelRes.errors.join('; '));
  const combRes = validateAndRender(appendModifiersToScript(base, { comb: 0.85 }));
  assert.ok(combRes.ok, combRes.errors.join('; '));

  const framesA = renderFrames({ ...DEFAULTS, mode: 'harmonic-morph', frames: 16 });
  const framesB = renderFrames({ ...DEFAULTS, mode: 'fm-bell', frames: 16, fold: 0.8 });
  const hybrid = buildHybridMorphScript(framesA, framesB, { numFrames: 32, keyframes: 8, harmonics: 24, name: 'Saw to FM Bell' });
  const hybRes = validateAndRender(hybrid.script);
  assert.ok(hybRes.ok, hybRes.errors.join('; '));
  assert.equal(hybRes.frames.length, 32);
  assert.ok(hybrid.match >= 90, `hybrid morph match ${hybrid.match}%`);

  for (const body of BODY_IMPRINTS.filter((b) => b.id !== 'none')) {
    const bScript = appendModifiersToScript(base, { body: body.id });
    for (const line of bScript.split('\n')) {
      assert.ok(line.length <= STRICT_MAX_LINE_LENGTH, `${body.id} line too long: ${line.length}`);
    }
    const bRes = validateAndRender(bScript);
    assert.ok(bRes.ok, `${body.id}: ${bRes.errors.join('; ')}`);
    assert.equal(bRes.frames.length, 16);
  }

  // Verify fast typed-array Modifier Rack matches full .uhm AST renderer bit-for-bit
  const comboMods = { fold: 0.55, disperse: 0.65, comb: -0.7, tilt: 0.3, sub: 0.4, grit: 0.25, body: 'bronze-plate' };
  const astRes = validateAndRender(appendModifiersToScript(base, comboMods));
  assert.ok(astRes.ok, astRes.errors.join('; '));
  const fastFrames = applyModifiersFast(baseRes.frames, comboMods);
  let maxErr = 0;
  for (let f = 0; f < astRes.frames.length; f += 1) {
    for (let i = 0; i < 2048; i += 4) {
      maxErr = Math.max(maxErr, Math.abs(astRes.frames[f][i] - fastFrames[f][i]));
    }
  }
  assert.ok(maxErr < 1e-6, `applyModifiersFast must match .uhm AST output, maxErr=${maxErr}`);
});

test('All 6 expanded Osc FX modifiers (bend, sync, pd, shift, sparse, filter) pass strict .uhm validation and match fast DSP', () => {
  const base = generateScript({ ...DEFAULTS, mode: 'harmonic-morph', frames: 16 });
  const baseRes = validateAndRender(base);
  assert.ok(baseRes.ok, baseRes.errors.join('; '));

  const cases = [
    ['bend+', { bend: 0.72 }],
    ['bend-', { bend: -0.68 }],
    ['sync', { sync: 0.65 }],
    ['pd', { pd: 0.6 }],
    ['shift+', { shift: 0.64 }],
    ['shift-', { shift: -0.7 }],
    ['sparse', { sparse: 0.75 }],
    ['filter-lp', { filter: 0.74 }],
    ['filter-hp', { filter: -0.66 }],
    ['full-stack-pos', {
      fold: 0.4, bend: 0.5, sync: 0.35, pd: 0.3, disperse: 0.45,
      comb: 0.55, sparse: 0.4, shift: 0.5, filter: 0.6, tilt: 0.25,
      sub: 0.35, grit: 0.2, body: 'glass-bowl',
    }],
    ['full-stack-neg', {
      fold: 0.3, bend: -0.5, sync: 0.25, pd: 0.4, disperse: 0.35,
      comb: -0.6, sparse: 0.35, shift: -0.55, filter: -0.5, tilt: -0.3,
      sub: 0.25, grit: 0.15, body: 'marimba-wood',
    }],
  ];

  for (const [label, mods] of cases) {
    const script = appendModifiersToScript(base, mods);
    for (const line of script.split('\n')) {
      assert.ok(line.length <= STRICT_MAX_LINE_LENGTH, `${label} line too long: ${line.length}`);
    }
    const astRes = validateAndRender(script);
    assert.ok(astRes.ok, `${label} failed validation: ${astRes.errors.join('; ')}`);
    assert.equal(astRes.frames.length, 16);

    const fastFrames = applyModifiersFast(baseRes.frames, mods);
    let maxErr = 0;
    let diffFromBase = 0;
    for (let f = 0; f < astRes.frames.length; f += 1) {
      for (let i = 0; i < 2048; i += 4) {
        maxErr = Math.max(maxErr, Math.abs(astRes.frames[f][i] - fastFrames[f][i]));
        diffFromBase = Math.max(diffFromBase, Math.abs(astRes.frames[f][i] - baseRes.frames[f][i]));
      }
    }
    assert.ok(maxErr < 1e-6, `${label}: applyModifiersFast diverged from AST, maxErr=${maxErr}`);
    assert.ok(diffFromBase > 0.05, `${label}: modifier produced negligible audible change (${diffFromBase})`);
  }
});

test('buildVariationPackZip bundles 6 variations into Tonverk .wav, Bitwig .wt, Hive 2 .uhm, and README.txt', async () => {
  const p = { ...DEFAULTS, mode: 'harmonic-morph', frames: 16 };
  const baseFrames = renderFrames(p);
  const baseScript = generateScript(p);
  const pack = await buildVariationPackZip({ baseFrames, baseScript, name: 'Warm Saw' });
  assert.equal(pack.variationCount, VARIATION_PRESETS.length);
  assert.equal(pack.fileCount, VARIATION_PRESETS.length * 3 + 1);
  assert.match(pack.filename, /^warm-saw-variation-pack\.zip$/);
  const entries = listZip(pack.zip).map((e) => e.name);
  assert.equal(entries.length, VARIATION_PRESETS.length * 3 + 1);
  assert.equal(entries.filter((n) => n.includes('/Tonverk/') && n.endsWith('-64f.wav')).length, 6);
  assert.equal(entries.filter((n) => n.includes('/Bitwig/') && n.endsWith('.wt')).length, 6);
  assert.equal(entries.filter((n) => n.includes('/Hive2/') && n.endsWith('.uhm')).length, 6);
  assert.ok(entries.some((n) => n.endsWith('/README.txt')));
});

test('Universal WAV export formats emit valid Serum/Vital clm, Tonverk, Zebra 3, and Eurorack 64x256 PCM16 WAVs', () => {
  const frames = renderFrames({ ...DEFAULTS, mode: 'harmonic-morph', frames: 32 });
  const dec = new TextDecoder();

  const serum = encodeWavForTarget(frames, 'serum');
  assert.equal(serum.format.frames, 256);
  const sView = new DataView(serum.bytes.buffer, serum.bytes.byteOffset, serum.bytes.byteLength);
  assert.equal(dec.decode(serum.bytes.slice(0, 4)), 'RIFF');
  assert.equal(sView.getUint16(20, true), 3); // IEEE float32
  assert.equal(sView.getUint32(24, true), 44100);
  assert.equal(dec.decode(serum.bytes.slice(36, 40)), 'clm ');
  assert.match(dec.decode(serum.bytes.slice(44, 92)), /^<!>2048 /);
  assert.equal(serum.bytes.byteLength, 44 + 56 + 256 * 2048 * 4);

  const euro = encodeWavForTarget(frames, 'eurorack');
  const eView = new DataView(euro.bytes.buffer, euro.bytes.byteOffset, euro.bytes.byteLength);
  assert.equal(eView.getUint16(20, true), 1); // PCM16
  assert.equal(eView.getUint16(34, true), 16);
  assert.equal(eView.getUint32(24, true), 44100);
  assert.equal(euro.bytes.byteLength, 44 + 64 * 256 * 2);

  for (const fmt of WAV_EXPORT_FORMATS) {
    const res = encodeWavForTarget(frames, fmt.id);
    assert.ok(res.bytes.byteLength > 1000, `${fmt.id} should produce non-empty WAV`);
  }

  const surge = encodeWavForTarget(frames, 'surge');
  assert.equal(surge.format.frames, 0, 'Surge export keeps the tool frame count');
  assert.equal(surge.frameCount, 32);
  assert.equal(surge.frameSize, 2048);
  const surgeView = new DataView(surge.bytes.buffer, surge.bytes.byteOffset, surge.bytes.byteLength);
  assert.equal(dec.decode(surge.bytes.slice(36, 40)), 'srge');
  assert.equal(surgeView.getUint32(40, true), 8);
  assert.equal(surgeView.getInt32(44, true), 1);
  assert.equal(surgeView.getInt32(48, true), 2048);
  assert.equal(surge.bytes.byteLength, 44 + 16 + 32 * 2048 * 4);
});

test('Multi-keyframe Waveform Draw, Phase Editor, and Harmonic Scale Lock pass strict .uhm validation and fast DSP parity', () => {
  // Freehand waveform round-trip
  const drawn = new Float64Array(128);
  for (let i = 0; i < 128; i += 1) {
    const ph = (i / 128) * 2 * Math.PI;
    drawn[i] = Math.sin(ph) + 0.45 * Math.sin(3 * ph + 0.7) + 0.25 * Math.sin(5 * ph - 1.1);
  }
  const kfDrawn = waveformToKeyframe(drawn, PAINTER_HARMONICS);
  const recon = keyframeToWaveform(kfDrawn, 128);
  let corr = 0;
  let nA = 0;
  let nB = 0;
  for (let i = 0; i < 128; i += 1) {
    corr += drawn[i] * recon[i];
    nA += drawn[i] * drawn[i];
    nB += recon[i] * recon[i];
  }
  assert.ok(corr / Math.sqrt(nA * nB) > 0.995, 'freehand waveform -> harmonic/phase round-trip should preserve shape');

  // Harmonic scale lock zeroes disallowed partials
  const fullSaw = harmonicMacro('saw', PAINTER_HARMONICS);
  const octOnly = applyHarmonicScale(fullSaw, 'octaves');
  assert.equal(octOnly[2], 0); // 3rd partial masked
  assert.ok(octOnly[0] > 0 && octOnly[1] > 0 && octOnly[3] > 0); // 1, 2, 4 preserved
  for (const s of HARMONIC_SCALES) {
    const masked = applyHarmonicScale(fullSaw, s.id);
    assert.ok(masked.some((v) => v > 0), `scale ${s.id} should keep energy`);
  }

  // 4-keyframe table with custom phases + phase drift
  const kf2 = makeKeyframe('vocal', PAINTER_HARMONICS);
  kf2.phase[2] = 1.4;
  kf2.phase[5] = -2.1;
  const kf3 = makeKeyframe('bell', PAINTER_HARMONICS);
  kf3.mag = applyHarmonicScale(kf3.mag, 'major');
  const kf4 = makeKeyframe('square', PAINTER_HARMONICS);
  const kfs = [kfDrawn, kf2, kf3, kf4];

  const script = buildKeyframeTableScript(kfs, { numFrames: 24, phaseSpread: 0.25, title: '4-KF Custom' });
  for (const line of script.split('\n')) {
    assert.ok(line.length <= STRICT_MAX_LINE_LENGTH, `keyframe script line too long: ${line.length}`);
  }
  const astRes = validateAndRender(script);
  assert.ok(astRes.ok, `keyframe script invalid: ${astRes.errors.join('; ')}`);
  assert.equal(astRes.frames.length, 24);

  const fastFrames = renderKeyframeTableFast(kfs, { numFrames: 24, phaseSpread: 0.25 });
  let maxErr = 0;
  for (let f = 0; f < 24; f += 1) {
    for (let i = 0; i < 2048; i += 4) {
      maxErr = Math.max(maxErr, Math.abs(astRes.frames[f][i] - fastFrames[f][i]));
    }
  }
  assert.ok(maxErr < 1e-6, `renderKeyframeTableFast must match AST output, maxErr=${maxErr}`);
});

test('Image -> Wavetable converts starter patterns in Spectral and Waveform scan modes to strict .uhm', () => {
  for (const pat of IMAGE_STARTER_PATTERNS) {
    const img = generateStarterImageLuma(pat.id, 64, 64);
    for (const mode of ['spectral', 'waveform']) {
      const kfs = imageLumaToKeyframes(img.luma, img.width, img.height, { mode, keyframes: 6, contrast: 1.2 });
      assert.equal(kfs.length, 6);
      const script = buildKeyframeTableScript(kfs, { numFrames: 16, phaseSpread: 0.1, title: `Image ${pat.id} ${mode}` });
      const res = validateAndRender(script);
      assert.ok(res.ok, `${pat.id}/${mode} invalid: ${res.errors.join('; ')}`);
      assert.equal(res.frames.length, 16);
    }
  }
});

test('Modifier Rack morph curves and FX routing orders pass strict .uhm validation and match fast DSP', () => {
  const base = generateScript({ ...DEFAULTS, mode: 'harmonic-morph', frames: 16 });
  const baseRes = validateAndRender(base);
  const sampleBase = { fold: 0.55, bend: 0.45, comb: 0.6, disperse: 0.4, filter: 0.65, sub: 0.25 };

  const orderOutputs = {};
  for (const curve of MODIFIER_CURVES) {
    for (const order of MODIFIER_ORDERS) {
      const mods = { ...sampleBase, curve: curve.id, order: order.id };
      const script = appendModifiersToScript(base, mods);
      for (const line of script.split('\n')) {
        assert.ok(line.length <= STRICT_MAX_LINE_LENGTH, `${curve.id}/${order.id} line too long: ${line.length}`);
      }
      const astRes = validateAndRender(script);
      assert.ok(astRes.ok, `${curve.id}/${order.id} failed: ${astRes.errors.join('; ')}`);
      const fastFrames = applyModifiersFast(baseRes.frames, mods);
      let maxErr = 0;
      for (let f = 0; f < astRes.frames.length; f += 1) {
        for (let i = 0; i < 2048; i += 8) {
          maxErr = Math.max(maxErr, Math.abs(astRes.frames[f][i] - fastFrames[f][i]));
        }
      }
      assert.ok(maxErr < 1e-6, `${curve.id}/${order.id} fast mismatch: ${maxErr}`);
      if (curve.id === 'ramp') orderOutputs[order.id] = fastFrames;
    }
  }

  // Verify reordering FX stages genuinely changes the audio output
  let orderDiff = 0;
  for (let i = 0; i < 2048; i += 4) {
    orderDiff = Math.max(orderDiff, Math.abs(orderOutputs['wave-spec-filt'][12][i] - orderOutputs['filt-wave-spec'][12][i]));
  }
  assert.ok(orderDiff > 0.1, `different FX orders should produce distinct waveforms, diff=${orderDiff}`);
});

test('strict Hive 2 validator rejects type=morph, accepts type=spectrum, requires Move end=/to=, and requires parenthesized select()', () => {
  const badMorph = validateAndRender('NumFrames = 8\nWave start=0 end=0 "sin(2*pi*phase)"\nWave start=7 end=7 "sin(6*pi*phase)"\nInterpolate start=0 end=7 type=morph\n');
  assert.equal(badMorph.ok, false);
  assert.ok(badMorph.errors.some((e) => e.includes('unknown interpolate type morph')));

  for (const goodType of ['spectrum', 'morph1', 'morph2', 'zerophase', 'crossfade', 'switch']) {
    const okInterp = validateAndRender(`NumFrames = 8\nWave start=0 end=0 "sin(2*pi*phase)"\nWave start=7 end=7 "sin(6*pi*phase)"\nInterpolate start=0 end=7 type=${goodType}\n`);
    assert.equal(okInterp.ok, true, `type=${goodType}: ${okInterp.errors.join('; ')}`);
  }

  const badMove = validateScript('NumFrames = 8\nWave "sin(2*pi*phase)"\nMove source=main target=aux1\n');
  assert.equal(badMove.ok, false);
  assert.ok(badMove.errors.some((e) => e.includes('Move requires end=')));
  assert.ok(badMove.errors.some((e) => e.includes('Move requires to=')));

  const goodMove = validateAndRender('NumFrames = 8\nWave "sin(2*pi*phase)"\nMove start=0 end=7 to=0 source=main target=aux1\n');
  assert.equal(goodMove.ok, true, goodMove.errors.join('; '));

  const badSelect = validateScript('NumFrames = 4\nWave "select(cos(2*pi*phase)>0, 1, -1)"\n');
  assert.equal(badSelect.ok, false);
  assert.ok(badSelect.errors.some((e) => e.includes('parenthesized')));

  const fixedSelect = parenthesizeSelectConditions('NumFrames = 4\nWave "select(cos(2*pi*phase)>0, 1, -1)"\n');
  assert.match(fixedSelect, /select\(\(cos\(2\*pi\*phase\)>0\), 1, -1\)/);
  assert.equal(validateAndRender(fixedSelect).ok, true);
});

test('sculpt appendModifiersToScript emits Move with start=, end=, and to= that passes validation', async () => {
  const { appendModifiersToScript, buildKeyframeTableScript } = await import('./sculpt.js');
  const base = buildKeyframeTableScript(null, { numFrames: 32 });
  assert.match(base, /Interpolate start=0 end=31 type=morph1/);
  assert.doesNotMatch(base, /type=morph\b/);
  const modded = appendModifiersToScript(base, { bend: 0.5, sync: 0.4, shift: -0.4 });
  assert.match(modded, /Move start=0 end=31 to=0 source=main target=aux1/);
  const check = validateAndRender(modded);
  assert.equal(check.ok, true, check.errors.join('; '));
});

test('quality checks warn on last-frame loop click and abrupt interior layer jump', () => {
  const clickScript = [
    'NumFrames = 8',
    'Wave start=0 end=6 "sin(2*pi*phase)"',
    'Wave start=7 end=7 "cos(2*pi*1.5*phase)"',
    'Normalize metric=Peak db=0 base=each',
  ].join('\n') + '\n';
  const clickRes = validateAndRender(clickScript);
  assert.equal(clickRes.ok, true);
  assert.ok(clickRes.warnings.some((w) => w.includes('last frame')), `expected last-frame warning, got: ${clickRes.warnings}`);

  const lurchScript = [
    'NumFrames = 12',
    'Wave start=0 end=4 "sin(2*pi*phase)"',
    'Wave start=5 end=11 "-sin(2*pi*phase) + 0.8*cos(6*pi*phase)"',
    'Normalize metric=Peak db=0 base=each',
  ].join('\n') + '\n';
  const lurchRes = validateAndRender(lurchScript);
  assert.equal(lurchRes.ok, true);
  assert.ok(lurchRes.warnings.some((w) => w.includes('abrupt transition')), `expected abrupt transition warning, got: ${lurchRes.warnings}`);
});
