import assert from 'node:assert/strict';
import test from 'node:test';
import { STARTERS, describePrompt as describePromptForTest } from './recipes.js';
import { NO_MATCH, asRandomBody, mountStudio, randomBodies } from './studio.js';

function el(attrs = {}) {
  const node = {
    attrs: { ...attrs },
    dataset: {},
    children: [],
    parent: null,
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    innerHTML: '',
    listeners: {},
  };
  for (const [key, value] of Object.entries(attrs)) {
    if (!key.startsWith('data-')) continue;
    const prop = key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    node.dataset[prop] = value;
  }
  node.addEventListener = (type, fn) => {
    (node.listeners[type] ||= []).push(fn);
  };
  node.closest = (sel) => {
    let current = node;
    while (current) {
      if (matches(current, sel)) return current;
      current = current.parent;
    }
    return null;
  };
  node.querySelector = (sel) => walk(node, sel)[0] || null;
  node.querySelectorAll = (sel) => walk(node, sel);
  node.append = (...kids) => {
    for (const kid of kids) {
      kid.parent = node;
      node.children.push(kid);
    }
  };
  node.scrollIntoView = () => {};
  return node;
}

function matches(node, sel) {
  const attr = /^\[([^\]=]+)(?:="([^"]*)")?\]$/.exec(sel);
  if (!attr) return false;
  if (!Object.prototype.hasOwnProperty.call(node.attrs, attr[1])) return false;
  if (attr[2] != null && String(node.attrs[attr[1]]) !== attr[2]) return false;
  return true;
}

function walk(node, sel) {
  const found = [];
  for (const child of node.children || []) {
    if (matches(child, sel)) found.push(child);
    found.push(...walk(child, sel));
  }
  return found;
}

function click(node, target = node) {
  const event = { target, preventDefault() {} };
  for (const fn of node.listeners.click || []) fn(event);
}

function mount() {
  const root = el();
  const nodes = {};
  const add = (name, attrs = {}) => {
    const node = el({ [name]: '', ...attrs });
    root.append(node);
    nodes[name] = node;
    return node;
  };
  add('data-ask');
  add('data-ask-btn');
  add('data-refine-text');
  add('data-refine-btn');
  add('data-step-back');
  add('data-cards');
  add('data-results');
  add('data-thread');
  add('data-gen-anyway').hidden = true;
  add('data-studio-status');
  add('data-name');
  add('data-open-designer');
  add('data-gen-export');
  add('data-more-variations');
  add('data-gen-forward');
  add('data-gen-back');
  add('data-visualizer');
  add('data-examples');
  add('data-starters');
  add('data-gen-wild');
  const applied = [];
  const api = {
    applyRecipe(variation, options) { applied.push({ variation, options }); },
    setName() {},
    profileFromState() { return null; },
  };
  const controller = mountStudio(root, api);
  return { nodes, applied, controller };
}

function ask(nodes, prompt) {
  nodes['data-ask'].value = prompt;
  click(nodes['data-ask-btn']);
}

function refine(nodes, prompt) {
  nodes['data-refine-text'].value = prompt;
  click(nodes['data-refine-btn']);
}

test('an unmatched description keeps the previous turn and repaints the warning', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'church bell');
  const bell = controller.current();
  refine(nodes, 'darker');
  const darker = controller.current();
  assert.notEqual(darker, bell);
  ask(nodes, 'asdf qwerty');
  assert.equal(nodes['data-studio-status'].textContent, NO_MATCH);
  assert.equal(nodes['data-gen-anyway'].hidden, false);
  assert.equal(nodes['data-results'].hidden, false);
  assert.equal(controller.current(), darker);
  assert.match(nodes['data-cards'].innerHTML, new RegExp(darker.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(nodes['data-gen-export'].disabled, false);
  assert.equal(nodes['data-step-back'].disabled, false);
  click(nodes['data-step-back']);
  assert.equal(controller.current(), bell);
  assert.equal(nodes['data-gen-anyway'].hidden, true);
  click(nodes['data-gen-forward']);
  assert.equal(controller.current(), darker);
});

test('unmatched text leaves forward history on the same stack', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'church bell');
  const bell = controller.current();
  refine(nodes, 'darker');
  const darker = controller.current();
  click(nodes['data-gen-back']);
  assert.equal(controller.current(), bell);
  ask(nodes, 'asdf qwerty');
  assert.equal(nodes['data-studio-status'].textContent, NO_MATCH);
  assert.equal(controller.current(), bell);
  assert.equal(nodes['data-results'].hidden, false);
  assert.equal(nodes['data-gen-forward'].disabled, false);
  click(nodes['data-gen-forward']);
  assert.equal(controller.current(), darker);
  click(nodes['data-gen-back']);
  assert.equal(controller.current(), bell);
});

test('unmatched text after a starter leaves the variations panel closed', () => {
  const { nodes, controller } = mount();
  click(nodes['data-starters'], el({ 'data-starter': '0' }));
  assert.equal(nodes['data-results'].hidden, true);
  assert.equal(controller.current(), STARTERS[0]);
  ask(nodes, 'asdf qwerty');
  assert.equal(nodes['data-results'].hidden, true);
  assert.equal(nodes['data-studio-status'].textContent, NO_MATCH);
  assert.equal(nodes['data-gen-anyway'].hidden, false);
  assert.equal(controller.current(), STARTERS[0]);
});

test('the random-body button disarms when another sound is loaded', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'church bell');
  ask(nodes, 'asdf qwerty');
  assert.equal(nodes['data-gen-anyway'].hidden, false);
  const starter = el({ 'data-starter': '0' });
  click(nodes['data-starters'], starter);
  assert.equal(nodes['data-gen-anyway'].hidden, true);
  assert.equal(controller.current(), STARTERS[0]);
  click(nodes['data-gen-anyway']);
  assert.equal(controller.current(), STARTERS[0]);

  ask(nodes, 'asdf qwerty');
  assert.equal(nodes['data-gen-anyway'].hidden, false);
  const rolled = { name: 'Rolled gong', line: 'A roll', controls: { preset: 'bell' } };
  controller.showTurn('roll', [rolled]);
  assert.equal(controller.current(), rolled);
  assert.equal(nodes['data-gen-anyway'].hidden, true);
  click(nodes['data-gen-anyway']);
  assert.equal(controller.current(), rolled);

  ask(nodes, 'asdf qwerty');
  controller.showFresh('church bell', false);
  assert.equal(nodes['data-gen-anyway'].hidden, true);
  assert.notEqual(controller.current()?.fallback, true);
});

test('the random-body button still applies the unmatched text when nothing else loaded', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'church bell');
  const bell = controller.current();
  ask(nodes, 'asdf qwerty');
  click(nodes['data-gen-anyway']);
  assert.notEqual(controller.current(), bell);
  assert.equal(controller.current().fallback, true);
  // Round 3: the button stays for another random body.
  assert.equal(nodes['data-gen-anyway'].hidden, false);
  assert.equal(nodes['data-step-back'].disabled, true);
});

test('a later successful description replaces the stack and hides the random-body button', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'church bell');
  ask(nodes, 'asdf qwerty');
  assert.equal(nodes['data-gen-anyway'].hidden, false);
  ask(nodes, 'gong');
  assert.equal(nodes['data-gen-anyway'].hidden, true);
  assert.equal(nodes['data-studio-status'].textContent.includes("couldn't match"), false);
  assert.notEqual(controller.current()?.fallback, true);
  assert.equal(nodes['data-step-back'].disabled, true);
});

function starter(nodes, index) {
  const button = el({ 'data-starter': String(index) });
  button.parent = nodes['data-starters'];
  click(nodes['data-starters'], button);
}

function example(nodes, prompt) {
  const chip = el({ 'data-example': prompt });
  chip.parent = nodes['data-examples'];
  click(nodes['data-examples'], chip);
}

test('a random body is named Random body, never Unknown', () => {
  const { nodes, controller, applied } = mount();
  ask(nodes, 'asdf qwerty');
  click(nodes['data-gen-anyway']);
  const body = controller.current();
  assert.equal(body.name, 'Random body');
  assert.equal(body.objectName, 'Random body');
  assert.equal(body.random, true);
  assert.equal(applied.at(-1).variation, body);
  assert.doesNotMatch(nodes['data-cards'].innerHTML, /unknown/i);
  assert.match(nodes['data-cards'].innerHTML, /Bright random body/);
  assert.equal(nodes['data-name'].value, 'Random body');
  assert.match(nodes['data-studio-status'].textContent, /^Random body\. /);
  assert.doesNotMatch(nodes['data-studio-status'].textContent, /~\d/);
  for (const variation of randomBodies('qwzx blorp', 1)) assert.doesNotMatch(variation.name, /unknown/i);
  assert.equal(asRandomBody({ name: 'Dark unknown', reading: '' }).name, 'Dark random body');
});

test('the random-body button stays, and a second click rolls a new body without retyping', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'asdf qwerty');
  nodes['data-ask'].value = '';
  click(nodes['data-gen-anyway']);
  const first = controller.current();
  assert.equal(nodes['data-gen-anyway'].hidden, false);
  click(nodes['data-gen-anyway']);
  const second = controller.current();
  assert.notEqual(second, first);
  assert.equal(second.name, 'Random body');
  assert.notEqual(second.controls.seed, first.controls.seed, 'a different body');
  // The thread shows the words as typed, never the salt.
  assert.match(nodes['data-thread'].innerHTML, /asdf qwerty/);
  assert.doesNotMatch(nodes['data-thread'].innerHTML, /~/);
  click(nodes['data-gen-anyway']);
  assert.notEqual(controller.current().controls.seed, second.controls.seed);
});

test('the round 1 random body is the same body as round 2, renamed', () => {
  const [plain] = describePromptForTest('asdf qwerty');
  const [body] = randomBodies('asdf qwerty', 1);
  assert.deepEqual(body.controls, plain.controls);
  assert.equal(body.name, 'Random body');
});

test('any other sound clears the random-body button after a random body', () => {
  for (const other of ['example', 'starter', 'ask', 'more', 'showTurn', 'card']) {
    const { nodes, controller } = mount();
    ask(nodes, 'asdf qwerty');
    click(nodes['data-gen-anyway']);
    assert.equal(nodes['data-gen-anyway'].hidden, false, other);
    if (other === 'example') example(nodes, 'gong');
    if (other === 'starter') starter(nodes, 0);
    if (other === 'ask') ask(nodes, 'wine glass');
    if (other === 'more') click(nodes['data-more-variations']);
    if (other === 'showTurn') controller.showTurn('Cowbell', [{ name: 'Cowbell', line: '', controls: {} }], false);
    if (other === 'card') click(nodes['data-cards'], { closest: (sel) => (sel === '[data-hear]' ? { dataset: { hear: '1' } } : null) });
    assert.equal(nodes['data-gen-anyway'].hidden, true, other);
    // A stale click does nothing.
    const now = controller.current();
    click(nodes['data-gen-anyway']);
    assert.equal(controller.current(), now, other);
  }
});

test('More variations on a random body keep the Random body name', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'asdf qwerty');
  click(nodes['data-gen-anyway']);
  click(nodes['data-more-variations']);
  assert.doesNotMatch(nodes['data-cards'].innerHTML, /unknown/i);
  assert.equal(controller.current().name, 'Random body');
});

test('an unmatched prompt after a random body keeps the random body on screen', () => {
  const { nodes, controller } = mount();
  ask(nodes, 'asdf qwerty');
  click(nodes['data-gen-anyway']);
  const body = controller.current();
  ask(nodes, 'zzzz plorf');
  assert.equal(controller.current(), body);
  assert.equal(nodes['data-studio-status'].textContent, NO_MATCH);
  assert.match(nodes['data-cards'].innerHTML, /Random body/);
  click(nodes['data-gen-anyway']);
  assert.equal(controller.current().name, 'Random body');
  assert.match(nodes['data-thread'].innerHTML, /zzzz plorf/);
});
