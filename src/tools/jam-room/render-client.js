// Main-thread side of the render worker. call(op, args) returns a promise.
// With no Worker (Node tests, very old browsers) or if the worker fails to
// start, the same core runs inline, one op per macrotask, so behaviour and
// output match.
import { createRenderCore } from './render-core.js';

export function createInlineRenderer(core = createRenderCore()) {
  let chain = Promise.resolve();
  const later = typeof setTimeout === 'function' ? (fn) => setTimeout(fn, 0) : (fn) => Promise.resolve().then(fn);
  return {
    inline: true,
    call(op, args) {
      const run = () => new Promise((resolve, reject) => {
        later(() => {
          try { resolve(core.run(op, args)); } catch (err) { reject(err); }
        });
      });
      const p = chain.then(run, run);
      chain = p.catch(() => {});
      return p;
    },
    terminate() {},
  };
}

export function createWorkerRenderer(makeWorker, options = {}) {
  let worker = null;
  try { worker = makeWorker(); } catch { worker = null; }
  if (!worker) return createInlineRenderer();
  let fallback = null;
  let nextId = 1;
  const pending = new Map(); // id -> { resolve, reject, op, args }
  const failOver = () => {
    if (!fallback) fallback = createInlineRenderer();
    const waiting = [...pending.values()];
    pending.clear();
    try { worker.terminate(); } catch { /* gone */ }
    for (const p of waiting) fallback.call(p.op, p.args).then(p.resolve, p.reject);
  };
  worker.onmessage = (event) => {
    const msg = event.data || {};
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.value);
    else {
      const err = new Error(msg.error || 'render failed');
      err.code = msg.code || '';
      p.reject(err);
    }
  };
  worker.onerror = (event) => {
    event?.preventDefault?.();
    failOver();
  };
  return {
    inline: false,
    call(op, args = {}, transfer = []) {
      if (fallback) return fallback.call(op, args);
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject, op, args });
        try {
          worker.postMessage({ id, op, args }, transfer);
        } catch (err) {
          pending.delete(id);
          if (options.inlineOnPostError === false) reject(err);
          else {
            if (!fallback) fallback = createInlineRenderer();
            fallback.call(op, args).then(resolve, reject);
          }
        }
      });
    },
    get pendingCount() { return pending.size; },
    terminate() {
      try { worker.terminate(); } catch { /* gone */ }
      for (const p of pending.values()) p.reject(new Error('renderer stopped'));
      pending.clear();
    },
  };
}

// Browser entry: one worker per lane, from this module's URL so the bundler
// emits the worker chunk.
export function createRenderer() {
  if (typeof Worker !== 'function') return createInlineRenderer();
  return createWorkerRenderer(() => new Worker(new URL('./render.worker.js', import.meta.url), { type: 'module' }));
}
