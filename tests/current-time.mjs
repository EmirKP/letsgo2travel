import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function fixture(visibilityState = 'visible') {
  const intervals = new Map(), native = new Set();
  let id = 0, now = Date.parse('2026-12-31T23:59:00Z'), host;
  const document = Object.assign(new EventTarget(), { visibilityState });
  const window = Object.assign(new EventTarget(), {
    setInterval(fn, delay) {
      assert.equal(delay, 60_000);
      intervals.set(++id, fn);
      return id;
    },
    clearInterval(key) { intervals.delete(key); },
  });
  const react = {
    useState(initial) {
      const { updates } = host;
      return [initial(), value => updates.push(value)];
    },
    useEffect(run) { host.dispose = run(); },
  };
  function load(path, imports) {
    const code = ts.transpileModule(readFileSync(path, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const output = {};
    runInNewContext('(function(require,exports){' + code + '})', { window, document, Date: { now: () => now } })(
      name => name === 'react' ? react : imports[name], output);
    return output;
  }
  const visibility = load('mobile/src/lib/journeyVisibility.ts', {
    './capacitor': {
      async addPluginListener(plugin, event, callback) {
        assert.equal(plugin, 'App');
        assert.equal(event, 'appStateChange');
        native.add(callback);
        return { remove: () => native.delete(callback) };
      },
    },
  });
  const clock = load('mobile/src/hooks/useCurrentTime.ts', { '../lib/journeyVisibility': visibility });
  return {
    intervals, native, document, window,
    mount() {
      host = { updates: [] };
      assert.equal(clock.useCurrentTime(), now);
      return host;
    },
    minute() { now += 60_000; intervals.forEach(fn => fn()); return now; },
    active(isActive) { native.forEach(callback => callback({ isActive })); },
    show(state) { document.visibilityState = state; document.dispatchEvent(new Event('visibilitychange')); },
  };
}

test('Concurrent screens share one timer, suspend without rendering and resume once after both visibility signals', async () => {
  const app = fixture();
  const first = app.mount(), second = app.mount();
  assert.equal(app.intervals.size, 1);
  assert.equal(app.native.size, 1);
  assert.equal(getEventListeners(app.document, 'visibilitychange').length, 1);
  const midnight = app.minute();
  assert.deepEqual(first.updates, [midnight]);
  assert.deepEqual(second.updates, [midnight]);
  app.active(false);
  assert.equal(app.intervals.size, 0, 'Capacitor can suspend while the document still appears visible');
  app.show('hidden');
  app.active(true);
  const resumed = app.minute();
  assert.equal(app.intervals.size, 0);
  assert.deepEqual(first.updates, [midnight]);
  app.show('visible');
  app.active(true);
  app.window.dispatchEvent(new Event('pageshow'));
  assert.deepEqual(first.updates, [midnight, resumed]);
  assert.deepEqual(second.updates, [midnight, resumed]);
  assert.equal(app.intervals.size, 1);
  first.dispose();
  const next = app.minute();
  assert.deepEqual(first.updates, [midnight, resumed]);
  assert.deepEqual(second.updates, [midnight, resumed, next]);
  second.dispose();
  await Promise.resolve();
  assert.equal(app.intervals.size, 0);
  assert.equal(app.native.size, 0);
  assert.equal(getEventListeners(app.document, 'visibilitychange').length, 0);
  assert.equal(getEventListeners(app.window, 'pageshow').length, 0);
});

test('Hidden mounts, page caching and disposal while paused do not start stray clocks', () => {
  const app = fixture('hidden');
  const screen = app.mount();
  assert.equal(app.intervals.size, 0);
  const resumed = app.minute();
  app.show('visible');
  assert.deepEqual(screen.updates, [resumed]);
  app.window.dispatchEvent(new Event('pagehide'));
  assert.equal(app.intervals.size, 0);
  const restored = app.minute();
  app.window.dispatchEvent(new Event('pageshow'));
  assert.deepEqual(screen.updates, [resumed, restored]);
  app.show('hidden');
  assert.equal(app.intervals.size, 0);
  screen.dispose();
  app.show('visible');
  assert.equal(app.intervals.size, 0);
  assert.deepEqual(screen.updates, [resumed, restored]);
});
