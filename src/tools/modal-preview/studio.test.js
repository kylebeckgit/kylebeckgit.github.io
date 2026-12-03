import assert from 'node:assert/strict';
import test from 'node:test';
import { STARTERS } from './recipes.js';
import { NO_MATCH, mountStudio } from './studio.js';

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
  assert.equal(nodes['data-gen-anyway'].hidden, true);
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
