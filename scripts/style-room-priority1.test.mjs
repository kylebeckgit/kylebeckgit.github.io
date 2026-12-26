// Priority 1 frontend tests for /labs/style-room/ companion stem changes.
// Loads the real inline functions from the staged page into a Node vm with stubbed DOM/network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const pagePath = new URL('../public/labs/style-room/index.html', import.meta.url);
const rootCopy = new URL('../labs/style-room/index.html', import.meta.url);
const html = readFileSync(pagePath, 'utf8');

const expose = '\n;globalThis.__api={st,encodeWav16,detectPeriod,firstOnset,encodeStereoWav16,runCompanion,refreshQuota,noteQuota,showQuota,alignedStemName,dlBtn,alignBtn,playBtn,genBtn,isoBtn,promptIn,setRef};';
function companionSource() {
  const a = html.indexOf('// ---------- Style Room v2: Lyria 4 Companion Stem Studio ----------');
  assert.ok(a > 0, 'companion block found');
  const end = html.indexOf('</script>', a);
  let src = html.slice(a, end).trim();
  // The companion IIFE sits inside an outer wrapper; keep only the companion IIFE itself.
  const close = src.indexOf('})();', src.indexOf('Could not save to Source Tray.')) + 5;
  return src.slice(0, close - 5) + expose + src.slice(close - 5, close);
}

function makeBuffer(channels, sr) {
  const length = channels[0].length;
  return {
    numberOfChannels: channels.length, sampleRate: sr, length, duration: length / sr,
    getChannelData: (c) => channels[c],
  };
}

function stereoStem({ seconds = 4, sr = 48000, bpm = 120 } = {}) {
  const n = Math.round(seconds * sr);
  const L = new Float32Array(n), R = new Float32Array(n);
  const beat = 60 / bpm;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    L[i] = 0.3 * Math.sin(2 * Math.PI * 220 * t);
    R[i] = 0.25 * Math.sin(2 * Math.PI * 277.18 * t);
    const ph = (t % beat);
    if (ph < 0.01) { const env = 1 - ph / 0.01; L[i] += 0.5 * env; R[i] += 0.4 * env; }
  }
  return makeBuffer([L, R], sr);
}

function encodeWav(buf) {
  const ch = buf.numberOfChannels, n = buf.length;
  const out = Buffer.alloc(44 + n * ch * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * ch * 2, 4); out.write('WAVE', 8);
  out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(ch, 22);
  out.writeUInt32LE(buf.sampleRate, 24); out.writeUInt32LE(buf.sampleRate * ch * 2, 28); out.writeUInt16LE(ch * 2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(n * ch * 2, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const s = Math.max(-1, Math.min(1, buf.getChannelData(c)[i]));
    out.writeInt16LE(Math.round(s * 32767), 44 + (i * ch + c) * 2);
  }
  // append a C2PA chunk
  const payload = Buffer.concat([Buffer.from('jumb'), Buffer.from('c2pa-test-manifest')]);
  const chunk = Buffer.alloc(8 + payload.length + (payload.length & 1));
  chunk.write('C2PA', 0); chunk.writeUInt32LE(payload.length, 4); payload.copy(chunk, 8);
  const all = Buffer.concat([out, chunk]);
  all.writeUInt32LE(all.length - 8, 4);
  return all;
}

function decodeWavToBuffer(bytes) {
  const b = Buffer.from(bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes);
  const ch = b.readUInt16LE(22), sr = b.readUInt32LE(24);
  let o = 12, dataOff = -1, dataLen = 0;
  while (o + 8 <= b.length) { const id = b.toString('latin1', o, o + 4), size = b.readUInt32LE(o + 4); if (id === 'data') { dataOff = o + 8; dataLen = size; break; } o += 8 + size + (size & 1); }
  const frames = Math.floor(dataLen / (2 * ch));
  const chans = Array.from({ length: ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) chans[c][i] = b.readInt16LE(dataOff + (i * ch + c) * 2) / 32768;
  return makeBuffer(chans, sr);
}

function harness({ member = true, bpm = 120 } = {}) {
  const els = {};
  const el = (id) => (els[id] ||= {
    id, value: '', textContent: '', innerHTML: '', disabled: false, dataset: {}, style: {},
    classList: { _s: new Set(['hidden']), add(x) { this._s.add(x); }, remove(x) { this._s.delete(x); }, contains(x) { return this._s.has(x); }, toggle(x, f) { if (f === undefined) f = !this._s.has(x); f ? this._s.add(x) : this._s.delete(x); return f; } },
    listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    setAttribute() {}, click() {}, remove() {},
  });
  const calls = [];
  const saved = [];
  const stem = stereoStem({ bpm });
  const wav = encodeWav(stem);
  const state = { polls: 0 };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.endsWith('/session')) return { ok: true, json: async () => (member ? { isMember: true, memberToken: 'tok' } : { isMember: false }) };
    if (u.endsWith('/lyria/quota')) return { ok: true, json: async () => ({ remaining: 2, limit: 3, daily: { remaining: 2, limit: 3, used: 1 }, monthly: { remaining: 25, limit: 30, used: 5 } }) };
    if (u.endsWith('/lyria')) return { ok: true, status: 202, json: async () => ({ status: 'in_progress', interactionId: 'inter_front_1', remaining: 1, limit: 3, daily: { remaining: 1, limit: 3, used: 2 }, monthly: { remaining: 24, limit: 30, used: 6 } }) };
    if (u.includes('/lyria/inter_front_1')) { state.polls++; return { ok: true, json: async () => ({ status: 'completed', interactionId: 'inter_front_1', audioBase64: wav.toString('base64'), mimeType: 'audio/wav' }) }; }
    return { ok: false, status: 404, json: async () => null };
  };
  const audioCtx = {
    state: 'running', destination: {}, currentTime: 0,
    decodeAudioData: async (ab) => decodeWavToBuffer(new Uint8Array(ab)),
    createBuffer: (ch, len, sr) => makeBuffer(Array.from({ length: ch }, () => new Float32Array(len)), sr),
    createBufferSource: () => { const s = { buffer: null, connect() {}, start() { harness.lastPlayed = s.buffer; }, stop() {} }; return s; },
    resume() {},
  };
  const sandbox = {
    console, setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 1)), clearTimeout, setInterval, clearInterval,
    fetch: fetchImpl, atob, btoa, TextEncoder, TextDecoder,
    Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; } },
    URL: { createObjectURL: (b) => { saved.push(b); return 'blob:x'; }, revokeObjectURL() {} },
    document: { createElement: () => el('a_' + Math.random()), body: { appendChild() {} }, querySelectorAll: () => [] },
    indexedDB: {},
    window: { location: {} },
    AudioContext: function () { return audioCtx; },
    $: el,
    SR: { A: { c: audioCtx }, state: () => ({ track: { bpm } }) },
    esc: (s) => String(s),
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const expose = '\n;globalThis.__api={st,encodeWav16,detectPeriod,firstOnset,encodeStereoWav16,runCompanion,refreshQuota,dlBtn,alignBtn,playBtn,genBtn,promptIn,setRef};';
  vm.runInContext(companionSource(), sandbox);
  return { api: sandbox.__api, el, calls, saved, wav, stem };
}

test('published root copy matches public copy', () => {
  assert.equal(readFileSync(rootCopy, 'utf8'), html);
});

test('UI labels: AI-generated (Lyria 4), isolate cost note, aligned download wording, quota line', () => {
  assert.match(html, /AI-generated \(Lyria 4\) · Members/);
  assert.match(html, /Each generation, including Isolate stem only, uses 1 AI generation\./);
  assert.match(html, /id="compAlignBtn"[^>]*>Download stem aligned</);
  assert.match(html, /does not play in sync with the stream/);
  assert.match(html, /id="compQuota"/);
  assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}]/u);
});

test('reference encoder keeps mono 24 kHz and crossfades repeat seams of short clips', () => {
  const h = harness();
  const sr = 48000, n = Math.round(sr * 1.0);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = -0.6 + 1.2 * (i / (n - 1)); // ramp: end (+0.6) does not meet start (-0.6)
  const wav = h.api.encodeWav16(s, sr, 24000);
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(v.getUint16(22, true), 1, 'mono');
  assert.equal(v.getUint32(24, true), 24000, '24 kHz');
  const outLen = (wav.length - 44) / 2;
  assert.ok(outLen >= 24000 * 3.2);
  const pcm = [];
  for (let i = 0; i < outLen; i++) pcm.push(v.getInt16(44 + i * 2, true) / 32768);
  const srcLen = 24000;
  // Hard tiling would jump by |end - start|. Measure the step at each seam and compare with typical sample steps.
  let typical = 0;
  for (let i = 1; i < srcLen; i++) typical = Math.max(typical, Math.abs(pcm[i] - pcm[i - 1]));
  const hardJump = Math.abs(pcm[0] - pcm[srcLen - fadeGuard(srcLen)]); // tail just before the crossfade region
  function fadeGuard(){ return Math.floor(24000 * 0.04) + 1; }
  assert.ok(hardJump > 1.0, 'hard tiling would jump by ' + hardJump);
  // Inside the 40 ms crossfade the signal glides from the clip end back to its start: no single step may exceed
  // the jump spread over the fade, and the seam itself must be continuous with the preceding sample.
  const fade = Math.floor(24000 * 0.04);
  let maxStep = 0;
  for (let i = srcLen - 1; i < srcLen + fade + 1; i++) maxStep = Math.max(maxStep, Math.abs(pcm[i] - pcm[i - 1]));
  assert.ok(maxStep < hardJump / (fade / 2), 'max step near seam ' + maxStep + ' vs hard jump ' + hardJump);
  // Compare with the original encoder behavior (hard tile) by simulating it.
  assert.ok(Math.abs(pcm[srcLen] - pcm[srcLen - 1]) < hardJump / 10);
  // Click metric: second-difference energy around the seam stays small relative to the hard-tile spike.
  const d2 = (i) => Math.abs(pcm[i + 1] - 2 * pcm[i] + pcm[i - 1]);
  assert.ok(d2(srcLen) < hardJump / 10, 'curvature at seam ' + d2(srcLen));
});

test('reference encoder leaves clips longer than 3.2 s unpadded', () => {
  const h = harness();
  const sr = 24000, n = sr * 5;
  const s = new Float32Array(n).map((_, i) => 0.3 * Math.sin(i / 10));
  const wav = h.api.encodeWav16(s, sr, 24000);
  assert.equal((wav.length - 44) / 2, n);
});

test('generation asks for WAV, keeps stereo for playback, and downloads the original bytes with C2PA', async () => {
  const h = harness();
  h.api.setRef(new Float32Array(24000).map((_, i) => Math.sin(i / 20) * 0.3), 24000, 'Loop');
  h.api.promptIn.value = 'warm analog pad';
  await h.api.runCompanion({ isolate: false });
  h.readyStatus = h.el('compStatus').textContent;
  const startCall = h.calls.find((c) => c.url.endsWith('/lyria'));
  const payload = JSON.parse(startCall.init.body);
  assert.equal(payload.format, 'wav');
  assert.equal(payload.referenceMimeType, 'audio/wav');
  const ref = Buffer.from(payload.referenceAudioBase64, 'base64');
  assert.equal(ref.readUInt16LE(22), 1, 'reference stays mono');
  assert.equal(ref.readUInt32LE(24), 24000, 'reference stays 24 kHz');

  const st = h.api.st;
  assert.equal(st.outBuffer.numberOfChannels, 2, 'decoded stem stays stereo');
  let diff = 0;
  for (let i = 0; i < 1000; i++) diff += Math.abs(st.outBuffer.getChannelData(0)[i] - st.outBuffer.getChannelData(1)[i]);
  assert.ok(diff > 0, 'L and R differ');

  await h.api.playBtn.listeners.click[0]();
  assert.equal(globalThis.__unused, undefined);
  assert.equal(h.api.st.playSrc.buffer.numberOfChannels, 2, 'playback buffer is stereo');

  h.api.dlBtn.listeners.click[0]();
  assert.equal(h.saved.length, 1);
  const blob = h.saved[0];
  assert.equal(blob.type, 'audio/wav');
  const bytes = Buffer.from(blob.parts[0]);
  assert.ok(bytes.equals(h.wav), 'download is byte-identical to the returned WAV');
  assert.ok(bytes.includes(Buffer.from('C2PA')), 'C2PA chunk preserved');
  assert.match(h.el('compStatus').textContent, /original Lyria 4 WAV/);
  assert.match(h.el('compQuota').textContent, /1 of 3 AI generations left today.*24 of 30 left this month/);
  assert.match(h.readyStatus, /stereo/);
  assert.match(h.readyStatus, /AI-generated \(Lyria 4\)/);
});

test('quota line loads from GET /lyria/quota for members', async () => {
  const h = harness();
  await h.api.refreshQuota();
  assert.match(h.el('compQuota').textContent, /2 of 3 AI generations left today.*25 of 30 left this month/);
});

test('isolate request also asks for WAV', async () => {
  const h = harness();
  h.api.setRef(new Float32Array(24000).fill(0.1), 24000, 'Loop');
  h.api.promptIn.value = 'warm analog pad';
  await h.api.runCompanion({ isolate: false });
  await h.api.runCompanion({ isolate: true });
  const posts = h.calls.filter((c) => c.url.endsWith('/lyria')).map((c) => JSON.parse(c.init.body));
  assert.equal(posts.length, 2);
  assert.equal(posts[1].format, 'wav');
  assert.equal(posts[1].previousInteractionId, 'inter_front_1');
});

test('aligned download trims to whole bars at the detected tempo and writes stereo WAV', () => {
  const h = harness({ bpm: 120 });
  const stem = stereoStem({ seconds: 9.3, bpm: 120 });
  h.api.st.outBuffer = stem; h.api.st.outBpm = 120; h.api.st.outTitle = 'Loop + pad';
  const det = h.api.detectPeriod(stem, 120);
  assert.ok(det, 'period detected');
  const detectedBpm = 240 / det.barSec;
  assert.ok(Math.abs(detectedBpm - 120) < 1.5, 'detected bpm ' + detectedBpm);
  h.api.alignBtn.listeners.click[0]();
  assert.equal(h.saved.length, 1);
  const out = Buffer.from(h.saved[0].parts[0]);
  assert.equal(out.toString('latin1', 0, 4), 'RIFF');
  assert.equal(out.readUInt16LE(22), 2, 'stereo aligned copy');
  const frames = out.readUInt32LE(40) / 4;
  const bars = frames / out.readUInt32LE(24) / det.barSec;
  assert.ok(Math.abs(bars - Math.round(bars)) < 0.01, 'whole bars: ' + bars);
  assert.ok(Math.round(bars) >= 4);
  assert.match(h.el('compStatus').textContent, /offline copy trimmed to \d+ bars/);
  assert.match(h.el('compStatus').textContent, /does not sync live/);
});

test('aligned download without a known tempo explains and saves nothing', () => {
  const h = harness({ bpm: null });
  h.api.st.outBuffer = stereoStem({ seconds: 5 }); h.api.st.outBpm = null;
  h.api.alignBtn.listeners.click[0]();
  assert.equal(h.saved.length, 0);
  assert.match(h.el('compStatus').textContent, /No tempo is known/);
});

test('quota 0 (daily or monthly) disables Generate and Isolate buttons and re-enables on positive refresh', () => {
  const h = harness({ member: true, bpm: 124 });
  const { api, el } = h;
  api.setRef(new Float32Array(24000 * 4).fill(0.2), 24000, 'House loop');
  api.st.interactionId = 'int-1';
  api.noteQuota({ remaining: 2, limit: 3, daily: { remaining: 2, limit: 3 }, monthly: { remaining: 25, limit: 30 } });
  assert.equal(api.genBtn.disabled, false);
  assert.equal(api.isoBtn.disabled, false);

  // Daily reaches 0 -> both disabled with clear UTC reset text
  api.noteQuota({ remaining: 0, limit: 3, daily: { remaining: 0, limit: 3 }, monthly: { remaining: 25, limit: 30 } });
  assert.equal(api.genBtn.disabled, true);
  assert.equal(api.isoBtn.disabled, true);
  assert.match(el('compQuota').textContent, /Daily limit reached/i);

  // Daily > 0 but monthly reaches 0 -> both disabled with monthly UTC reset text
  api.noteQuota({ remaining: 3, limit: 3, daily: { remaining: 3, limit: 3 }, monthly: { remaining: 0, limit: 30 } });
  assert.equal(api.genBtn.disabled, true);
  assert.equal(api.isoBtn.disabled, true);
  assert.match(el('compQuota').textContent, /Monthly limit reached/i);

  // Positive refresh re-enables cleanly
  api.noteQuota({ remaining: 3, limit: 3, daily: { remaining: 3, limit: 3 }, monthly: { remaining: 30, limit: 30 } });
  assert.equal(api.genBtn.disabled, false);
  assert.equal(api.isoBtn.disabled, false);
});

test('alignedStemName includes BPM when known and falls back cleanly when BPM is null', () => {
  const h = harness({ member: true, bpm: 128 });
  const { api } = h;
  api.st.outTitle = 'House + bassline';
  assert.equal(api.alignedStemName(4, 128), 'house-bassline-aligned-128bpm-4bars.wav');
  assert.equal(api.alignedStemName(8, null), 'house-bassline-aligned-8bars.wav');
});

// ---------- Bugbot fixes on PR #95 ----------
function companionAndP3Source() {
  const a = html.indexOf('// ---------- Style Room v2: Lyria 4 Companion Stem Studio ----------');
  const end = html.indexOf('</script>', a);
  let src = html.slice(a, end).trim();
  // Drop the outer wrapper close so the companion IIFE, including P3, is evaluated on its own.
  const outer = src.lastIndexOf('})();');
  const inner = src.lastIndexOf('})();', outer - 1);
  src = src.slice(0, inner);
  return src + '\n;globalThis.__api={st,noteQuota,showQuota,encodeStereoWav16,alignBtn,genBtn,isoBtn,setRef};globalThis.__p3=window.StyleRoomP3;\n})();';
}

function p3Harness({ member = true, playing = false, sessionDelay = 0 } = {}) {
  const els = {};
  const el = (id) => (els[id] ||= {
    id, value: '', textContent: '', innerHTML: '', disabled: false, dataset: {}, style: {},
    classList: { _s: new Set(['hidden']), add(x) { this._s.add(x); }, remove(x) { this._s.delete(x); }, contains(x) { return this._s.has(x); }, toggle() {} },
    listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    setAttribute() {}, click() {}, remove() {},
  });
  let sessionCalls = 0;
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.endsWith('/session')) {
      sessionCalls++;
      if (sessionDelay) await new Promise((r) => setTimeout(r, sessionDelay));
      return { ok: true, json: async () => (member ? { isMember: true, memberToken: 'tok' } : { isMember: false }) };
    }
    return { ok: false, status: 404, json: async () => null };
  };
  const audioCtx = { state: 'running', destination: {}, currentTime: 10, resume() {}, decodeAudioData: async () => null };
  let playingReads = 0;
  const SR = {
    A: { c: audioCtx, out: {} },
    get playing() { playingReads++; return playing; },
    cur: null,
    state: () => ({ track: null }),
  };
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval,
    fetch: fetchImpl, atob, btoa, TextEncoder, TextDecoder,
    Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    document: { createElement: () => el('a_' + Math.random()), body: { appendChild() {} }, querySelectorAll: () => [] },
    indexedDB: {},
    window: { location: {} },
    AudioContext: function () { return audioCtx; },
    $: el,
    SR,
    LBL: {},
    esc: (s) => String(s),
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(companionAndP3Source(), sandbox);
  return { api: sandbox.__api, p3: sandbox.__p3, el, SR, sessionCalls: () => sessionCalls, playingReads: () => playingReads };
}

test('Bugbot 1: Download current loop claims busy before awaiting the member token', async () => {
  const h = p3Harness({ member: true, playing: false, sessionDelay: 30 });
  const btn = h.el('compLoopDlBtn');
  const click = btn.listeners.click[0];
  const first = click();
  const second = click();
  await Promise.all([first, second]);
  assert.equal(h.sessionCalls(), 1, 'second click during the member check must not start another check');
  assert.equal(h.playingReads(), 1, 'only one capture attempt');
  assert.equal(btn.disabled, false, 'busy released after the attempt');
});

test('Bugbot 1: a non-member download releases busy so a later click works', async () => {
  const h = p3Harness({ member: false, playing: false });
  const click = h.el('compLoopDlBtn').listeners.click[0];
  await click();
  await click();
  assert.equal(h.sessionCalls(), 2);
  assert.match(h.el('compStatus').innerHTML, /for members/);
});

test('Bugbot 2: quota display and buttons use the tightest of daily, monthly, IP and top-level remaining', () => {
  const h = harness({ member: true });
  const { api, el } = h;
  api.setRef(new Float32Array(24000).fill(0.2), 24000, 'Loop');
  api.st.interactionId = 'int-1';
  api.noteQuota({ remaining: 0, limit: 3, daily: { remaining: 2, limit: 3 }, monthly: { remaining: 20, limit: 30 } });
  assert.equal(api.st.remaining, 0, 'top-level remaining includes the IP cap');
  assert.equal(api.genBtn.disabled, true);
  assert.match(el('compQuota').textContent, /^0 of 3 /);

  api.noteQuota({ remaining: 2, limit: 3, daily: { remaining: 2, limit: 3 }, monthly: { remaining: 20, limit: 30 }, ip: { remaining: 0 } });
  assert.equal(api.st.remaining, 0, 'explicit ip.remaining is honored');
  assert.equal(api.genBtn.disabled, true);

  api.noteQuota({ remaining: 2, limit: 3, daily: { remaining: 1, limit: 3 }, monthly: { remaining: 20, limit: 30 } });
  assert.equal(api.st.remaining, 1);
  assert.equal(api.genBtn.disabled, false);
});

test('Bugbot 4: bar capture waits until the previous track has finished fading on A.out', () => {
  const h = p3Harness({ playing: true });
  const tr = { id: 'house', bars: Array.from({ length: 16 }, (_, i) => ({ t: i * 2, dur: 2, sec: 'A' })), t0: 0, dur: 32, bpm: 120, loop: false };
  const early = h.p3.plan(tr, 1);
  assert.ok(early && early.start < 6, 'without a fade the next bar is soon: ' + (early && early.start));
  const afterFade = h.p3.plan(tr, Math.max(1, 6 - 0.15));
  assert.ok(afterFade.start >= 6 - 1e-9, 'capture starts at or after the fade end: ' + afterFade.start);
  assert.match(html, /SR\.outgoingFadeEnd/);
  assert.match(html, /get outgoingFadeEnd\(\)/);
});

test('Bugbot 5: aligned download does not borrow a later track tempo for a free-time stem', () => {
  const h = harness({ bpm: 120 });
  h.api.st.outBuffer = stereoStem({ seconds: 9, bpm: 120 });
  h.api.st.outBpm = null;
  h.api.alignBtn.listeners.click[0]();
  assert.equal(h.saved.length, 0);
  assert.match(h.el('compStatus').textContent, /No tempo is known/);
});

test('Bugbot 6: aligned export that rounds up within 0.02 bar is padded to the whole-bar length', () => {
  const h = harness({ bpm: 120 });
  const sr = 48000, bpm = 120, barSec = 240 / bpm; // 2 s bars
  // Just under 4 bars after the onset, but within 0.02 bar of 4 bars.
  const seconds = 4 * barSec - 0.01 * barSec;
  const n = Math.round(seconds * sr);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = 0.2; R[i] = 0.15; }
  const buf = makeBuffer([L, R], sr);
  h.api.st.outBuffer = buf; h.api.st.outBpm = bpm; h.api.st.outTitle = 'Loop + pad';
  h.api.alignBtn.listeners.click[0]();
  assert.equal(h.saved.length, 1);
  const out = Buffer.from(h.saved[0].parts[0]);
  const frames = out.readUInt32LE(40) / 4;
  const name = '';
  const bars = frames / sr / barSec;
  assert.ok(Math.abs(bars - Math.round(bars)) < 0.002, 'file length is whole bars, got ' + bars);
  assert.match(h.el('compStatus').textContent, new RegExp('trimmed to ' + Math.round(bars) + ' bars'));
});


// ---------- Bugbot round 2 ----------
function engineHarness() {
  const a = html.indexOf('const fadingTracks=[];');
  const b = html.indexOf('let gapUntil=0;', a);
  const g = html.indexOf('get outgoingFadeEnd()', a);
  const gEnd = html.indexOf('tap(){', g);
  if (a < 0 || b < 0 || g < 0 || gEnd < 0) throw new Error('fade helpers not found');
  const src = 'let A=null,cur=null;\n' + html.slice(a, b) + '\n' + 'const outgoing={' + html.slice(g, gEnd) + '};\n'
    + 'globalThis.__fade={fadeOut,get fadingTrackCount(){return fadingTracks.length;},setTestAudio(ctx){A={c:ctx};},setTestCur(v){cur=v;},get outgoingFadeEnd(){return outgoing.outgoingFadeEnd;}};';
  const sandbox = { console, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.__fade;
}

function gainNode() {
  return { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, disconnect() {} };
}

function fadingTrack() {
  return { out: { bus: gainNode(), send: { disconnect() {} } }, dg: gainNode() };
}

test('Bugbot r2: faded tracks are released after the fade without reading outgoingFadeEnd', async () => {
  const SR = engineHarness();
  const clock = { currentTime: 0 };
  SR.setTestAudio(clock);
  SR.setTestCur(null);
  const tr = fadingTrack();
  SR.fadeOut(tr, 0.05);
  assert.equal(SR.fadingTrackCount, 1, 'track is retained while it is fading');
  clock.currentTime = 1;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(SR.fadingTrackCount, 0, 'scheduled cleanup releases the last faded track');
});

test('Bugbot r2: a later fadeOut drops tracks whose fade already ended', async () => {
  const SR = engineHarness();
  const clock = { currentTime: 0 };
  SR.setTestAudio(clock);
  const first = fadingTrack();
  SR.fadeOut(first, 0.05);
  clock.currentTime = 1;
  const second = fadingTrack();
  SR.fadeOut(second, 4);
  assert.equal(SR.fadingTrackCount, 1, 'expired entry is pruned when the next fade starts');
  assert.equal(SR.outgoingFadeEnd, second.fadeEnd);
  clock.currentTime = second.fadeEnd + 0.1;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(SR.fadingTrackCount, 0, 'scheduled cleanup releases the later fade too');
});

test('Bugbot r2: monthly remainder is labeled this month when it is the tightest cap', () => {
  const h = harness({ member: true });
  const { api, el } = h;
  api.setRef(new Float32Array(24000).fill(0.2), 24000, 'Loop');
  api.st.interactionId = 'int-1';

  api.noteQuota({ remaining: 1, limit: 3, daily: { remaining: 2, limit: 3 }, monthly: { remaining: 1, limit: 30 } });
  assert.equal(api.st.remaining, 1, 'buttons still use the tightest remaining count');
  assert.equal(api.genBtn.disabled, false);
  assert.match(el('compQuota').textContent, /^1 of 30 AI generations left this month/);
  assert.doesNotMatch(el('compQuota').textContent, /left today/);

  api.noteQuota({ remaining: 0, limit: 3, daily: { remaining: 2, limit: 3 }, monthly: { remaining: 0, limit: 30 } });
  assert.equal(api.genBtn.disabled, true);
  assert.match(el('compQuota').textContent, /^0 of 30 AI generations left this month/);
  assert.match(el('compQuota').textContent, /Monthly limit reached/);

  api.noteQuota({ remaining: 1, limit: 3, daily: { remaining: 1, limit: 3 }, monthly: { remaining: 8, limit: 30 } });
  assert.match(el('compQuota').textContent, /^1 of 3 AI generations left today/);
  assert.match(el('compQuota').textContent, /8 of 30 left this month/);
});
