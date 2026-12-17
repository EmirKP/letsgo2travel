import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Expose the picker's gesture in this test only. Keep the real pointer,
// frame and cleanup logic while supplying deterministic row measurements.
const source = readFileSync('mobile/src/components/HomeShortcutPicker.tsx', 'utf8');
const script = ts.transpileModule(source + '\nexport { beginReorder };', {
  fileName: 'picker.tsx',
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText;

function gesture({ from = 0, height = 500, heights = [64, 64, 64, 64, 64] } = {}) {
  const frames = new Map(), commits = [], api = {};
  let seq = 0, now = 0, capture, nextTop = 0, reads = 0;
  const window = Object.assign(new EventTarget(), {
    requestAnimationFrame(fn) { frames.set(++seq, fn); return seq; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  const document = new EventTarget();
  vm.runInNewContext(script, { exports: api, require: () => ({}), window, document });
  const handle = Object.assign(new EventTarget(), {
    setPointerCapture(id) { capture = id; },
    hasPointerCapture(id) { return capture === id; },
    releasePointerCapture() { capture = undefined; },
  });
  const rows = heights.map(height => {
    const box = { top: nextTop, height, bottom: nextTop + height };
    nextTop = box.bottom + 8;
    const classes = new Set();
    return {
      box, style: {}, classList: { add: c => classes.add(c), remove: c => classes.delete(c) },
      getBoundingClientRect() { reads++; return box; },
    };
  });
  const scroller = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: height }) };
  const start = rows[from].box.top + heights[from] / 2;
  const stop = api.beginReorder({ pointerId: 42, currentTarget: handle, clientY: start, timeStamp: now },
    { children: rows, parentElement: scroller }, from, target => commits.push(target));
  const send = (type, clientY, pointerId = 42) => handle.dispatchEvent(Object.assign(new Event(type), { clientY, pointerId }));
  function tick() {
    const current = [...frames.values()];
    frames.clear();
    now += 16;
    current.forEach(fn => fn(now));
  }
  function clean() {
    assert.equal(frames.size, 0);
    assert.equal(capture, undefined);
    assert.ok(rows.every(row => !row.style.transform));
    assert.equal(reads, rows.length);
  }
  return { send, stop, tick, clean, frames, commits, rows, scroller, document, window };
}

test('shortcut drag batches previews, retains capture across rows and commits only the final drop', () => {
  const g = gesture();
  g.send('pointermove', 320, 99);
  assert.equal(g.frames.size, 0);
  for (let i = 32; i <= 250; i++) g.send('pointermove', i);
  assert.equal(g.frames.size, 1);
  g.tick();
  assert.equal(g.rows[0].style.transform, 'translateY(218px)');
  assert.equal(g.rows[3].style.transform, 'translateY(-72px)');
  assert.deepEqual(g.commits, []);
  g.send('pointermove', 260);
  g.send('pointerup', 320);
  g.send('pointerup', 32);
  assert.deepEqual(g.commits, [4]);
  g.clean();
});

test('reverse drag accounts for a tall translated label without moving neighbouring controls twice', () => {
  const g = gesture({ from: 4, heights: [64, 64, 64, 64, 96] });
  g.send('pointermove', 138);
  g.tick();
  assert.equal(g.rows[1].style.transform, 'translateY(104px)');
  g.send('pointerup', 12);
  assert.deepEqual(g.commits, [0]);
  g.clean();
});

test('holding near the bottom in landscape scrolls only until the last row is reachable', () => {
  const g = gesture({ height: 145 });
  g.send('pointermove', 143);
  for (let i = 0; i < 60; i++) g.tick();
  assert.ok(g.scroller.scrollTop >= 207 && g.scroller.scrollTop <= 215);
  assert.equal(g.frames.size, 0);
  g.send('pointerup', 143);
  assert.deepEqual(g.commits, [4]);
  g.clean();
});

test('losing a gesture or closing the picker cancels pending frames without changing the order', () => {
  for (const reason of ['pointercancel', 'lostpointercapture', 'blur', 'resize', 'visibilitychange', 'unmount']) {
    const g = gesture({ height: 145 });
    g.send('pointermove', 143);
    g.tick();
    if (reason === 'unmount') g.stop();
    else if (reason === 'visibilitychange') g.document.dispatchEvent(new Event(reason));
    else if (reason === 'resize' || reason === 'blur') g.window.dispatchEvent(new Event(reason));
    else g.send(reason, 143);
    g.send('pointerup', 320);
    g.tick();
    assert.deepEqual(g.commits, [], reason);
    g.clean();
  }
});
