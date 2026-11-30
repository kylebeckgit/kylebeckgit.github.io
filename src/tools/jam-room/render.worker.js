// Web Worker that runs the jam room's audio rendering off the main thread.
// Messages: { id, op, args } in; { id, ok, value } or { id, ok: false, error, code } out.
import { createRenderCore, transferList } from './render-core.js';

const core = createRenderCore();
// Test hook (?jamdebug=1&workerslow=N on the page): stretch each op to N
// times its real cost, to stand in for a slower phone CPU. DevTools CPU
// throttling does not reach dedicated workers.
let slow = 1;

function stretch(started) {
  if (slow <= 1) return;
  const until = performance.now() + (performance.now() - started) * (slow - 1);
  while (performance.now() < until) { /* busy, like a slower core */ }
}

self.onmessage = (event) => {
  const { id, op, args } = event.data || {};
  if (op === '__slow') {
    slow = Math.max(1, Math.min(20, Number(args?.factor) || 1));
    self.postMessage({ id, ok: true, value: slow });
    return;
  }
  let value;
  const started = performance.now();
  try {
    value = core.run(op, args);
    stretch(started);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err), code: err?.code || '' });
    return;
  }
  try {
    self.postMessage({ id, ok: true, value }, transferList(value));
  } catch {
    self.postMessage({ id, ok: true, value });
  }
};
