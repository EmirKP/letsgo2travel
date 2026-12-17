import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const lineage = element => {
  const result = [];
  for (let current = element; current; current = current.parentElement) result.push(current);
  return result;
};

// Layout is deliberately nonzero even below a closed details element, matching
// the browser-reproduced case. Native sequential focus and programmatic focus
// are separate: a hidden details descendant cannot actually accept focus.
class Element extends EventTarget {
  constructor(tag, attributes = {}, children = []) {
    super(); this.tagName = tag.toUpperCase(); this.attributes = new Map(Object.entries(attributes));
    this.children = []; this.dataset = {}; this.parentElement = null; this.isConnected = true;
    this.rects = 1; this.visibility = 'visible'; children.forEach(child => this.append(child));
  }
  append(child) { child.parentElement = this; child.document = this.document; this.children.push(child); return child; }
  hasAttribute(name) { return this.attributes.has(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  get inert() { return this.hasAttribute('inert'); }
  set inert(value) { if (value) this.setAttribute('inert', ''); else this.removeAttribute('inert'); }
  get tabIndex() {
    if (this.hasAttribute('tabindex')) return Number(this.getAttribute('tabindex'));
    return ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY'].includes(this.tagName)
      || this.tagName === 'A' && this.hasAttribute('href') ? 0 : -1;
  }
  contains(target) { for (let node = target; node; node = node.parentElement) if (node === this) return true; return false; }
  getClientRects() { return Array.from({ length: this.rects }, () => ({})); }
  matches(selector) {
    return selector.split(',').some(part => {
      const value = part.trim();
      if (value === ':disabled') {
        if (!['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName)) return false;
        if (this.hasAttribute('disabled')) return true;
        for (let node = this.parentElement; node; node = node.parentElement) if (node.tagName === 'FIELDSET' && node.hasAttribute('disabled')) {
          const legend = node.children.find(child => child.tagName === 'LEGEND');
          if (!legend?.contains(this)) return true;
        }
        return false;
      }
      if (value.startsWith('.sheet-header ')) return this.matches(value.slice(14)) && Boolean(this.closest('.sheet-header'));
      if (value.startsWith('.')) return (this.getAttribute('class') || '').split(' ').includes(value.slice(1));
      const tag = value.match(/^[a-z][a-z0-9]*/i)?.[0];
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      const notDisabled = value.includes(':not([disabled])');
      if (notDisabled && this.hasAttribute('disabled')) return false;
      const attrs = value.replace(':not([disabled])', '').matchAll(/\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]/g);
      for (const [, name, expected] of attrs) if (!this.hasAttribute(name) || expected !== undefined && this.getAttribute(name) !== expected) return false;
      return Boolean(tag || value.startsWith('['));
    });
  }
  closest(selector) { return lineage(this).find(node => node.matches(selector)) || null; }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) {
    if (selector === ':scope > .sheet-body') return this.children.find(child => child.matches('.sheet-body')) || null;
    if (selector === ':scope > .sheet-header h2') return this.children.find(child => child.matches('.sheet-header'))?.querySelector('h2') || null;
    return this.querySelectorAll(selector)[0] || null;
  }
  focus() {
    for (const node of lineage(this)) {
      if (node.hasAttribute('hidden') || node.inert || !node.rects || ['hidden', 'collapse'].includes(node.visibility)) return;
      if (node.tagName === 'DETAILS' && !node.hasAttribute('open')) {
        const summary = node.children.find(child => child.tagName === 'SUMMARY');
        if (!summary?.contains(this)) return;
      }
    }
    if (!this.matches(':disabled')) this.document.activeElement = this;
  }
}
const node = (tag, attributes = {}, children = []) => new Element(tag, attributes, children);
function load(file, imports, globals) {
  const output = { exports: {} };
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, globals)((name) => { assert.ok(Object.hasOwn(imports, name), `Unmocked import ${name}`); return imports[name]; }, output, output.exports);
  return output.exports;
}
function harness() {
  const listeners = new Set(), frames = new Map(); let frame = 0, rendering, nextTitle = 0;
  const body = node('body'), root = body.append(node('div', { id: 'root' }));
  const classes = new Set(); body.classList = { add: value => classes.add(value), remove: value => classes.delete(value) };
  const document = { body, activeElement: null, getElementById: id => [body, ...body.querySelectorAll('[id]')].find(item => item.getAttribute('id') === id) || null };
  const assign = element => { element.document = document; element.children.forEach(assign); }; assign(body);
  const globals = { document, HTMLElement: Element, Event, window: {
    addEventListener: (_name, handler) => listeners.add(handler), removeEventListener: (_name, handler) => listeners.delete(handler),
    requestAnimationFrame: callback => { frames.set(++frame, callback); return frame; }, cancelAnimationFrame: id => frames.delete(id),
    getComputedStyle: element => ({ visibility: element.visibility }),
  } };
  const stack = load('mobile/src/lib/sheetStack.ts', {}, globals);
  const jsx = (type, props) => ({ type, props });
  const { Sheet } = load('mobile/src/components/Sheet.tsx', {
    react: { useCallback: callback => callback,
      useLayoutEffect: (callback, deps) => {
        rendering.deps.push(deps);
        rendering.effects.push(callback);
      },
      useRef: value => rendering.refs[rendering.cursor++] ??= { current: value },
      useState: value => [value, () => {}], useId: () => rendering.titleId },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-dom': { createPortal: value => value },
    '../lib/sheetStack': stack, './Icon': { Icon: 'Icon' }, '../lib/i18n': { useI18n: () => ({ copy: (_tr, en) => en }) },
  }, globals);
  function mount(contents = [], { dismissible = true, step } = {}) {
    const state = rendering = { effects: [], deps: [], cursor: 0, refs: [], titleId: `test-sheet-${++nextTitle}` };
    let closed = 0;
    const props = { open: true, title: 'Place details', children: null, dismissible, onClose: () => closed++ };
    const tree = Sheet({ ...props, step });
    const section = tree.props.children;
    const close = node('button', dismissible ? {} : { disabled: '' });
    const title = node('h2', { id: section.props['aria-labelledby'] });
    const sheet = body.append(node('section', { class: 'sheet' }, [node('header', { class: 'sheet-header' }, [title, close]), ...contents])); assign(sheet);
    rendering.refs[0].current = sheet;
    let cleanup = state.effects.map(effect => effect());
    return { tree, sheet, close, title, get closed() { return closed; },
      updateStep(next) {
        const old = state.deps;
        rendering = state;
        state.effects = []; state.deps = []; state.cursor = 0;
        Sheet({ ...props, step: next });
        state.effects.forEach((effect, i) => {
          if (state.deps[i]?.every((item, j) => Object.is(item, old[i]?.[j]))) return;
          cleanup[i]?.();
          cleanup[i] = effect();
        });
      },
      reconnect() { cleanup.forEach(callback => callback?.()); cleanup = state.effects.map(effect => effect()); },
      dispose() { cleanup.forEach(callback => callback?.()); sheet.parentElement.children = sheet.parentElement.children.filter(item => item !== sheet); sheet.isConnected = false; } };
  }
  const flush = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback()); };
  return { document, root, body, classes, mount, flush,
    key(key = 'Tab', shiftKey = false) { let prevented = false; const event = { key, shiftKey, preventDefault() { prevented = true; } }; [...listeners].forEach(handler => handler(event)); return prevented; },
    focus(element) { element.focus(); assert.equal(document.activeElement, element); } };
}
test('Only a new visible step moves focus and scroll, without replacing the original opener', () => {
  const h = harness(), opener = h.root.append(node('button')), field = node('input');
  h.focus(opener);
  const body = node('div', { class: 'sheet-body' }, [field]);
  const sheet = h.mount([body], { step: 'login' });
  h.flush();
  try {
    assert.equal(body.dataset.step, undefined, 'First paint only has the dialog transition');
    h.focus(field); body.scrollTop = 410;
    sheet.updateStep('login');
    assert.equal(body.scrollTop, 410);
    assert.equal(h.document.activeElement, field);
    sheet.updateStep('register');
    assert.equal(body.scrollTop, 0);
    assert.equal(body.dataset.step, 'register');
    assert.equal(h.document.activeElement, sheet.title);
    body.scrollTop = 210;
    const legal = h.mount(); h.flush();
    try {
      sheet.updateStep('reset');
      assert.equal(body.scrollTop, 210);
      assert.equal(h.document.activeElement, legal.close);
    } finally { legal.dispose(); h.flush(); }
    sheet.updateStep('login');
    assert.equal(body.scrollTop, 0);
    assert.equal(body.dataset.step, 'login');
    assert.equal(h.document.activeElement, sheet.title);
    assert.equal(h.root.inert, true);
  } finally { sheet.dispose(); h.flush(); }
  assert.equal(h.root.inert, false);
  assert.equal(h.document.activeElement, opener);
});

function credits(open = false) {
  const summary = node('summary'), source = node('button'), license = node('button');
  return { summary, source, license, details: node('details', open ? { open: '' } : {}, [summary, node('div', {}, [source, license])]) };
}

for (const open of [false, true]) test(`${open ? 'Open' : 'Closed'} photo credits wrap both directions using actual Sheet key handlers`, () => {
  const h = harness(), c = credits(open), official = node('button'), map = node('button');
  const sheet = h.mount([map, official, c.details]);
  try {
    const last = open ? c.license : c.summary;
    assert.equal(c.license.getClientRects().length, 1, 'Closed descendants deliberately retain rectangles, as in the observed browser');
    h.focus(last); assert.equal(h.key(), true); assert.equal(h.document.activeElement, sheet.close);
    h.focus(sheet.close); assert.equal(h.key('Tab', true), true); assert.equal(h.document.activeElement, last);
    h.focus(official); assert.equal(h.key(), false, 'Natural Tab still reaches the intervening summary');
  } finally { sheet.dispose(); }
});

test('Opening and collapsing credits recalculates the native Tab boundary without remounting the sheet', () => {
  const h = harness(), c = credits(), sheet = h.mount([c.details]);
  try {
    h.focus(c.summary); h.key(); assert.equal(h.document.activeElement, sheet.close);
    c.details.setAttribute('open', ''); h.focus(sheet.close); h.key('Tab', true);
    assert.equal(h.document.activeElement, c.license);
    c.details.removeAttribute('open'); h.focus(c.summary); h.key();
    assert.equal(h.document.activeElement, sheet.close);
  } finally { sheet.dispose(); }
});

const exclusions = {
  'negative tabindex': () => node('button', { tabindex: '-1' }),
  'disabled button': () => node('button', { disabled: '', tabindex: '0' }),
  'disabled fieldset': () => node('fieldset', { disabled: '' }, [node('button')]),
  'hidden control': () => node('button', { hidden: '' }),
  'hidden ancestor': () => node('div', { hidden: '' }, [node('button')]),
  'inert control': () => node('button', { inert: '' }),
  'inert ancestor': () => node('div', { inert: '' }, [node('button')]),
  'hidden input': () => node('input', { type: 'hidden', tabindex: '0' }),
  'CSS visibility hidden': () => Object.assign(node('button'), { visibility: 'hidden' }),
  'CSS visibility collapse': () => Object.assign(node('button'), { visibility: 'collapse' }),
  'no client rects': () => Object.assign(node('button'), { rects: 0 }),
  'non-first native summary': () => node('details', { open: '' }, [node('summary', { tabindex: '-1' }), node('summary')]),
};
for (const [name, create] of Object.entries(exclusions)) test(`Tab boundaries exclude ${name}`, () => {
  const h = harness(), last = node('button'), sheet = h.mount([last, create()]);
  try {
    h.focus(last); assert.equal(h.key(), true); assert.equal(h.document.activeElement, sheet.close);
    h.focus(sheet.close); assert.equal(h.key('Tab', true), true); assert.equal(h.document.activeElement, last);
  } finally { sheet.dispose(); }
});

test('An inner open disclosure cannot expose controls inside a closed outer details ancestor', () => {
  const h = harness(), outerSummary = node('summary'), inner = credits(true);
  const sheet = h.mount([node('details', {}, [outerSummary, inner.details])]);
  try { h.focus(outerSummary); assert.equal(h.key(), true); assert.equal(h.document.activeElement, sheet.close);
    h.focus(sheet.close); h.key('Tab', true); assert.equal(h.document.activeElement, outerSummary); }
  finally { sheet.dispose(); }
});

test('An open outer disclosure retains the first summary of its closed inner disclosure', () => {
  const h = harness(), inner = credits(false), sheet = h.mount([node('details', { open: '' }, [node('summary'), inner.details])]);
  try { h.focus(inner.summary); assert.equal(h.key(), true); assert.equal(h.document.activeElement, sheet.close);
    h.focus(sheet.close); h.key('Tab', true); assert.equal(h.document.activeElement, inner.summary); }
  finally { sheet.dispose(); }
});

test('Positive tabindex candidates follow native sequential priority before normal DOM-order controls', () => {
  const h = harness(), first = node('button', { tabindex: '1' }), second = node('button', { tabindex: '2' }), last = node('button');
  const sheet = h.mount([second, first, last]);
  try { h.focus(last); h.key(); assert.equal(h.document.activeElement, first);
    h.focus(first); h.key('Tab', true); assert.equal(h.document.activeElement, last); }
  finally { sheet.dispose(); }
});

test('A disabled fieldset still permits its first legend control and custom explicit tab stops', () => {
  const h = harness(), legendButton = node('button'), custom = node('div', { tabindex: '0' });
  const sheet = h.mount([node('fieldset', { disabled: '' }, [node('legend', {}, [legendButton]), node('button')]), custom]);
  try { h.focus(custom); h.key(); assert.equal(h.document.activeElement, sheet.close);
    h.focus(sheet.close); h.key('Tab', true); assert.equal(h.document.activeElement, custom);
    h.focus(legendButton); assert.equal(h.key(), false); }
  finally { sheet.dispose(); }
});

test('Only the top nested sheet wraps focus and handles Escape; closing restores opener and root lock', () => {
  const h = harness(), opener = h.root.append(node('button')); opener.document = h.document; h.focus(opener);
  const lowerLast = node('button'), lower = h.mount([lowerLast]); h.flush(); assert.equal(h.document.activeElement, lower.close);
  h.focus(lowerLast); const c = credits(), upper = h.mount([c.details]); h.flush();
  assert.equal(h.root.inert, true); assert.equal(h.classes.has('sheet-open'), true);
  h.focus(c.summary); assert.equal(h.key(), true); assert.equal(h.document.activeElement, upper.close);
  assert.equal(h.key('Escape'), true); assert.equal(upper.closed, 1); assert.equal(lower.closed, 0);
  upper.dispose(); h.flush(); assert.equal(h.document.activeElement, lowerLast); assert.equal(h.root.inert, true);
  h.focus(lowerLast); h.key(); assert.equal(h.document.activeElement, lower.close);
  lower.dispose(); h.flush(); assert.equal(h.document.activeElement, opener); assert.equal(h.root.inert, false); assert.equal(h.classes.has('sheet-open'), false);
});

test('A Suspense replacement and a replay of its mounted effects preserve the original trigger', () => {
  const h = harness(), opener = h.root.append(node('button')); h.focus(opener);
  const pending = h.mount(); h.flush();
  pending.dispose(); h.document.activeElement = h.body;
  const content = h.mount(); h.flush();
  assert.equal(h.document.activeElement, content.close);
  content.reconnect(); h.flush();
  assert.equal(h.document.activeElement, content.close);
  content.dispose(); h.document.activeElement = h.body; h.flush();
  assert.equal(h.document.activeElement, opener);
  assert.equal(h.root.inert, false);
});

test('Restoring focus never steals a new focus chosen before the next frame', () => {
  const h = harness(), opener = h.root.append(node('button')), another = h.root.append(node('button'));
  h.focus(opener); const sheet = h.mount(); h.flush(); sheet.dispose();
  h.focus(another); h.flush();
  assert.equal(h.document.activeElement, another);
});

test('Long option lists wrap both ways without measuring every visible row on every key', () => {
  const h = harness(), rows = Array.from({length:250}, () => node('button'));
  const sheet = h.mount(rows);
  let reads = 0;
  for (const item of [sheet.close, ...rows]) {
    const rects = item.getClientRects.bind(item);
    item.getClientRects = () => { reads++; return rects(); };
  }
  h.focus(rows[59]); assert.equal(h.key(),false);
  h.focus(rows[249]); assert.equal(h.key(),true); assert.equal(h.document.activeElement,sheet.close);
  assert.equal(h.key('Tab',true),true); assert.equal(h.document.activeElement,rows[249]);
  assert.ok(reads <= 6, 'At most two visible endpoints per key');
  sheet.dispose();
});
