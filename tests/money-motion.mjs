import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

// Reuse the existing no-network React fixture and its fixed clock.
function moneyFixture() {
  const file = pathToFileURL('tests/travel-assistant/money-ui.mjs');
  const source = readFileSync(file, 'utf8');
  const start = source.indexOf("require('ts-node')");
  const end = source.indexOf('\ntest(');
  assert.ok(start > 0 && end > start);
  return vm.runInNewContext(source.slice(start, end) + '\n({ mount, quote, byClass, nodes, text })', {
    require: createRequire(file), readFileSync, vm, ts, setImmediate, assert,
  });
}
const { mount, quote, byClass, nodes, text } = moneyFixture();
const amount = app => nodes(app.tree).find(node => node.type === 'input').props;
function attach(node, ownerDocument) {
  const element = {
    ownerDocument,
    focus() { ownerDocument.activeElement = this; },
    scrollIntoView(options) { this.scroll = options; },
  };
  node.props.ref.current = element;
  return element;
}

test('Done brings the result into view without committing an unfinished or invalid amount', async () => {
  const app = mount();
  try {
    await app.settle();
    const doc = {};
    const result = attach(byClass(app.tree, 'tm-conversion'), doc);
    const done = (isComposing = false) => amount(app).onKeyDown({
      key: 'Enter', nativeEvent: { isComposing }, preventDefault() {},
    });
    done(true);
    assert.equal(doc.activeElement, undefined);
    amount(app).onChange({ target: { value: '1000000001' } });
    app.render();
    done();
    assert.equal(doc.activeElement, undefined);
    assert.equal(amount(app)['aria-invalid'], true);
    amount(app).onChange({ target: { value: '987654321,12' } });
    app.render();
    done();
    assert.equal(doc.activeElement, result);
    assert.equal(result.scroll.block, 'nearest');
    assert.equal(byClass(app.tree, 'tm-conversion').props['data-wide'], true);
    assert.match(text(byClass(app.tree, 'tm-conversion')), /≈ 43,456,790,129\.28/);
    assert.equal(app.choices.length, 0);
  } finally { app.dispose(); }
});

test('Swap is reversible and quick choices stay ahead of changing offline notices', async () => {
  const app = mount({ loader: async () => { throw Error('offline'); } });
  try {
    await app.settle();
    for (const flipped of [true, false]) {
      byClass(app.tree, 'tm-board-swap').props.onClick();
      app.render();
      await app.settle();
      const converter = byClass(app.tree, 'tm-converter');
      const elements = nodes(converter);
      const index = name => elements.indexOf(byClass(converter, name));
      assert.ok(index('tm-quick-pairs') > index('tm-conversion'));
      assert.ok(index('tm-rate-alert') > index('tm-quick-pairs'));
      assert.equal(converter.props['data-flipped'], flipped);
      assert.equal(app.choices.at(-1).base, flipped ? 'TRY' : 'EUR');
      assert.equal(amount(app).value, '1');
    }
  } finally { app.dispose(); }
});

test('Refresh restores the keyboard target only if the user stayed there', async () => {
  let resolve;
  const app = mount({ loader: () => new Promise(done => { resolve = done; }) });
  try {
    resolve(quote());
    await app.settle();
    const doc = {};
    const anchor = attach(byClass(app.tree, 'tm-board-top'), doc);
    const refresh = () => byClass(app.tree, 'tm-refresh');
    const button = attach(refresh(), doc);
    for (const move of [false, true]) {
      button.focus();
      refresh().props.onClick();
      app.render();
      assert.equal(refresh().props.disabled, true);
      assert.equal(doc.activeElement, anchor);
      const other = {};
      if (move) doc.activeElement = other;
      resolve(quote());
      await app.settle();
      assert.equal(doc.activeElement, move ? other : button);
      assert.equal(refresh().props.disabled, false);
    }
  } finally { app.dispose(); }
});
