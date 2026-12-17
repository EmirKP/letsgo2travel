import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Use the existing activity lifecycle and JSX traversal without running the API suite.
const suite = readFileSync('tests/event-community-api.mjs', 'utf8');
const { activityHooks, uiNodes } = vm.runInNewContext(
  suite.slice(suite.indexOf('function activityHooks('), suite.indexOf('const uiText=')) + '\n({ activityHooks, uiNodes })',
);
const path = 'mobile/src/components/EventCompanionsPanel.tsx';
const source = ts.transpileModule(readFileSync(path, 'utf8'), {
  fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));
const event = { id: 'ticketmaster:fixture', title: 'Fixture', startsAt: '2026-12-10T13:00:00Z', status: 'scheduled' };
const message = id => ({ id, body: 'Sample ' + id, author: { userId: 'other', username: 'guest' }, createdAt: event.startsAt });
const state = { event, eventKey: event.id, messages: [message('one'), message('two')], nextBefore: message('one'), attendees: [], joined: true };

function fixture(inbox = false) {
  const pending = [], listeners = new Map(), metrics = { dates: 0, scans: 0, reads: 0 };
  const thread = { clientHeight: 300, scrollTop: 0, scrollHeight: 1200, closest: () => null };
  const input = { style: {}, scrollHeight: 44 };
  let resize;
  const host = activityHooks({ commit(tree) {
    for (const { props, type } of uiNodes(tree)) {
      if (props?.className === 'event-chat-thread') props.ref.current = thread;
      if (type === 'textarea' && props.ref) props.ref.current = input;
    }
  } });
  const request = signal => new Promise(resolve => pending.push({ resolve, signal }));
  const jsx = (type, props) => ({ type, props });
  const lang = { locale: 'en', dateLocale: 'en-GB', copy: (_tr, en) => en };
  const imports = {
    react: host.react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    './Sheet': { Sheet: 'Sheet' }, './CommunityAvatar': {}, './Icon': {}, './CommunitySafetySheet': {},
    './EventParticipantDirectory': {}, './event-companions.css': {}, '../lib/api': {}, '../lib/id': {},
    '../lib/i18n': { useI18n: () => lang }, '../hooks/useCurrentTime': { useCurrentTime: () => 0 },
    '../lib/communityVisibility': { communityVisibilityRevision: () => 0, subscribeCommunityVisibility: () => () => {} },
    '../lib/eventCommunity': { getEventCommunity: (_id, _token, signal) => request(signal), listJoinedEventChats: (_token, signal) => request(signal) },
    '../lib/localeFormatting': { formatAppDate(date) { metrics.dates++; return date.toISOString(); } },
    '../lib/eventChatInbox': {
      latestVisibleChatMessage(messages) { metrics.scans++; return messages.at(-1); },
      markEventChatRead() { metrics.reads++; return true; }, eventChatHasUnread: () => false,
    },
  };
  const exports = {};
  vm.runInNewContext('(function(require,exports){' + source + '\n})', {
    AbortController, document: { visibilityState: 'visible' },
    window: {
      addEventListener: (key, fn) => listeners.set(key, fn), removeEventListener: key => listeners.delete(key),
      setInterval() {}, clearInterval() {},
    },
    ResizeObserver: class { constructor(fn) { resize = fn; } observe(target) { assert.equal(target, thread); } disconnect() { resize = undefined; } },
  })(id => { assert.ok(id in imports, id); return imports[id]; }, exports);
  const Wrapper = inbox ? exports.JoinedEventChats : exports.EventCompanionsPanel;
  const root = Wrapper({ event, ownerId: 'local', accessToken: 'fixture', initialChatOpen: true });
  host.start(root.type, root.props);
  const find = name => uiNodes(host.render()).find(n => n.props?.className === name || n.type === name)?.props;
  return {
    host, thread, input, metrics, find, listeners, pending, resize: () => resize,
    scroll(top) { thread.scrollTop = top; find('event-chat-thread').onScroll({ currentTarget: thread }); },
    async give(index, data = state) { pending[index].resolve({ data }); await tick(); host.render(); },
  };
}

test('Direct chat observes the thread after the delayed read and follows keyboard resize only at the bottom', async () => {
  const f = fixture();
  assert.equal(f.resize(), undefined);
  await f.give(0);
  f.thread.clientHeight = 140;
  f.thread.scrollHeight = 1400;
  f.resize()();
  assert.equal(f.thread.scrollTop, 1400);
  f.scroll(120);
  f.resize()();
  assert.equal(f.thread.scrollTop, 120);
  f.host.dispose();
  assert.equal(f.resize(), undefined);
});

test('Draft typing preserves the caret and does not rebuild dates or rescan history on scroll', async () => {
  const f = fixture();
  await f.give(0);
  const counts = { ...f.metrics };
  assert.equal(counts.reads, 1);
  f.input.scrollHeight = 180;
  for (const value of ['a', 'ab', 'abc']) {
    f.input.selectionStart = value.length;
    f.find('textarea').onChange({ target: { value } });
    f.scroll(900);
  }
  assert.deepEqual(f.metrics, counts);
  assert.equal(f.input.scrollTop, 180);
  assert.equal(f.find('textarea').value, 'abc');
  f.host.dispose();
});

test('Delayed earlier messages retain the latest scroll position, including movement during loading', async () => {
  const f = fixture();
  await f.give(0);
  f.scroll(40);
  f.find('event-chat-earlier').onClick();
  f.scroll(310);
  f.thread.scrollHeight += 240;
  await f.give(1, { ...state, messages: [message('earlier')] });
  assert.equal(f.thread.scrollTop, 550);
  assert.equal(f.find('event-chat-messages').children.length, 3);
  f.host.dispose();
});

test('Closing a read-only history request aborts it and ignores the late response', async () => {
  const f = fixture();
  await f.give(0);
  f.find('event-chat-earlier').onClick();
  const sheet = f.find('event-chat-sheet');
  assert.equal(sheet.dismissible, true);
  assert.equal(f.find('event-chat-earlier')['aria-busy'], true);
  assert.equal(f.find('event-chat-send')['aria-label'], 'Send');
  assert.equal(f.find('textarea').disabled, false);
  sheet.onClose();
  f.host.render();
  assert.equal(f.pending[1].signal.aborted, true);
  await f.give(1, { ...state, messages: [message('late')] });
  assert.equal(f.find('event-chat-sheet').open, false);
  f.find('event-companions-actions').children[0].props.onClick();
  assert.equal(f.find('event-chat-messages').children.length, 2);
  f.host.dispose();
});

test('Inbox aborts superseded requests, keeps the newest result and reuses row dates', async () => {
  const f = fixture(true);
  f.listeners.get('focus')();
  assert.equal(f.pending[0].signal.aborted, true);
  await f.give(1, [{ ...state, lastMessage: message('two') }]);
  await f.give(0, []);
  assert.equal(f.find('event-joined-chat-list').children.length, 1);
  assert.equal(f.metrics.dates, 2);
  f.listeners.get('focus')();
  f.host.dispose();
  assert.equal(f.pending[2].signal.aborted, true);
});
