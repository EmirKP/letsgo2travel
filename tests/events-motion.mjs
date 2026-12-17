import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Reuse the local React harness and deferred provider from the events suite.
// Do not register its tests again or call the real API.
const fixture = new URL('./ux14-community-events.mjs', import.meta.url);
const require = createRequire(fixture);
const source = readFileSync(fixture, 'utf8').replace('const require = createRequire(import.meta.url);', '');
const { outputText } = ts.transpileModule(source + '\nexport { eventsHarness, uiEvent, nodes, text, button };', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
});
const helpers = {};
vm.runInNewContext(`(function(require,exports){${outputText}\n})`, {
  Date, Intl, URL, URLSearchParams, Request, Response, Headers, AbortSignal, console, process,
  setTimeout, clearTimeout, setImmediate,
})(name => name === 'node:test' ? () => {} : require(name), helpers);
const { eventsHarness, uiEvent, nodes, text, button } = helpers;
const future = id => uiEvent(id, new Date(Date.now() + 3600000).toISOString());
const query = view => nodes(view).find(n => n.props?.id === 'event-name-query');
const submit = view => nodes(view).find(n => n.props?.role === 'search').props.onSubmit({ preventDefault() {} });
const card = view => nodes(view).find(n => n.type === 'article' && n.props.className.includes('event-card'));

test('Changed event searches supersede pending requests, including stale successes and errors', async () => {
  const h = eventsHarness();
  try {
    query(h.render()).props.onChange({ target: { value: 'Jazz' } });
    let view = h.render();
    assert.equal(button(view, 'Find events').props.disabled, false);
    submit(view);
    submit(view);
    assert.equal(h.searchRequests.length, 2);
    assert.equal(h.searchRequests[1].params.query, 'Jazz');
    view = h.render();
    assert.equal(button(view, 'Searching').props.disabled, true);
    assert.equal(button(view, 'Concert').props.disabled, false);
    button(view, 'Concert').props.onClick();
    const active = button(h.render(), 'Concert');
    assert.equal(active.props.disabled, false);
    assert.equal(active.props['aria-disabled'], true);
    active.props.onClick();
    assert.equal(h.searchRequests.length, 3);
    assert.equal(h.searchRequests[2].params.category, 'concert');
    await h.result(0, [future('outdated')]);
    assert.equal(button(h.render(), 'Searching').props.disabled, true);
    await h.result(2, [future('current')]);
    h.searchRequests[1].reject(Error('stale error'));
    view = await h.settle();
    assert.match(text(card(view)), /current/);
    assert.doesNotMatch(text(view), /stale error|outdated/);
    assert.equal(h.merged.length, 1);
    assert.equal(h.merged[0].events[0].id, 'current');
  } finally { h.dispose(); }
});

test('A new date range can replace slow pagination without inheriting its cursor', async () => {
  const h = eventsHarness();
  try {
    let view = await h.result(0, [future('early')], { nextCursor: 'old-page' });
    button(view, 'Show more events').props.onClick();
    view = h.render();
    assert.equal(h.searchRequests[1].params.cursor, 'old-page');
    assert.equal(button(view, 'Today').props.disabled, false);
    button(view, 'Today').props.onClick();
    h.render();
    const next = h.searchRequests[2].params;
    assert.equal(next.startDate, next.endDate);
    assert.equal(next.cursor, undefined);
    await h.result(2, [future('today')]);
    view = await h.result(1, [future('late')], { nextCursor: 'wrong' });
    assert.match(text(card(view)), /today/);
    assert.doesNotMatch(text(view), /Show more events|late|early/);
    assert.equal(h.merged.length, 2);
  } finally { h.dispose(); }
});

test('The event sheet and trip picker use focus-restoring dialog triggers', async () => {
  const h = eventsHarness(undefined, { initialOwner: 'a' });
  try {
    const view = await h.result(0, [future('selected')]);
    const open = button(view, 'Who’s going? · Chat');
    assert.equal(open.props['aria-haspopup'], 'dialog');
    assert.equal(button(view, 'Add to trip').props['aria-haspopup'], 'dialog');
    open.props.onClick();
    const details = nodes(h.render()).find(n => n.type === 'Sheet' && n.props.open);
    assert.match(text(details), /selected/);
    details.props.onClose();
    assert.equal(nodes(h.render()).some(n => n.type === 'Sheet' && n.props.open), false);
    assert.equal(h.attachments.length, 0);
  } finally { h.dispose(); }
});


test('A dismissed trip picker cannot replace a newer picker with stale trips or an error', async () => {
  const pending = [];
  const trips = { then(resolve, reject) { pending.push({ resolve, reject }); } };
  const h = eventsHarness(undefined, { initialOwner: 'a', trips });
  const picker = view => nodes(view).find(n => n.type === 'Sheet' && n.props.open && n.props.title === 'Add event to trip');
  const row = id => ({ id, destinationCity: id, status: 'active', startDate: '2020-01-01', endDate: '2100-01-01', checklistItems: [] });
  try {
    await h.result(0, [future('first'), future('second')]);
    for (const index of [0, 0, 1]) {
      const buttons = nodes(h.render()).filter(n => n.type === 'button' && text(n).trim() === 'Add to trip');
      buttons[index].props.onClick();
      const dialog = picker(await h.settle());
      assert.ok(dialog);
      if (index === 0) dialog.props.onClose();
    }
    assert.equal(pending.length, 3);
    pending[0].resolve([row('Old listing')]);
    assert.doesNotMatch(text(picker(await h.settle())), /Old listing/);
    pending[2].resolve([row('Current listing')]);
    assert.match(text(picker(await h.settle())), /Current listing/);
    pending[1].reject(Error('late error'));
    const dialog = picker(await h.settle());
    assert.match(text(dialog), /Current listing/);
    assert.match(text(dialog), /second/);
    assert.equal(h.attachments.length, 0);
  } finally { h.dispose(); }
});
