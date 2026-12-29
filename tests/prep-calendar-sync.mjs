import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {calendarChange,createLinkedTask,loadLinks,syncTask,storeLink,calendarChoices,restoreLinkedTask}=require('../mobile/src/lib/prepCalendarSync.ts');
const {clearDevicePassport}=require('../mobile/src/lib/guestPassportKeys.ts');

const scope={owner:'account',trip:'paris'};
const task={kind:'check',date:'2027-03-28'};
function fixture(t) {
  const rows=new Map(), calls=[];
  const oldStorage=globalThis.localStorage, oldWindow=globalThis.window;
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>rows.get(key)??null,
    setItem:(key,value)=>rows.set(key,value),removeItem:key=>rows.delete(key)}});
  const bridge={choose:async()=>({calendars:[{title:'Home',id:'home'}]}),
    task:async x=>{calls.push(x);return {date:x.date,item:'created-'+x.key}}};
  globalThis.window={Capacitor:{Plugins:{PrepCalendar:bridge}}};
  t.after(()=>{globalThis.window=oldWindow;Object.defineProperty(globalThis,'localStorage',{configurable:true,value:oldStorage});});
  return {calls,bridge};
}

test('Distances from the same date distinguish conflict, deletion, missing access and convergence',()=>{
  const decide=(a,b)=>calendarChange(task.date,a,b);
  const moved='2027-10-31';
  assert.equal(decide(task.date,task.date),'same');
  assert.equal(decide(moved,moved),'same');
  assert.equal(decide(task.date,moved),'pull');
  assert.equal(decide(moved,task.date),'push');
  assert.equal(decide(moved,'2027-11-01'),'conflict');
  assert.equal(decide('',moved),'conflict');
  assert.equal(decide('',task.date),'cancel');
  assert.equal(decide(moved,undefined),'unavailable');
  assert.equal(decide(task.date,'2027-02-29'),'unavailable');
});
test('Only confirmed task labels cross the bridge and a link belongs to exactly one trip and account',async t=>{
  const {calls}=fixture(t);
  assert.deepEqual(await calendarChoices(),[{id:'home',title:'Home'}]);
  await createLinkedTask(scope,'home',{...task,passport:'secret'},'tr');
  const [link]=loadLinks(scope);
  assert.equal(link.date,task.date);
  assert.equal(calls.length,1);
  assert.equal(calls[0].title,'Giriş koşullarını kontrol et');
  assert.doesNotMatch(JSON.stringify(calls),/secret|account|paris|passport/);
  assert.deepEqual(loadLinks({...scope,owner:'another'}),[]);
  await assert.rejects(syncTask({...scope,owner:'another'},link,'move',link.date,'2027-03-29'));
  await assert.rejects(createLinkedTask(scope,'home',task,'en'));
  assert.equal(calls.length,1);
  await createLinkedTask({...scope,trip:'tokyo'},'home',task,'en');
  assert.notEqual(loadLinks({...scope,trip:'tokyo'})[0].key,link.key);
  clearDevicePassport(scope.owner);
  assert.deepEqual(loadLinks(scope),[]);
});
test('A revoked calendar before a native write allows an explicit retry after restoring access',async t=>{
  const {bridge,calls}=fixture(t);
  const create=bridge.task;
  bridge.task=async()=>{throw Error('calendar_unavailable')};
  await assert.rejects(createLinkedTask(scope,'home',task,'tr'),/calendar_unavailable/);
  assert.deepEqual(loadLinks(scope),[]);
  bridge.task=create;
  await createLinkedTask(scope,'home',task,'tr');
  assert.equal(calls.length,1);
  assert.equal(loadLinks(scope).length,1);
});
test('Interrupted creation can only recover by marker and never re-inserts after missing or stale access',async t=>{
  const {bridge}=fixture(t);
  bridge.task=async()=>{throw Error('reply-lost')};
  await assert.rejects(createLinkedTask(scope,'home',task,'en'),/reply-lost/);
  const [pending]=loadLinks(scope);
  assert.equal(pending.item,'');
  await assert.rejects(createLinkedTask(scope,'home',task,'en'),/stale-link/);
  bridge.task=async x=>{assert.equal(x.action,'read');assert.equal(x.key,pending.key);return {unavailable:true}};
  assert.equal(await syncTask(scope,pending,'read'),null);
  assert.equal(loadLinks(scope)[0].key,pending.key);
  bridge.task=async()=>({date:task.date,item:'recovered'});
  await syncTask(scope,pending,'read');
  assert.equal(loadLinks(scope)[0].item,'recovered');
  await assert.rejects(syncTask(scope,pending,'read'),/stale-link/);
});
test('Moves across DST, read-back and removal require optimistic dates and an explicit choice',async t=>{
  const {bridge}=fixture(t);
  await createLinkedTask(scope,'home',task,'ro');
  let link=loadLinks(scope)[0];
  const date='2027-10-31';
  await syncTask(scope,link,'move',link.date,date);
  link=loadLinks(scope)[0];
  assert.equal(link.date,date);
  bridge.task=async x=>{assert.equal(x.action,'read'); return {date:'2027-11-01',item:link.item}};
  await assert.rejects(syncTask(scope,link,'accept','2027-11-02'),/calendar-changed/);
  assert.equal(loadLinks(scope)[0].date,date);
  await syncTask(scope,link,'accept','2027-11-01');
  link=loadLinks(scope)[0];
  assert.equal(link.date,'2027-11-01');
  bridge.task=async x=>{assert.equal(x.action,'remove');assert.equal(x.expected,'2027-11-01');return {removed:true}};
  await syncTask(scope,link,'remove',link.date);
  assert.deepEqual(loadLinks(scope),[]);
  assert.throws(()=>storeLink(scope,link,null),/stale-link/);
});
test('Updating a linked day preserves the other tasks and their reading order',async t=>{
  fixture(t);
  await createLinkedTask(scope,'home',task,'en');
  await createLinkedTask(scope,'home',{...task,kind:'prepare'},'en');
  const [first,second]=loadLinks(scope);
  await syncTask(scope,first,'move',first.date,'2027-04-01');
  const updated=loadLinks(scope);
  assert.deepEqual(updated.map(row=>row.kind),['check','prepare']);
  assert.equal(updated[0].date,'2027-04-01');
  assert.deepEqual(updated[1],second);
});

test('Unlink during an in-flight response cannot restore a removed link',async t=>{
  const {bridge}=fixture(t);
  await createLinkedTask(scope,'home',task,'sq');
  const [link]=loadLinks(scope);
  bridge.task=async()=>{storeLink(scope,link,null);return {date:'2027-03-30',item:link.item}};
  await assert.rejects(syncTask(scope,link,'accept','2027-03-30'),/stale-link/);
  assert.deepEqual(loadLinks(scope),[]);
});
test('An unchanged reply cannot apply a calendar date after the owner cleared the link',async t=>{
  const {bridge}=fixture(t);
  await createLinkedTask(scope,'home',task,'en');
  const [link]=loadLinks(scope);
  bridge.task=async request=>{
    assert.equal(request.action,'read');
    clearDevicePassport(scope.owner);
    return {date:link.date,item:link.item};
  };
  await assert.rejects(syncTask(scope,link,'accept',link.date),/stale-link/);
  assert.deepEqual(loadLinks(scope),[]);
});

test('Restoring an absent event preserves the exact marker across lost replies and never appends a second link',async t=>{
  const {bridge}=fixture(t);
  await createLinkedTask(scope,'home',task,'en');
  const [link]=loadLinks(scope);
  bridge.task=async()=>{throw Error('lost')};
  await assert.rejects(restoreLinkedTask(scope,link,'tr'),/lost/);
  bridge.task=async request=>{
    assert.equal(request.action,'restore');
    assert.equal(request.key,link.key);
    assert.equal(request.item,link.item);
    assert.equal(request.date,task.date);
    return {date:task.date,item:'restored',alarm:true};
  };
  assert.equal((await restoreLinkedTask(scope,link,'tr')).alarm,true);
  assert.deepEqual(loadLinks(scope),[{...link,item:'restored'}]);
  await assert.rejects(restoreLinkedTask(scope,link,'tr'),/stale-link/);
});

test('Alarm repair cannot move an event or claim an unconfirmed alarm',async t=>{
  const {bridge}=fixture(t);
  await createLinkedTask(scope,'home',task,'tr');
  const [link]=loadLinks(scope);
  await assert.rejects(syncTask(scope,link,'alarm',task.date,'2027-03-31'));
  await assert.rejects(syncTask(scope,link,'alarm',task.date,task.date));
  bridge.task=async()=>({...link,alarm:true});
  assert.equal((await syncTask(scope,link,'alarm',task.date,task.date)).alarm,true);
  const swift=readFileSync('ios/App/App/PrepCalendarPlugin.swift','utf8');
  assert.match(swift,/!event\.hasAlarms[\s\S]*bySettingHour: 9[\s\S]*EKAlarm\(relativeOffset: at\.timeIntervalSince\(start\)\)/);
  assert.match(swift,/action == "restore"[\s\S]*matches\.count == 1[\s\S]*event = EKEvent/);
});
