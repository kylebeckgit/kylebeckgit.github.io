// Describe-first flow. The reading is local on purpose: this preview does not call a model.

import { describePrompt, fileSlug, moreVariations, STARTERS } from './recipes.js';

const VARIATION_CAP = 12;

// Said when a description names no object or material we know.
export const NO_MATCH = "I couldn't match that to an object or material. Try a word like bell, glass, wood, or plate.";

// "Use a random body anyway": the unmatched words still seed a body, named
// for what it is. Each later click salts the words so it rolls a new body
// without retyping. The thread and the reading keep the words as typed.
export function randomBodies(prompt, round = 1) {
  const start = Math.max(1, Math.floor(Number(round) || 1));
  for (let salt = start; salt < start + 8; salt++) {
    const key = salt === 1 ? prompt : `${prompt} ~${salt}`;
    const variations = describePrompt(key, null);
    if (variations[0]?.fallback) return variations.map((variation) => asRandomBody(variation, key, prompt));
  }
  return describePrompt(prompt, null).map((variation) => asRandomBody(variation, prompt, prompt));
}

export function asRandomBody(variation, key = '', prompt = key) {
  const named = String(variation?.name || '').replace(/\bunknown\b/i, (word) => (word[0] === 'U' ? 'Random body' : 'random body'));
  const reading = variation?.reading ? `Random body. ${key ? variation.reading.split(key).join(prompt) : variation.reading}` : variation?.reading;
  return {
    ...variation,
    name: /random body/i.test(named) ? named : 'Random body',
    objectName: 'Random body',
    random: true,
    reading,
  };
}

export function mountStudio(root, api) {
  const askText = root.querySelector('[data-ask]');
  const askButton = root.querySelector('[data-ask-btn]');
  const refineText = root.querySelector('[data-refine-text]');
  const refineButton = root.querySelector('[data-refine-btn]');
  const backButton = root.querySelector('[data-step-back]');
  const cards = root.querySelector('[data-cards]');
  const results = root.querySelector('[data-results]');
  const thread = root.querySelector('[data-thread]');
  const anyway = root.querySelector('[data-gen-anyway]');
  let pending = null;
  // The prompt and click count behind the last random body, so the next
  // click on the same words rolls a different one.
  let randomPrompt = null;
  let randomRound = 0;
  const status = root.querySelector('[data-studio-status]');
  const nameInput = root.querySelector('[data-name]');
  if (!askText || !cards) return;

  const turns = [];
  const future = [];
  let selected = 0;
  const openButton = root.querySelector('[data-open-designer]');
  const exportButton = root.querySelector('[data-gen-export]');
  function setSoundActions(enabled) {
    if (openButton) openButton.disabled = !enabled;
    if (exportButton) exportButton.disabled = !enabled;
  }

  function offerAnyway(prompt) {
    pending = prompt;
    if (anyway) anyway.hidden = prompt == null;
  }

  function setStatus(text) {
    if (status) status.textContent = text;
  }

  function render() {
    const turn = turns[turns.length - 1];
    if (!turn) {
      results.hidden = true;
      return;
    }
    results.hidden = false;
    thread.innerHTML = turn.thread.map((line) => `<li>${escapeHtml(line)}</li>`).join('');
    cards.innerHTML = turn.variations.map((variation, index) => `
      <article class="var-card${index === selected ? ' is-selected' : ''}" data-variation="${index}"${index === selected ? ' aria-current="true"' : ''}>
        <h3>${escapeHtml(variation.name)}</h3>
        <p>${escapeHtml(variation.line)}</p>
        <button type="button" class="btn" data-hear="${index}">Hear</button>
      </article>`).join('');
    if (backButton) backButton.disabled = turns.length < 2;
    const moreButton = root.querySelector('[data-more-variations]');
    if (moreButton) moreButton.hidden = !turn || turn.variations.length >= VARIATION_CAP;
    const forwardButton = root.querySelector('[data-gen-forward]');
    if (forwardButton) forwardButton.disabled = future.length === 0;
    const backRoll = root.querySelector('[data-gen-back]');
    if (backRoll) backRoll.disabled = turns.length < 2;
    setSoundActions(Boolean(turn.variations[selected]));
    if (nameInput) nameInput.value = turn.variations[selected]?.name || nameInput.value;
  }

  function choose(index, hear) {
    // A card, Back, Forward, or a roll loads a sound of its own.
    offerAnyway(null);
    const turn = turns[turns.length - 1];
    const variation = turn?.variations[index];
    if (!variation) return;
    selected = index;
    turn.selected = index;
    api.applyRecipe(variation, { hear });
    render();
    if (hear) root.querySelector('[data-visualizer]')?.scrollIntoView({ block: 'nearest' });
    api.onChange?.();
  }

  function pushTurn(prompt, current, { force = false, variations: given = null, step = null, decorate = null, hear = true } = {}) {
    offerAnyway(null);
    let variations = given || describePrompt(prompt, current);
    // Nothing matched: say so, and keep the sound on screen, instead of
    // quietly reading it as an unlisted body that Export would then save.
    if (!current && !force && variations[0]?.fallback) {
      setStatus(NO_MATCH);
      offerAnyway(prompt);
      return false;
    }
    const record = decorate ? { ...decorate } : {};
    if (current?.partials?.length && api.decorateVariations) variations = api.decorateVariations(variations, current, record);
    if (variations[0].reading) setStatus(variations[0].reading);
    else if (!variations[0].recognized && !current) setStatus('No material was named, so this was read as a metal plate.');
    else setStatus('');
    const previous = turns[turns.length - 1];
    if (previous) previous.selected = selected;
    future.length = 0;
    turns.push({
      thread: previous ? [...previous.thread, prompt] : [prompt],
      variations,
      selected: 0,
      random: Boolean(variations[0]?.random),
      // How this turn was made, so a link can rebuild it (see controller.steps).
      steps: [step?.[0] === 'f' ? ['f', prompt, record.seed ?? 0, record.wild ?? 0] : (step || ['d', prompt])],
    });
    selected = 0;
    choose(0, hear);
    return true;
  }

  // A fresh description replaces the stack only once a sound is actually
  // applied. An unmatched prompt leaves the previous turn, its cards, and
  // any forward history in place, and repaints the warning.
  function askFresh(prompt, { force = false, variations = null, step = null, hear = true } = {}) {
    const keptTurns = turns.slice();
    const keptSelected = selected;
    const keptResultsHidden = Boolean(results?.hidden);
    turns.length = 0;
    if (pushTurn(prompt, null, { force, variations, step, hear })) return true;
    turns.splice(0, turns.length, ...keptTurns);
    selected = keptSelected;
    render();
    // A starter leaves the variations panel closed. render() would open it.
    if (results) results.hidden = keptResultsHidden;
    return false;
  }

  anyway?.addEventListener('click', () => {
    if (pending == null) return;
    const prompt = pending;
    const round = prompt === randomPrompt ? randomRound + 1 : 1;
    if (!askFresh(prompt, { force: true, variations: randomBodies(prompt, round), step: ['a', prompt, round] })) return;
    randomPrompt = prompt;
    randomRound = round;
    // Keep the button for another body. Any other sound clears it (choose).
    offerAnyway(prompt);
  });
  askButton?.addEventListener('click', () => {
    const prompt = askText.value.trim();
    if (!prompt) {
      setStatus('Try describing an object.');
      return;
    }
    askFresh(prompt);
  });
  root.querySelector('[data-examples]')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-example]');
    if (!chip) return;
    const prompt = chip.dataset.example.trim();
    if (!prompt) return;
    askText.value = prompt;
    askFresh(prompt, { step: ['d', prompt] });
  });
  // Adds cards to the top turn. replaySeed is set only when a link rebuilds it.
  function addMore(replay = null) {
    const turn = turns[turns.length - 1];
    if (!turn || turn.variations.length >= VARIATION_CAP) return false;
    const base = turn.variations[turn.selected] || turn.variations[0];
    const wild = Number(root.querySelector('[data-gen-wild]')?.value || 0);
    const wildStep = replay ? replay[0] === 'mw' : wild >= 0.7;
    if (wildStep && api.moreWild) {
      const record = replay ? { seed: replay[1] } : {};
      const cards = api.moreWild(record);
      if (cards?.length) {
        offerAnyway(null);
        turn.variations.push(...cards);
        turn.steps?.push(['mw', record.seed]);
        render();
        api.onChange?.();
        return true;
      }
      if (replay) return false;
    }
    const prompt = turn.thread[turn.thread.length - 1] || '';
    const more = moreVariations(prompt, turn.variations, base);
    const extra = turn.random ? more.map((variation) => asRandomBody(variation)) : more;
    if (!extra.length) {
      const moreButton = root.querySelector('[data-more-variations]');
      if (moreButton) moreButton.hidden = true;
      return false;
    }
    offerAnyway(null);
    turn.variations.push(...extra);
    turn.steps?.push(['m']);
    render();
    api.onChange?.();
    return true;
  }
  root.querySelector('[data-more-variations]')?.addEventListener('click', () => { addMore(); });
  askText.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      askButton?.click();
    }
  });

  refineText?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      refineButton?.click();
    }
  });

  refineButton?.addEventListener('click', () => {
    const prompt = refineText.value.trim();
    const turn = turns[turns.length - 1];
    if (!turn) {
      setStatus('Describe a sound before refining it.');
      return;
    }
    if (!prompt) {
      setStatus('Say what should change.');
      return;
    }
    if (pushTurn(prompt, turn.variations[selected], { step: ['f'] })) refineText.value = '';
  });

  function stepBack() {
    if (turns.length < 2) return false;
    future.push(turns.pop());
    setStatus('');
    choose(rememberedIndex(turns[turns.length - 1]), false);
    return true;
  }

  function stepForward() {
    const next = future.pop();
    if (!next) return false;
    turns.push(next);
    setStatus('');
    choose(rememberedIndex(next), false);
    return true;
  }

  backButton?.addEventListener('click', () => { stepBack(); });
  root.querySelector('[data-gen-back]')?.addEventListener('click', () => { stepBack(); });
  root.querySelector('[data-gen-forward]')?.addEventListener('click', () => { stepForward(); });
  openButton?.addEventListener('click', () => {
    const variation = turns[turns.length - 1]?.variations[selected];
    if (!variation || !api.openInDesigner) return;
    api.openInDesigner(variation);
  });

  cards.addEventListener('click', (event) => {
    const hear = event.target.closest('[data-hear]');
    if (!hear) return;
    choose(Number(hear.dataset.hear), true);
  });

  function applyStarter(index, hear = true) {
    const recipe = STARTERS[index];
    if (!recipe) return false;
    offerAnyway(null);
    turns.length = 0;
    future.length = 0;
    selected = 0;
    turns.push({ thread: [recipe.name], variations: [recipe], selected: 0, steps: [['s', index]] });
    results.hidden = true;
    api.applyRecipe(recipe, { hear });
    if (nameInput) nameInput.value = recipe.name;
    setSoundActions(true);
    setStatus(recipe.line);
    api.onChange?.();
    return true;
  }
  root.querySelector('[data-starters]')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-starter]');
    if (!button) return;
    applyStarter(Number(button.dataset.starter));
  });

  nameInput?.addEventListener('input', () => {
    api.setName(nameInput.value);
  });

  root.querySelector('[data-share]')?.addEventListener('click', async () => {
    const profile = api.profileFromState();
    const encoded = encodeProfile(profile);
    const url = `${location.origin}${location.pathname}${location.search}#p=${encoded}`;
    history.replaceState(null, '', `#p=${encoded}`);
    if (url.length > 12000) {
      setStatus('This profile is too long for a link. Export the CSV instead.');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Link copied. It stores the recipe, and any partial edits.');
    } catch {
      setStatus('The link is in the address bar.');
    }
  });

  const controller = {
    showFresh(prompt, hear = true) {
      const variations = describePrompt(prompt);
      const previous = turns[turns.length - 1];
      if (previous) previous.selected = selected;
      future.length = 0;
      turns.push({ thread: [prompt], variations, selected: 0, steps: [['d', prompt]] });
      selected = 0;
      if (variations[0].reading) setStatus(variations[0].reading);
      choose(0, hear);
      return variations;
    },
    current() {
      return turns[turns.length - 1]?.variations[selected] || null;
    },
    showTurn(prompt, variations, hear = true, step = null) {
      const previous = turns[turns.length - 1];
      if (previous) previous.selected = selected;
      future.length = 0;
      turns.push({ thread: [prompt], variations, selected: 0, steps: step ? [step] : null });
      selected = 0;
      if (variations[0]?.reading) setStatus(variations[0].reading);
      choose(0, hear);
      return variations;
    },
    // The steps that rebuild the turns on screen (not Forward), or null when
    // one of them cannot be rebuilt.
    steps() {
      const out = [];
      for (const turn of turns) {
        if (!turn.steps) return null;
        out.push(...turn.steps);
        if (turn.selected) out.push(['c', turn.selected]);
      }
      return out;
    },
    // Rebuilds turns from steps, quietly. Returns false at the first step that
    // does not apply; the caller then falls back to the default sound.
    replay(steps, { applyObject, roll } = {}) {
      for (const step of steps) {
        const kind = step[0];
        let ok = false;
        if (kind === 'd') {
          askText.value = step[1];
          ok = askFresh(step[1], { step: ['d', step[1]], hear: false });
        } else if (kind === 'a') {
          ok = askFresh(step[1], { force: true, variations: randomBodies(step[1], step[2]), step: ['a', step[1], step[2]], hear: false });
        } else if (kind === 's') {
          ok = applyStarter(step[1], false);
        } else if (kind === 'f') {
          const turn = turns[turns.length - 1];
          ok = Boolean(turn) && pushTurn(step[1], turn.variations[selected], { step: ['f'], decorate: { seed: step[2], wild: step[3] }, hear: false });
        } else if (kind === 'm' || kind === 'mw') {
          ok = addMore(step);
        } else if (kind === 'c') {
          const turn = turns[turns.length - 1];
          ok = Boolean(turn?.variations[step[1]]);
          if (ok) choose(step[1], false);
        } else if (kind === 'o') {
          ok = Boolean(applyObject?.(step[1]));
        } else if (kind === 'r') {
          ok = Boolean(roll?.(step));
        }
        if (!ok) return false;
      }
      return true;
    },
    reset() {
      turns.length = 0;
      future.length = 0;
      selected = 0;
    },
  };
  const starterRoot = root.querySelector('[data-starters]');
  if (starterRoot) {
    starterRoot.innerHTML = STARTERS.map((recipe, index) =>
      `<button type="button" class="btn" data-starter="${index}">${escapeHtml(recipe.name)}</button>`).join('');
  }
  return controller;
}

export function rememberedIndex(turn) {
  const count = turn?.variations?.length || 0;
  if (!count) return 0;
  const index = Number.isInteger(turn.selected) ? turn.selected : 0;
  return Math.max(0, Math.min(index, count - 1));
}

export function encodeProfile(profile) {
  const json = JSON.stringify(profile);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

export function decodeProfile(hash) {
  const match = /^#p=([\w-]+)/.exec(hash || '');
  if (!match) return null;
  try {
    const padded = match[1].replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((match[1].length + 3) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const profile = JSON.parse(new TextDecoder().decode(bytes));
    if (!profile || typeof profile !== 'object') return null;
    return profile;
  } catch {
    return null;
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

export { fileSlug };
