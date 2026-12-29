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

function fixture(inbox = false, eventId = event.id, onChatClose) {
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
    './EventParticipantDirectory': {}, './event-companions.css': {}, '../lib/api': { ApiError: class extends Error {} }, '../lib/id': {},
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
    AbortController, Event, document: { visibilityState: 'visible' },
    window: {
      addEventListener: (key, fn) => listeners.set(key, fn), removeEventListener: key => listeners.delete(key),
      setInterval() {}, clearInterval() {},
    },
    ResizeObserver: class { constructor(fn) { resize = fn; } observe(target) { assert.equal(target, thread); } disconnect() { resize = undefined; } },
  })(id => { assert.ok(id in imports, id); return imports[id]; }, exports);
  const Wrapper = inbox ? exports.JoinedEventChats : exports.EventCompanionsPanel;
  const root = Wrapper({ event:{...event,id:eventId}, ownerId: 'local', accessToken: 'fixture', initialChatOpen: true, onChatClose });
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

test('A reply for another event never opens the sheet or marks a message read', async () => {
  const f = fixture();
  await f.give(0, { ...state, eventKey: 'ticketmaster:another' });
  assert.equal(f.find('event-chat-sheet').open, false);
  assert.equal(f.metrics.reads, 0);
  assert.ok(f.find('info-box error'));
  f.host.dispose();
});

test('A curated event can be opened by raw ID and its canonical room key', async () => {
  const id = '10000000-0000-4000-8000-000000000abc';
  for (const eventId of [id.toUpperCase(), 'curated:' + id]) {
    const f = fixture(false, eventId);
    await f.give(0, { ...state, eventKey: 'curated:' + id });
    assert.equal(f.find('event-chat-sheet').open, true);
    f.host.dispose();
  }
});

test('Earlier messages from a different room are rejected and do not replace the draft or cursor', async () => {
  const f = fixture();
  await f.give(0);
  f.find('textarea').onChange({target:{value:'Keep here'}});
  f.find('event-chat-earlier').onClick();
  await f.give(1, { ...state, eventKey:'ticketmaster:wrong', messages:[message('foreign')], nextBefore:null });
  assert.equal(f.find('event-chat-messages').children.length, 2);
  assert.equal(f.find('textarea').value, 'Keep here');
  assert.equal(f.find('event-chat-earlier').disabled, false);
  assert.ok(f.find('info-box error'));
  f.host.dispose();
});

test('An earlier page that confirms lost membership closes the room and clears private history', async () => {
  const f = fixture();
  await f.give(0);
  f.find('event-chat-earlier').onClick();
  await f.give(1, {...state, joined:false, messages:[], nextBefore:null});
  assert.equal(f.find('event-chat-sheet').open, false);
  assert.equal(f.find('event-companions-actions'), undefined);
  assert.equal(f.find('textarea'), undefined);
  f.host.dispose();
});

test('An incomplete reply cannot confirm withdrawal or destroy the current draft', async () => {
  for (const history of [true,false]) {
    const f = fixture();
    await f.give(0);
    f.find('textarea').onChange({target:{value:'Unsent'}});
    if (history) f.find('event-chat-earlier').onClick();
    else f.host.render({accessToken:'new'});
    await f.give(1, {...state, joined:undefined, messages:[], nextBefore:null});
    assert.equal(f.find('event-chat-sheet').open,true);
    assert.equal(f.find('textarea').value,'Unsent');
    assert.ok(f.find('info-box error'));
    f.host.dispose();
  }
});

test('An older refresh cannot reopen the room after a history page confirms membership loss', async () => {
  const f = fixture();
  await f.give(0);
  f.host.render({accessToken:'new'});
  f.find('event-chat-earlier').onClick();
  await f.give(2, {...state, joined:false, messages:[], nextBefore:null});
  assert.equal(f.pending[1].signal.aborted,true);
  await f.give(1);
  assert.equal(f.find('event-chat-sheet').open,false);
  assert.equal(f.find('textarea'),undefined);
  f.host.dispose();
});

test('Loss of the token hides the conversation and rejects the pending read', async () => {
  const f = fixture();
  f.host.render({accessToken:undefined});
  await f.give(0);
  assert.equal(f.pending[0].signal.aborted, true);
  assert.equal(f.find('event-chat-sheet').open, false);
  assert.equal(f.metrics.reads, 0);
  f.host.dispose();
});

test('Closing a delayed earlier page releases the composer immediately, even if the aborted reply arrives after another page',async()=>{
  const f=fixture();
  await f.give(0);
  f.find('textarea').onChange({target:{value:'Keep this draft'}});
  f.find('event-chat-earlier').onClick();
  f.find('event-chat-sheet').onClose();
  f.host.render();
  f.find('event-companions-actions').children[0].props.onClick();
  assert.equal(f.find('textarea').value,'Keep this draft');
  assert.equal(f.find('event-chat-send').disabled,false);
  f.find('event-chat-earlier').onClick();
  assert.equal(f.pending.length,3);
  await f.give(1,{...state,messages:[message('old')]});
  assert.equal(f.find('event-chat-earlier')['aria-busy'],true);
  assert.equal(f.find('event-chat-messages').children.length,2);
  await f.give(2,{...state,messages:[message('current')]});
  assert.equal(f.find('event-chat-earlier')['aria-busy'],false);
  assert.equal(f.find('event-chat-messages').children.length,3);
  f.host.dispose();
});

test('Confirmed membership loss removes that cached inbox preview and leaves the other room available',async()=>{
  const parent=fixture(true);
  const other={...state,eventKey:'ticketmaster:second',event:{...event,id:'ticketmaster:second',title:'Other'}};
  await parent.give(0,[{...state,lastMessage:message('private')},other]);
  parent.find('event-joined-chat-list').children[0].props.onClick();
  const selected=uiNodes(parent.host.render()).find(n=>n.type?.name==='EventCompanionsPanel');
  const child=fixture(false,event.id,selected.props.onChatClose);
  await child.give(0);
  child.find('event-chat-earlier').onClick();
  await child.give(1,{...state,joined:false,messages:[],nextBefore:null});
  assert.equal(parent.find('Sheet').open,false);
  assert.equal(parent.find('event-joined-chat-list').children.length,1);
  assert.match(JSON.stringify(parent.find('event-joined-chat-list')),/Other/);
  assert.doesNotMatch(JSON.stringify(parent.find('event-joined-chat-list')),/private/);
  child.host.dispose();
  parent.host.dispose();
});
