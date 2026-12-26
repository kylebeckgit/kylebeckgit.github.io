// Frame / curve order helpers for Wavetable Bridge.
// Pure functions: an "order" is a permutation of source indices [0..n-1].

export function identityOrder(n) {
  const len = Math.max(0, Math.floor(Number(n) || 0));
  return Array.from({ length: len }, (_, i) => i);
}

export function isIdentityOrder(order) {
  if (!Array.isArray(order)) return true;
  return order.every((v, i) => v === i);
}

export function sameOrder(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

export function reverseOrder(order) {
  return [...(order || [])].reverse();
}

/** Rotate an order left by one step. Mirror uses reverseOrder. */
export function rotateOrder(order, steps = 1) {
  const base = [...(order || [])];
  const n = base.length;
  if (n < 2) return base;
  const k = ((Math.round(steps) % n) + n) % n;
  if (!k) return base;
  return [...base.slice(k), ...base.slice(0, k)];
}

export function applyOrder(items, order) {
  if (!Array.isArray(items)) return [];
  if (!Array.isArray(order) || order.length !== items.length) return items.slice();
  return order.map((i) => items[i]);
}

/** Unbiased integer in [0, n) from a [0, 1) RNG, using rejection to avoid modulo bias. */
function randomIndex(n, rng, randomInt) {
  if (randomInt) return randomInt(n);
  // Use 32-bit draws when rng is Math.random-like.
  const limit = Math.floor(0x100000000 / n) * n;
  for (let guard = 0; guard < 1000; guard += 1) {
    const r = Math.floor(rng() * 0x100000000);
    if (r < limit) return r % n;
  }
  return Math.min(n - 1, Math.floor(rng() * n));
}

/**
 * Fisher-Yates shuffle of an order.
 * When n >= 2, never returns the same order it was given (retries, then rotates by one),
 * so clicking Shuffle always changes the order.
 * Optional `signature(sourceIndex)` lets the caller avoid results that look identical
 * (e.g. duplicate frames); if every distinct permutation looks the same, any changed
 * permutation is returned.
 */
export function shuffleOrder(order, { rng = Math.random, randomInt = null, signature = null, maxTries = 64 } = {}) {
  const base = [...(order || [])];
  const n = base.length;
  if (n < 2) return base;
  const sig = (ord) => (signature ? ord.map((i) => signature(i)).join('|') : ord.join(','));
  const baseSig = sig(base);
  let fallback = null;
  for (let t = 0; t < maxTries; t += 1) {
    const next = base.slice();
    for (let i = n - 1; i > 0; i -= 1) {
      const j = randomIndex(i + 1, rng, randomInt);
      const tmp = next[i];
      next[i] = next[j];
      next[j] = tmp;
    }
    if (sameOrder(next, base)) continue;
    if (!fallback) fallback = next;
    if (sig(next) !== baseSig) return next;
  }
  if (fallback) return fallback;
  // Degenerate RNG: rotate left by one, which always differs for n >= 2.
  return [...base.slice(1), base[0]];
}

/**
 * Order history: tracks the current permutation plus an undo stack.
 * Every reorder (shuffle, reverse, reset) pushes the previous order, so Undo steps back one reorder.
 */
function cloneStackEntry(entry) {
  if (Array.isArray(entry)) return { order: entry.slice(), action: null };
  return { order: (entry?.order || []).slice(), action: entry?.action ?? null };
}

export function createOrderHistory(n = 0) {
  let current = identityOrder(n);
  let currentAction = null;
  let stack = [];
  return {
    get size() { return current.length; },
    get order() { return current.slice(); },
    get lastAction() { return currentAction; },
    get undoDepth() { return stack.length; },
    get canUndo() { return stack.length > 0; },
    get isOriginal() { return isIdentityOrder(current); },
    reset(newSize = 0) {
      current = identityOrder(newSize);
      currentAction = null;
      stack = [];
    },
    apply(next, action = null) {
      if (!Array.isArray(next) || next.length !== current.length) return false;
      if (sameOrder(next, current)) return false;
      stack.push({ order: current, action: currentAction });
      current = next.slice();
      currentAction = action;
      return true;
    },
    shuffle(opts = {}) {
      if (current.length < 2) return false;
      return this.apply(shuffleOrder(current, opts), 'shuffle');
    },
    reverse() {
      if (current.length < 2) return false;
      return this.apply(reverseOrder(current), 'reverse');
    },
    rotate(steps = 1) {
      if (current.length < 2) return false;
      return this.apply(rotateOrder(current, steps), 'rotate');
    },
    resetOrder() {
      if (isIdentityOrder(current)) return false;
      return this.apply(identityOrder(current.length), 'reset');
    },
    undo() {
      if (!stack.length) return false;
      const prev = cloneStackEntry(stack.pop());
      current = prev.order;
      currentAction = prev.action;
      return true;
    },
    /** Full state (current order + undo stack + last action) so a batch item can keep its own history. */
    snapshot() {
      return {
        order: current.slice(),
        action: currentAction,
        stack: stack.map((entry) => cloneStackEntry(entry)),
      };
    },
    restore(snap) {
      if (!snap || !Array.isArray(snap.order)) return false;
      current = snap.order.slice();
      currentAction = snap.action ?? null;
      stack = (snap.stack || []).map((entry) => cloneStackEntry(entry));
      return true;
    },
  };
}

function isReverseOfIdentity(order) {
  const n = order.length;
  return n >= 2 && order.every((v, i) => v === n - 1 - i);
}

/**
 * Concise order readout. Small sets (<= 8) list the exact source indices.
 * Larger sets get a short summary and never dump every index.
 */
export function describeOrder(order, { kind = null, lastAction = null, smallLimit = 8 } = {}) {
  const ord = Array.isArray(order) ? order : [];
  const n = ord.length;
  const unit = kind === 'curves' ? (n === 1 ? 'curve' : 'curves') : (n === 1 ? 'frame' : 'frames');
  if (n < 2) return kind === 'curves' ? 'Needs at least 2 curves' : 'Needs at least 2 frames';
  const identity = ord.every((v, i) => v === i);
  if (identity) return n <= smallLimit ? 'Original order' : `Original order (${n} ${unit})`;
  const reversed = isReverseOfIdentity(ord);
  if (n <= smallLimit) {
    const list = ord.map((i) => i + 1).join(', ');
    return reversed ? `Reversed: ${list}` : `Reordered: ${list}`;
  }
  if (reversed) return `Reversed (${n} ${unit})`;
  const head = ord.slice(0, 3).map((i) => i + 1).join(', ');
  const label = lastAction === 'shuffle' ? 'Shuffled' : 'Reordered';
  return `${label} (${n} ${unit}, starts ${head}...)`;
}
