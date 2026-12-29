import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync('mobile/src/lib/eventReminders.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const key = 'l2t.mobile.event-reminders.v1';
const record = (id, ownerId, extra = {}) => ({ id, ownerId, eventId: `event-${id}`, startsAt: '2030-01-01T12:00:00Z', updatedAt: '2026-10-30T00:00:00Z', status: 'scheduled', timePrecision: 'exact', ...extra });
function fixture({ native = true, rows = [], pending = [], permission = 'denied', malformed = false } = {}) {
  const values = new Map([[key, malformed ? '{' : JSON.stringify(rows)], ['saved_events', 'keep-me']]);
  const writes = [], calls = [], output = { exports: {} }; let permissionPrompts = 0;
  const notifications = { getPending: async () => ({ notifications: pending.map(id => ({ id })) }), checkPermissions: async () => ({ display: permission }), requestPermissions: async () => { permissionPrompts++; return { display: permission }; }, cancel: async value => { calls.push(['cancel', value]); }, schedule: async value => { calls.push(['schedule', value]); } };
  const settings = { openNotificationSettings: async () => { calls.push(['settings']); return { opened: true }; } };
  const imports = { './capacitor': { isNativePlatform: () => native, plugin: name => name === 'AppSettings' ? settings : notifications }, '../../../lib/event-time': { hasEventTime: event => event.timePrecision === 'exact' }, './accountCollections': {} };
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { Date, Set, CustomEvent: class { constructor(name) { this.type = name; } }, window: { localStorage: { getItem: name => values.get(name), setItem: (name, value) => { writes.push(name); values.set(name, value); } }, dispatchEvent() {} } })(name => imports[name], output, output.exports);
  return { api: output.exports, values, writes, calls, get prompts() { return permissionPrompts; } };
}

test('Reminder state reflects pending native IDs, preserves cancellation entries and keeps owners separate without prompting', async () => {
  const f = fixture({ rows: [record(1, 'A'), record(2, 'B'), record(3, 'A', { pendingCancel: true }), record(4, 'A')], pending: [1, 2] });
  const state = await f.api.readEventReminderState('A');
  assert.equal(state.error, false); assert.deepEqual(JSON.parse(JSON.stringify(state.items)), [{ eventId: 'event-1', state: 'scheduled' }, { eventId: 'event-3', state: 'pending-cancel' }]);
  assert.equal(f.prompts, 0); assert.equal(f.calls.length, 0); assert.equal(f.writes.length, 0);
});

test('Turning off a reminder cancels only its owner-scoped notification and preserves the saved event', async () => {
  const f = fixture({ rows: [record(1, 'A'), record(2, 'B')], pending: [1, 2] });
  assert.equal(await f.api.cancelEventReminder('event-1', 'A'), true);
  assert.deepEqual(JSON.parse(f.values.get(key)).map(row => row.ownerId), ['B']);
  assert.equal(f.values.get('saved_events'), 'keep-me'); assert.ok(f.writes.every(name => name === key));
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0][0], 'cancel'); assert.equal(f.prompts, 0);
});

test('Denied permission checks and app-settings handoff do not reschedule, request permission or change records', async () => {
  const f = fixture();
  assert.equal(await f.api.eventReminderPermission(), 'denied'); assert.equal(await f.api.openEventNotificationSettings(), true);
  assert.deepEqual(f.calls, [['settings']]); assert.equal(f.prompts, 0); assert.equal(f.writes.length, 0);
  const web = fixture({ native: false }); assert.equal(await web.api.openEventNotificationSettings(), false); assert.equal(await web.api.eventReminderPermission(), 'unavailable'); assert.equal(web.calls.length, 0);
});

test('Unreadable reminder data is an error without resetting the registry', async () => {
  const f = fixture({ malformed: true }); assert.equal((await f.api.readEventReminderState('A')).error, true);
  assert.equal(f.values.get(key), '{'); assert.equal(f.writes.length, 0);
});

test('iOS and Android register a dedicated settings bridge without allowing caller-controlled URLs', () => {
  const ios = readFileSync('ios/App/App/AppSettingsPlugin.swift', 'utf8');
  assert.match(ios, /UIApplication\.openNotificationSettingsURLString/); assert.doesNotMatch(ios, /call\.getString/);
  assert.match(ios, /if #available\(iOS 16\.0, \*\)\s*\{\s*target = UIApplication\.openNotificationSettingsURLString\s*\} else \{\s*target = UIApplication\.openSettingsURLString/);
  assert.match(readFileSync('ios/App/App/MainViewController.swift', 'utf8'), /registerPluginInstance\(AppSettingsPlugin\(\)\)/);
  const project = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8');
  assert.equal((project.match(/AppSettingsPlugin\.swift in Sources/g) || []).length, 2);
  assert.match(readFileSync('android/app/src/main/java/tr/com/letsgo2travel/app/AppSettingsPlugin.java', 'utf8'), /Settings\.ACTION_APP_NOTIFICATION_SETTINGS/);
  assert.match(readFileSync('android/app/src/main/java/tr/com/letsgo2travel/app/MainActivity.java', 'utf8'), /registerPlugin\(AppSettingsPlugin\.class\)/);
});

// Isolated device model. No Capacitor bridge, real permissions, wall-clock
// timers or persistent user data are available inside this module instance.
const settle = () => new Promise(resolve => setImmediate(resolve));
const gate = () => {
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  return { wait, resume };
};
const event = (extra={}) => ({...record(1,'A'),id:'event-1',title:'Exhibition',city:'Test city',...extra});
const moved = () => event({startsAt:'2030-01-05T12:00:00Z'});
function device(rows = [], pending = rows.map(row=>row.id)) {
  let time=Date.parse('2029-12-31T00:00:00Z'), count=0;
  const state={raw:JSON.stringify(rows), notifications:new Set(pending), writes:0, checks:0, prompts:0,
    scheduled:[], cancelled:[], permission:'granted', saved:null, timers:new Map()};
  class Clock extends Date { static now(){return time;} }
  const native={
    async checkPermissions(){state.checks++;return {display:state.permission};},
    async requestPermissions(){state.prompts++;return {display:'granted'};},
    async schedule({notifications:[next]}){state.scheduled.push(next);state.notifications.add(next.id);},
    async cancel({notifications:[next]}){state.cancelled.push(next.id);state.notifications.delete(next.id);},
    async getPending(){return {notifications:[...state.notifications].map(id=>({id}))};},
  };
  const load=()=>{
    const window=new EventTarget(), document=new EventTarget();
    document.visibilityState='visible';
    window.localStorage={
      getItem(name){assert.equal(name,key);return state.raw;},
      setItem(name,value){
        assert.equal(name,key);
        state.writes++;
        if(state.failWrite?.(state.writes)) throw new Error('quota');
        state.raw=value;
      },
    };
    const imports={
      './capacitor':{isNativePlatform:()=>true,plugin:name=>name==='LocalNotifications'?native:undefined},
      '../../../lib/event-time':{hasEventTime:event=>event.timePrecision==='exact'&&Number.isFinite(Date.parse(event.startsAt))},
      './locale':{translateCopy:(locale,tr,en,sq)=>({tr,en,sq})[locale]},
      './accountCollections':{COLLECTION_CHANGE:'saved',readCollection(){
        if (state.saved instanceof Error) throw state.saved;
        return {revision:state.saved ? 2 : null,document:{items:Object.fromEntries((state.saved||[]).map(id=>[id,{}]))}};
      }},
    };
    const api={};
    vm.runInNewContext(source,{exports:api,require:name=>imports[name],Date:Clock,window,document,CustomEvent,
      setTimeout(fn,delay){const id=++count;state.timers.set(id,{fn,delay});return id;},
      clearTimeout(id){state.timers.delete(id);}});
    return {api,window,document};
  };
  return { ...load(),native,state,load,rows:()=>JSON.parse(state.raw),now:()=>time,
    advance:ms=>{time+=ms;},
    async tick(){
      const [[id,timer]]=[...state.timers];state.timers.delete(id);
      await timer.fn();await settle();return timer.delay;
    },
  };
}

test('Turning a reminder off during a provider refresh cannot resurrect it once its cancellation completes', async () => {
  const f=device([record(1,'A')]);
  const pause=gate(), cancel=f.native.cancel;
  f.native.cancel=async input=>{await pause.wait;await cancel(input);};
  const refresh=f.api.reconcileEventReminders([moved()],'en','A');
  await settle();
  const off=f.api.cancelEventReminder('event-1','A');
  pause.resume();
  await Promise.all([refresh,off]);
  assert.equal(f.state.scheduled.length,0);
  assert.deepEqual(f.rows(),[]);
  assert.equal(f.state.notifications.size,0);
});

test('An in-flight permission read belongs to the active account session and expires on switching A to B to A', async () => {
  const f=device(), pause=gate();
  const stopA=f.api.startEventReminderMaintenance('A');
  await settle();
  f.native.checkPermissions=async()=>{await pause.wait;return {display:'prompt'};};
  const setting=f.api.scheduleEventReminder(event(),'en','A');
  await settle();
  stopA();
  const stopB=f.api.startEventReminderMaintenance('B');
  stopB();
  const stopNew=f.api.startEventReminderMaintenance('A');
  pause.resume();
  const result=await setting;
  await settle();stopNew();
  assert.equal(result.ok,false);
  assert.equal(f.state.prompts,0);
  assert.equal(f.state.scheduled.length,0);
  assert.deepEqual(f.rows(),[]);
});

test('A late provider refresh cannot schedule for yesterday’s account after the next account starts', async () => {
  const f=device([record(1,'A')]);
  const stopA=f.api.startEventReminderMaintenance('A');
  await settle();
  const pause=gate(), cancel=f.native.cancel;
  f.native.cancel=async input=>{await pause.wait;await cancel(input);};
  const refresh=f.api.reconcileEventReminders([moved()],'tr','A');
  await settle();stopA();
  const stopB=f.api.startEventReminderMaintenance('B');
  pause.resume();
  await refresh;
  await settle();stopB();
  assert.equal(f.state.scheduled.length,0);
  assert.deepEqual(f.rows(),[]);
  assert.equal(f.state.notifications.size,0);
});

test('The time is checked again after waiting for permission, before touching any existing reminder', async () => {
  const f=device([record(1,'A')]);
  const eventSoon=event({startsAt:new Date(f.now()+90000).toISOString()});
  f.native.checkPermissions=async()=>{f.advance(40000);return {display:'granted'};};
  const result=await f.api.scheduleEventReminder(eventSoon,'tr','A');
  assert.equal(result.reason,'past');
  assert.equal(f.state.scheduled.length,0);
  assert.equal(f.state.cancelled.length,0);
  assert.equal(f.rows()[0].id,1);
});

test('An automatic search refresh never asks for permission, including when event time changed', async () => {
  const f=device([record(1,'A')]);
  f.state.permission='prompt';
  await f.api.reconcileEventReminders([moved()],'tr','A');
  assert.equal(f.state.prompts,0);
  assert.equal(f.state.scheduled.length,0);
  assert.deepEqual(f.rows(),[]);
});

test('Updating an event after its notification was delivered must not send it twice', async () => {
  const f=device([record(1,'A')],[]);
  await f.api.reconcileEventReminders([event({updatedAt:'2029-12-30T10:00:00Z'})],'sq','A');
  assert.equal(f.state.scheduled.length,0);
  assert.deepEqual(f.rows(),[]);
  assert.equal(f.state.prompts,0);
});

test('Missing native records do not fill the sixty-reminder registry indefinitely', async () => {
  const f=device(Array.from({length:60},(_,i)=>record(i+10,'A')),[11,12]);
  const stop=f.api.startEventReminderMaintenance('A');
  await settle();stop();
  assert.deepEqual(f.rows().map(row=>row.id),[11,12]);
  assert.equal(f.state.writes,1);
  const result=await f.api.scheduleEventReminder(event(),'ro','A');
  assert.equal(result.ok,true);
  assert.equal(f.rows().length,3);
  assert.equal(f.state.notifications.size,3);
});

test('Native schedule success followed by a full registry rolls back immediately and retries final cleanup', async () => {
  const f=device();
  const stop=f.api.startEventReminderMaintenance('A');
  await settle();
  f.state.failWrite=i=>i>1;
  await assert.rejects(f.api.scheduleEventReminder(event(),'en','A'),/quota/);
  assert.equal(f.state.scheduled.length,1);
  assert.equal(f.state.notifications.size,0);
  assert.equal(f.rows()[0].pendingCancel,true);
  f.state.failWrite=null;
  assert.equal(await f.tick(),30000);
  stop();
  assert.deepEqual(f.rows(),[]);
});

test('Native schedule accepted before a bridge rejection is rolled back without waiting for the next foreground event', async () => {
  const f=device(), schedule=f.native.schedule;
  f.native.schedule=async input=>{await schedule(input);throw new Error('interrupted');};
  await assert.rejects(f.api.scheduleEventReminder(event(),'en','A'),/interrupted/);
  assert.equal(f.state.notifications.size,0);
  assert.deepEqual(f.rows(),[]);
  assert.equal(f.state.cancelled[0],f.state.scheduled[0].id);
});

test('After reopening, a durable cancellation is retried even if registry writes remain blocked', async () => {
  const f=device([record(1,'A',{pendingCancel:true}),record(2,'A')]);
  f.state.failWrite=()=>true;
  const stop=f.load().api.startEventReminderMaintenance('A');
  await settle();
  assert.deepEqual([...f.state.notifications],[2]);
  assert.equal(f.rows()[0].pendingCancel,true);
  assert.equal(f.state.timers.size,1);
  f.state.failWrite=null;
  assert.equal(await f.tick(),30000);
  stop();
  assert.deepEqual(f.rows().map(row=>row.id),[2]);
  assert.equal(f.state.timers.size,0);
});

test('A stale native pending read finishing after explicit cancellation never shows the old reminder', async () => {
  const f=device([record(1,'A')]), pause=gate(), pending=f.native.getPending;
  f.native.getPending=async()=>{const snapshot=await pending();await pause.wait;return snapshot;};
  const reading=f.api.readEventReminderState('A');
  await settle();
  await f.api.cancelEventReminder('event-1','A');
  pause.resume();
  const result=await reading;
  assert.equal(result.error,false);
  assert.equal(result.items.length,0);
});

test('When all writes are blocked, switching owners still stops the previous account reminder and preserves this account', async () => {
  const f=device([record(1,'A'),record(2,'B'),record(3,'B')],[1,2]);
  f.state.failWrite=()=>true;
  const stop=f.api.startEventReminderMaintenance('B');
  await settle();
  assert.deepEqual([...f.state.notifications],[2]);
  assert.equal(f.state.timers.size,1);
  f.state.failWrite=null;
  await f.tick();
  assert.deepEqual(f.rows().map(row=>row.id),[2]);
  stop();
});

test('A cancellation survives a simultaneous temporary local quota error and a native outage in the active session', async () => {
  const f=device([record(1,'A'),record(2,'A')]);
  const stop=f.api.startEventReminderMaintenance('A');
  await settle();
  const cancel=f.native.cancel;
  f.native.cancel=async()=>{throw new Error('bridge');};
  f.state.failWrite=()=>true;
  assert.equal(await f.api.cancelEventReminder('event-1','A'),false);
  assert.equal((await f.api.readEventReminderState('A')).items[0].state,'pending-cancel');
  f.native.cancel=cancel;
  f.state.failWrite=null;
  await f.tick();
  assert.deepEqual(f.rows().map(row=>row.id),[2]);
  assert.deepEqual([...f.state.notifications],[2]);
  assert.equal(f.state.timers.size,0);
  stop();
});

test('When a native read is missing, malformed or rejected the stored registry remains recoverable', async () => {
  for(const pending of [undefined,async()=>({notifications:[{}]}),async()=>{throw Error('unavailable');}]) {
    const f=device([record(1,'A')]);
    f.native.getPending=pending;
    f.state.saved=new Error('temporary read outage');
    const stop=f.api.startEventReminderMaintenance('A');
    await settle();stop();
    assert.equal(f.rows().length,1);
    assert.equal(f.state.writes,0);
    assert.equal(f.state.prompts,0);
    assert.equal(f.state.cancelled.length,0);
    const result=await f.api.readEventReminderState('A');
    if(!pending) assert.equal(result.items[0].state,'recorded');
    else assert.equal(result.error,true);
  }
});

test('Switching accounts during native scheduling rolls back the in-flight notification before showing success', async () => {
  const f=device(), pause=gate(), schedule=f.native.schedule;
  f.native.schedule=async input=>{await schedule(input);await pause.wait;};
  const stopA=f.api.startEventReminderMaintenance('A');
  const setting=f.api.scheduleEventReminder(event(),'en','A');
  await settle();
  assert.equal(f.state.notifications.size,1);
  stopA();
  const stopB=f.api.startEventReminderMaintenance('B');
  pause.resume();
  assert.equal((await setting).ok,false);
  await settle();
  assert.equal(f.state.notifications.size,0);
  assert.deepEqual(f.rows(),[]);
  assert.equal((await f.api.scheduleEventReminder(event(),'sq','A')).ok,false);
  assert.equal(f.state.scheduled.length,1);
  assert.equal(f.state.timers.size,0);
  stopB();
});

test('Concurrent equal provider results replace a valid reminder only once, with the correct new instant', async () => {
  const f=device([record(1,'A')]);
  const changed=await Promise.all([f.api.reconcileEventReminders([moved()],'ro','A'),f.api.reconcileEventReminders([moved()],'ro','A')]);
  assert.deepEqual(changed,[1,0]);
  assert.equal(f.state.checks,1);
  assert.equal(f.state.prompts,0);
  assert.equal(f.state.scheduled.length,1);
  assert.equal(f.state.scheduled[0].schedule.at.toISOString(),'2030-01-04T12:00:00.000Z');
  assert.equal(f.rows()[0].startsAt,moved().startsAt);
  assert.equal(f.rows()[0].pendingCancel,false);
});

test('Explicit scheduling prompts at most once and carries the correct local title and owner in all four languages', async () => {
  for(const [locale,title] of Object.entries({en:'Your event is coming up',tr:'Etkinliğin yaklaşıyor',ro:'Evenimentul tău se apropie',sq:'Ngjarja jote po afron'})) {
    const f=device();f.state.permission='prompt-with-rationale';
    assert.equal((await f.api.scheduleEventReminder(event(),locale,'A')).ok,true);
    assert.equal(f.state.prompts,1);
    assert.equal(f.state.scheduled[0].title,title);
    assert.equal(f.state.scheduled[0].extra.ownerId,'A');
    assert.equal(f.rows()[0].pendingCancel,false);
    assert.equal(f.state.raw.includes('Exhibition'),false);
  }
});

test('A successful native result with a lost recovery marker is rolled back instead of becoming an untracked notification', async () => {
  const f=device(), schedule=f.native.schedule;
  f.native.schedule=async input=>{await schedule(input);f.state.raw='[]';};
  await assert.rejects(f.api.scheduleEventReminder(event(),'ro','A'));
  assert.equal(f.state.notifications.size,0);
  assert.deepEqual(f.rows(),[]);
});

test('A delayed native cancellation must never remove a replacement registry row for a different account', async () => {
  const f=device([record(1,'A')]), cancel=f.native.cancel;
  f.native.cancel=async input=>{await cancel(input);f.state.raw=JSON.stringify([record(1,'B')]);};
  await f.api.cancelEventReminder('event-1','A');
  assert.deepEqual(f.rows().map(row=>row.ownerId),['B']);
});

test('A second saved-list sync during cleanup preserves an event re-added while the first cancellation is in progress', async () => {
  const f=device([record(1,'A'),record(2,'A')]);
  f.state.saved=[];
  const pause=gate(), cancel=f.native.cancel;
  f.native.cancel=async input=>{await pause.wait;await cancel(input);};
  const stop=f.api.startEventReminderMaintenance('A');
  await settle();
  assert.equal(f.rows()[0].pendingCancel,true);
  f.state.saved=['event-2'];
  f.window.dispatchEvent(new CustomEvent('saved',{detail:{ownerId:'A',kind:'saved_events',fromSync:true}}));
  pause.resume();
  await settle();
  assert.equal(await f.tick(),0);
  stop();
  assert.deepEqual(f.rows().map(row=>row.id),[2]);
  assert.deepEqual(f.state.cancelled,[1]);
});

test('A transient native list failure during a metadata-only update cannot duplicate or cancel the original reminder', async () => {
  const f=device([record(1,'A')]);
  f.native.getPending=async()=>{throw Error('unavailable');};
  await f.api.reconcileEventReminders([event({updatedAt:'2029-12-31T00:00:00Z'})],'tr','A');
  assert.equal(f.state.cancelled.length,0);
  assert.equal(f.state.scheduled.length,0);
  assert.equal(f.rows()[0].id,1);
});

test('An event that vanished while reading pending IDs cannot be re-created by its provider response', async () => {
  const f=device([record(1,'A')]), pending=f.native.getPending;
  f.native.getPending=async()=>{
    const prior=await pending();
    f.state.raw='[]';f.state.notifications.clear();
    return prior;
  };
  await f.api.reconcileEventReminders([moved()],'ro','A');
  assert.equal(f.state.scheduled.length,0);
  assert.deepEqual(f.rows(),[]);
});

test('Reading an empty registry or an owner with only pending withdrawals requires no native bridge request', async () => {
  for (const rows of [[],[record(1,'A',{pendingCancel:true})],[record(2,'B')]]) {
    const f=device(rows);
    let reads=0;
    f.native.getPending=async()=>{reads++;throw new Error('offline');};
    const result=await f.api.readEventReminderState('A');
    assert.equal(result.error,false);
    assert.equal(reads,0);
    assert.equal(result.items.length,Number(rows[0]?.ownerId==='A'));
  }
});

test('Duplicate native IDs across owner records are reported without cancelling an ambiguous notification', async () => {
  const f=device([record(1,'A'),record(1,'B')]);
  const original=f.state.raw;
  assert.equal((await f.api.readEventReminderState('A')).error,true);
  await assert.rejects(f.api.cancelEventReminder('event-1','A'));
  assert.equal(f.state.raw,original);
  assert.deepEqual(f.state.cancelled,[]);
});

test('Overlapping foreground and list reads share one in-flight bridge request without caching the next foreground state', async () => {
  const f=device([record(1,'A')]), pending=f.native.getPending, pause=gate();
  let reads=0;
  f.native.getPending=async()=>{reads++;await pause.wait;return pending();};
  const requests=Array.from({length:12},()=>f.api.readEventReminderState('A'));
  pause.resume();
  const results=await Promise.all(requests);
  assert.equal(results.every(result=>result.items[0]?.state==='scheduled'),true);
  assert.equal(reads,1);
  f.state.notifications.clear();
  assert.equal((await f.api.readEventReminderState('A')).items.length,0);
  assert.equal(reads,2);
});

test('A malformed pending flag is not permission to remove an otherwise valid reminder', async () => {
  const f=device([record(1,'A',{pendingCancel:'false'})]);
  const stop=f.api.startEventReminderMaintenance('A');
  await settle();stop();
  assert.equal(f.state.cancelled.length,0);
  assert.equal(f.state.writes,0);
  assert.equal((await f.api.readEventReminderState('A')).error,true);
});
