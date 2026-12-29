import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Real store and queue, no live identity, location, API or device storage.
const owner = 'fixture-a', other = 'fixture-b';
const key = (id=owner) => 'l2t.mobile.travel-journal.v2:' + id;
const entry = (id, remoteId) => ({
  id, remoteId, title:'Morning '+id, note:'A synthetic memory', entryDate:'2026-09-10',
  place:'Paris', countryCode:'FRA', mood:'✨',
});
const row = (id, clientKey, userId=owner) => ({
  id, clientKey, userId, title:entry(clientKey).title, destination:'Paris',
  createdAt:'2026-09-10T07:00:00Z', mobileKind:'travel_journal',
  tripData:{title:entry(clientKey).title, note:entry(clientKey).note, entry_date:'2026-09-10',
    mood:'✨', place:'Paris', country_code:'FRA'},
});
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve=>setImmediate(resolve));
const sources = new Map(['dates','travelJournal','journalSync'].map(name=>[name,
  ts.transpileModule(readFileSync(new URL('../mobile/src/lib/'+name+'.ts',import.meta.url),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
]));

function fixture(t) {
  const values=new Map(),writes=[],timers=new Map(),listeners=new Set(),window=new EventTarget(),stops=new Set();
  const calls={read:[],save:[],remove:[]};
  let next=0,full=false;
  const localStorage={
    getItem:name=>values.get(name)??null,
    setItem(name,value){if(full)throw Error('Storage full');writes.push(name);values.set(name,value);},
  };
  const globals={window,localStorage,CustomEvent,Event,Date,Intl,
    setTimeout(fn,ms){timers.set(++next,{fn,ms});return next;},
    clearTimeout(id){timers.delete(id);},
  };
  const api={list:async()=>[],save:async(id,input)=>row(31,input.clientKey,id),remove:async()=>{}};
  const modules={
    './supabaseData':{
      async listUserTrips(id,token,kind){calls.read.push([id,kind]);return api.list(id,token,kind);},
      async upsertUserTrip(id,input,token){calls.save.push([id,input.clientKey]);return api.save(id,input,token);},
      async deleteUserTrip(id,remoteId,token){calls.remove.push([id,remoteId]);return api.remove(id,remoteId,token);},
    },
    './accountResume':{onAccountResume(fn){listeners.add(fn);return ()=>listeners.delete(fn);}},
  };
  for(const [name,body] of sources){
    const exports={};
    runInNewContext('(function(require,exports){'+body+'\n})',globals)(path=>modules[path],exports);
    modules['./'+name]=exports;
  }
  t.after(()=>stops.forEach(fn=>fn()));
  const journal=modules['./travelJournal'];
  return {
    values,writes,calls,timers,api,journal,
    storageFull(value){full=value;},
    seed(entries=[],deleted=[],id=owner){values.set(key(id),JSON.stringify({entries,deleted}));},
    read(id=owner){return plain(journal.readJournal(id));},
    start(id=owner){const stop=modules['./journalSync'].startJournalSync(id,'fixture-token');stops.add(stop);return stop;},
    resume(){listeners.forEach(fn=>fn());},
    async retry(){const [id,timer]=[...timers][0]||[];assert.ok(timer,'Expected queued pass');timers.delete(id);timer.fn();await tick();},
  };
}

test('A committed upload with a lost reply can still be deleted before the next connection',async t=>{
  const f=fixture(t),id='journal:upload',remote=[];
  f.seed([entry(id)]);
  f.api.list=async()=>remote.slice();
  f.api.save=async()=>{remote.push(row(72,id));throw Error('lost response');};
  f.api.remove=async(_owner,remoteId)=>{const i=remote.findIndex(item=>item.id===remoteId);if(i>=0)remote.splice(i,1);};
  const stop=f.start();await tick();
  assert.equal(remote.length,1);
  assert.equal(f.read().entries[0].remoteId,undefined);
  stop();
  f.journal.writeJournal(owner,{entries:[],deleted:[{id}]});
  f.start();await tick();
  assert.deepEqual(f.calls.remove,[[owner,72]]);
  assert.equal(remote.length,0);
  assert.deepEqual(f.read(),{entries:[],deleted:[{id}]});
  f.resume();await tick();
  assert.equal(f.calls.remove.length,1);
  assert.equal(f.calls.save.length,1);
});

test('Retry checks whether an interrupted upload committed before attempting another write',async t=>{
  const f=fixture(t),id='journal:timeout';
  let committed=false;
  f.seed([entry(id)]);
  f.api.list=async()=>committed?[row(49,id)]:[];
  f.api.save=async()=>{if(committed)throw Error('Unwanted retry');committed=true;throw Error('Lost reply');};
  f.start();await tick();await f.retry();
  assert.equal(f.calls.save.length,1);
  assert.equal(f.read().entries[0].remoteId,49);
  assert.equal(f.timers.size,0);
});

test('Storage failing during an upload acknowledgment keeps the note and recovers without a second write',async t=>{
  const f=fixture(t),id='journal:quota';
  f.seed([entry(id)]);
  let saved;
  f.api.list=async()=>saved?[saved]:[];
  f.api.save=async()=>{
    saved=row(50,id);
    f.storageFull(true);
    return saved;
  };
  f.start();await tick();
  assert.equal(f.read().entries[0].remoteId,undefined);
  assert.equal(f.read().entries[0].note,entry(id).note);
  f.storageFull(false);await f.retry();
  assert.equal(f.calls.save.length,1);
  assert.equal(f.read().entries[0].remoteId,50);
  assert.equal(f.timers.size,0);
});

test('A missing remote page does not wipe known notes, two confirmed absences do',async t=>{
  const f=fixture(t),a='journal:first',b='journal:second';
  f.seed([entry(a,1),entry(b,2)]);
  const pages=[[row(1,a)],[row(2,b)],[row(2,b)],[row(2,b)]];
  f.api.list=async()=>pages.shift();
  f.start();await tick();
  assert.deepEqual(f.read().entries.map(item=>item.id).sort(),[a,b]);
  assert.equal(f.calls.read.length,2);
  f.resume();await tick();
  assert.deepEqual(f.read().entries.map(item=>item.id),[b]);
  assert.equal(f.calls.read.length,4);
  assert.equal(f.calls.save.length,0);
});

test('A failed deletion check keeps the exact stored bytes and retries without sending private data',async t=>{
  const f=fixture(t),id='journal:known';
  f.seed([entry(id,1)]);
  const raw=f.values.get(key());
  f.api.list=async()=>{if(f.calls.read.length===1)return [];throw Error('Interrupt confirm');};
  f.start();await tick();
  assert.equal(f.calls.read.length,2);
  assert.equal(f.values.get(key()),raw);
  assert.equal(f.writes.length,0);
  assert.equal(f.timers.size,1);
  f.api.list=async()=>[row(1,id)];await f.retry();
  assert.equal(f.read().entries[0].remoteId,1);
  assert.equal(f.calls.save.length,0);
});

test('A resume received during an earlier read still fetches the newer journal',async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.api.list=async()=>f.calls.read.length===1?gate.promise:[row(7,'journal:late')];
  f.start();f.resume();gate.resolve([]);await tick();await f.retry();
  assert.equal(f.calls.read.length,2);
  assert.equal(f.read().entries[0].id,'journal:late');
});

test('Signing out while reading and switching account cannot copy a note to the next user',async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.seed([entry('journal:mine',9)]);
  f.api.list=async id=>id===owner?gate.promise:[row(23,'journal:theirs',other)];
  const stop=f.start();stop();f.start(other);await tick();
  gate.resolve([row(11,'journal:late')]);await tick();
  assert.equal(f.read().entries[0].id,'journal:mine');
  assert.equal(f.read(other).entries[0].id,'journal:theirs');
  assert.deepEqual(f.writes,[key(other)]);
});

for(const [reason,invalid] of [
  ['wrong owner',row(6,'journal:other',other)],
  ['wrong collection',{...row(6,'journal:one'),mobileKind:'route_plan'}],
  ['missing note',{...row(6,'journal:one'),tripData:{title:'Partial response'}}],
  ['missing server identifier',{...row(6,'journal:one'),id:''}],
]){
  test('Rejects a mixed response without overwriting the existing journal: '+reason,async t=>{
    const f=fixture(t);f.seed([entry('journal:one',6)]);
    const raw=f.values.get(key());
    f.api.list=async()=>[invalid];f.start();await tick();
    assert.equal(f.values.get(key()),raw);
    assert.equal(f.writes.length,0);
    assert.equal(f.timers.size,1);
  });
}

test('A mismatched save acknowledgment cannot bind a deletion to a different account or record',async t=>{
  const f=fixture(t),id='journal:pending';
  f.seed([entry(id)]);f.api.save=async()=>row(98,'journal:other',other);
  f.start();await tick();
  assert.equal(f.read().entries[0].remoteId,undefined);
  assert.equal(f.timers.size,1);
  assert.equal(f.calls.remove.length,0);
});

for(const [reason,raw] of [
  ['blank',''],['invalid structure','{"entries":{},"deleted":[]}'],
  ['damaged entry',JSON.stringify({entries:[entry('journal:valid'),null],deleted:[]})],
  ['damaged deletion',JSON.stringify({entries:[],deleted:[{id:'journal:old',remoteId:null}]})],
  ['missing v2 note',JSON.stringify({entries:[{...entry('journal:missing'),note:undefined}],deleted:[]})],
  ['duplicate client key',JSON.stringify({entries:[entry('journal:copy'),{...entry('journal:copy'),note:'Second note'}],deleted:[]})],
  ['conflicting remote delete',JSON.stringify({entries:[entry('journal:keep',55)],deleted:[{id:'journal:other',remoteId:'55'}]})],
]){
  test('Unreadable journal data cannot be overwritten by fallback contents: '+reason,async t=>{
    const f=fixture(t);f.values.set(key(),raw);
    f.values.set(key().replace('v2:','v1:'),JSON.stringify([entry('journal:legacy')]));
    f.start();await tick();
    assert.equal(f.values.get(key()),raw);
    assert.equal(f.writes.length,0);
    assert.equal(f.calls.read.length,0);
    assert.throws(()=>f.read());
  });
}

test('Legacy array migration preserves every character of an existing long memory',async t=>{
  const f=fixture(t),note='A'.repeat(1500)+' end';
  f.values.set(key().replace('v2:','v1:'),JSON.stringify([{...entry('journal:legacy'),note}]));
  f.start();await tick();
  assert.equal(f.read().entries[0].note.length,note.length);
  assert.equal(f.read().entries[0].remoteId,31);
});

test('A server key that conflicts with a pending delete cannot delete a different note',async t=>{
  const f=fixture(t);
  f.seed([],[{id:'journal:deleted',remoteId:60}]);
  const raw=f.values.get(key());
  f.api.list=async()=>[row('60','journal:different')];
  f.start();await tick();
  assert.equal(f.calls.remove.length,0);
  assert.equal(f.writes.length,0);
  assert.equal(f.values.get(key()),raw);
  assert.equal(f.timers.size,1);
});

test('A legacy title without a note retains its title and is still readable',t=>{
  const f=fixture(t);
  f.values.set(key().replace('v2:','v1:'),JSON.stringify([{id:'journal:first',title:'First title'}]));
  assert.equal(f.read().entries[0].title,'First title');
  assert.equal(f.read().entries[0].note,'');
  assert.equal(f.writes.length,0);
});

test('Sign-out during a pending save ignores the late reply and reuses the stored note on return',async t=>{
  const f=fixture(t),gate=Promise.withResolvers(),id='journal:outgoing';
  f.seed([entry(id)]);
  f.api.save=()=>gate.promise;
  const stop=f.start();await tick();stop();
  const stopOther=f.start(other);await tick();
  gate.resolve(row(35,id));await tick();
  assert.deepEqual(f.read(other).entries,[]);
  assert.equal(f.read().entries[0].remoteId,undefined);
  stopOther();
  f.api.list=async()=>[row(35,id)];
  f.start();await tick();
  assert.deepEqual(f.calls.save,[[owner,id]]);
  assert.equal(f.read().entries[0].remoteId,35);
});

test('A confirmation arriving after sign-out cannot erase the previous account’s saved notes',async t=>{
  const f=fixture(t),gate=Promise.withResolvers(),id='journal:confirmed';
  f.seed([entry(id,35)]);
  const raw=f.values.get(key());
  f.api.list=async user=>user===other?[row(45,'journal:theirs',other)]:f.calls.read.length===1?[]:gate.promise;
  const stop=f.start();await tick();
  assert.equal(f.calls.read.length,2);
  stop();f.start(other);await tick();
  gate.resolve([]);await tick();
  assert.equal(f.values.get(key()),raw);
  assert.equal(f.read(other).entries[0].remoteId,45);
  assert.deepEqual(f.writes,[key(other)]);
});

test('A note acknowledged by another tab while fetching is not deleted by a stale snapshot',async t=>{
  const f=fixture(t),gate=Promise.withResolvers(),id='journal:old';
  f.seed([entry(id)]);
  f.api.list=()=>gate.promise;
  f.start();
  f.seed([entry(id,57)]);
  gate.resolve([]);await tick();
  assert.equal(f.read().entries[0].remoteId,57);
  assert.equal(f.calls.save.length,0);
});

test('A second tab completing another queued write prevents a duplicate upload',async t=>{
  const f=fixture(t),gate=Promise.withResolvers(),a='journal:first',b='journal:second';
  f.seed([entry(a),entry(b)]);
  f.api.save=()=>gate.promise;
  f.start();await tick();
  assert.deepEqual(f.calls.save,[[owner,a]]);
  f.seed([entry(a),entry(b,38)]);
  gate.resolve(row(37,a));await tick();
  assert.deepEqual(f.calls.save,[[owner,a]]);
  assert.deepEqual(f.read().entries.map(x=>x.remoteId),[37,38]);
});

test('An interrupted remote deletion retries and recognizes an already removed row without resurrection',async t=>{
  const f=fixture(t),id='journal:remove';
  f.seed([],[{id}]);
  f.api.list=async()=>f.calls.read.length===1?[row(12,id)]:[];
  f.api.remove=async()=>{if(f.calls.remove.length===1)throw Error('Lost reply');throw Object.assign(Error('Gone'),{status:404});};
  f.start();await tick();
  assert.deepEqual(f.read(),{entries:[],deleted:[{id,remoteId:12}]});
  await f.retry();
  assert.deepEqual(f.read(),{entries:[],deleted:[{id}]});
  assert.deepEqual(f.calls.remove,[[owner,12],[owner,12]]);
  assert.equal(f.timers.size,0);
});

test('Refreshing one journal never needs to read another owner’s storage keys',t=>{
  const f=fixture(t);
  for(const name of [key(),key().replace('v2:','v1:'),null]){
    assert.equal(f.journal.isJournalStorageKey(name,owner),true);
  }
  for(const name of [key(other),key('guest'),'some-other-key']){
    assert.equal(f.journal.isJournalStorageKey(name,owner),false);
  }
});
