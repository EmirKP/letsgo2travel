import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
const owner='10000000-0000-4000-8000-000000000001', other='20000000-0000-4000-8000-000000000002';
const settle=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const plain=value=>JSON.parse(JSON.stringify(value));
class ApiError extends Error {constructor(code,status){super(code);this.code=code;this.status=status;}}
function server(){
 const rows=new Map(),calls=[];
 return {rows,calls,async request(url,options={}){
  const parsed=new URL(url),body=options.body;calls.push({url,options});
  if(parsed.pathname.endsWith('/account_collections')){
   const owner_id=parsed.searchParams.get('owner_id').slice(3),kind=parsed.searchParams.get('kind').slice(3);
   const row=rows.get(`${owner_id}:${kind}`);
   if(!row)return [];
   const columns=new Set(parsed.searchParams.get('select').split(','));
   return [{...(columns.has('owner_id')?{owner_id}:{}),...(columns.has('kind')?{kind}:{}),...plain(row)}];
  }
  if(parsed.pathname.endsWith('/save_account_collection')){const key=`${body.p_owner_id}:${body.p_kind}`,previous=rows.get(key);if((previous?.revision||0)!==body.p_expected_revision)throw new ApiError('40001',400);const next={revision:body.p_expected_revision+1,document:plain(body.p_document)};rows.set(key,next);return [plain(next)];}
  throw Error(`Unexpected ${url}`);
 }};
}
function device(shared=server(), {native=true,heldRegistration=false,request,values=new Map()}={}){
 const timers=new Map(),nativeEvents=new Map();let timerId=0,removed=0;
 const localStorage={get length(){return values.size;},key:index=>[...values.keys()][index]??null,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
 const window=new EventTarget(),document=new EventTarget();document.visibilityState='visible';Object.assign(window,{localStorage});
 const setTimeout=(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;},clearTimeout=id=>timers.delete(id);
 Object.assign(window,{setTimeout,clearTimeout});
 const registration=deferred(),listener={remove:async()=>{removed++;}};
 const imports={
  './api':{ApiError,requestJson:request||((...args)=>shared.request(...args))},
  './config':{config:{supabaseUrl:'https://fixture.invalid',supabaseAnonKey:'public'},isSupabaseConfigured:true},
  './i18n':{localeFromStorage:()=> 'en'},
  './capacitor':{isNativePlatform:()=>native,addPluginListener:async(_plugin,event,callback)=>{nativeEvents.set(event,callback);return heldRegistration?registration.promise:listener;}},
 };
 const cache=new Map();const context=vm.createContext({window,document,localStorage,Event,EventTarget,CustomEvent,Date,URL,URLSearchParams,Intl,console,crypto:globalThis.crypto,setTimeout,clearTimeout});
 const load=file=>{let full=path.resolve(file);if(!existsSync(full))full=['.ts','.json'].map(ext=>full+ext).find(existsSync)||full;if(cache.has(full))return cache.get(full).exports;const moduleRecord={exports:{}};cache.set(full,moduleRecord);if(full.endsWith('.json'))return moduleRecord.exports=JSON.parse(readFileSync(full,'utf8'));const output=ts.transpileModule(readFileSync(full,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;vm.runInContext(`(function(require,module,exports){${output}\n})`,context,{filename:full})(name=>Object.hasOwn(imports,name)?imports[name]:load(path.resolve(path.dirname(full),name)),moduleRecord,moduleRecord.exports);return moduleRecord.exports;};
 return {load,values,window,document,timers,registration,listener,nativeEvents,get removed(){return removed;},runTimers(){const pending=[...timers];timers.clear();pending.forEach(([,item])=>item.fn());},places:()=>load('mobile/src/lib/savedPlaces.ts'),events:()=>load('mobile/src/lib/storage.ts'),sync:()=>load('mobile/src/lib/accountCollectionSync.ts'),collections:()=>load('mobile/src/lib/accountCollections.ts')};
}
const place=(id,name=`Place ${id}`)=>({id:`node/${id}`,name,category:'museum',latitude:41,longitude:29,description:null,hours:null,free:null,accessible:null,website:null,representedCountry:null,sourceUrl:`https://www.openstreetmap.org/node/${id}`,fetchedAt:'2026-10-01T00:00:00.000Z'});
const event=id=>({id,title:`Event ${id}`,startsAt:'2026-12-01T12:00:00Z',updatedAt:'2026-10-01T00:00:00Z',status:'scheduled',city:'Istanbul'});

// Simulate the profile endpoint including its compare-and-swap predicate.
// Storage, profile parsing, local country IDs and the actual queue are real.
function profiles(initial=[]){
 const rows=new Map([[owner,initial],[other,['380']]]);
 const calls=[];
 return {rows,calls,patches:()=>calls.filter(call=>call.method==='PATCH'),
   async request(url,options){
     const parsed=new URL(url);
     assert.equal(parsed.pathname,'/rest/v1/profiles');
     const id=parsed.searchParams.get('id').slice(3);
     const method=options.method||'GET';
     const call={id,method,token:options.headers.Authorization,list:options.body?.wishlist_countries};
     calls.push(call);
     if(method==='PATCH'){
       const predicate=parsed.searchParams.get('wishlist_countries');
       assert.ok(predicate?.startsWith('eq.{'));
       if(JSON.stringify(rows.get(id))!=='['+predicate.slice(4,-1)+']')return [];
       rows.set(id,plain(call.list));
     }
     return [{id,wishlist_countries:plain(rows.get(id)),visited_countries:[]}];
   },
 };
}
function favorites(s=profiles(),options={}){
 const d=device(s,options);
 const api=d.load('mobile/src/lib/favoriteSync.ts');
 return {...d,api,server:s,
   toggle:(alpha3,saved=true,id=owner)=>d.events().toggleFavoriteDestination({alpha3,name:alpha3},id,saved),
   codes:(id=owner)=>Array.from(d.events().getFavoriteDestinations(id),row=>row.alpha3).sort(),
   edits:(id=owner)=>plain(d.events().readFavoriteEdits(id)),
   importPending:()=>d.events().savePendingGuestDataSync(owner,{routeIds:[],profile:true,revision:1,updatedAt:'2026-12-29T00:00:00Z'}),
 };
}

test('Favorites stop a late read before uploading after switching accounts',async()=>{
 const s=profiles(), hold=deferred(),notices=[];
 const d=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(rows[0].id===owner&&!options.method) await hold.promise;
   return rows;
 }});
 d.toggle('FRA');
 const stopA=d.api.startFavoriteSync(owner,'a',status=>notices.push(status));
 await settle();stopA();
 const stopB=d.api.startFavoriteSync(other,'b',status=>notices.push(status));
 hold.resolve();await settle();stopB();
 assert.equal(s.patches().length,0);
 assert.equal(d.edits().length,1);
 assert.deepEqual(d.codes(),['FRA']);
 assert.deepEqual(d.codes(other),[]);
 assert.deepEqual(notices,[]);
});

test('Favorites ignore a stale rejection after sign-out even for a direct screen save',async()=>{
 const s=profiles(), hold=deferred();
 const d=favorites(s,{request:async(url,options)=>{
   if(options.method==='PATCH'){await hold.promise;throw new ApiError('forbidden',403);}
   return s.request(url,options);
 }});
 const stop=d.api.startFavoriteSync(owner,'a',()=>{});
 await settle();
 d.toggle('FRA');
 const save=d.api.flushFavorites(owner,'a',[]);
 await settle();stop();
 hold.resolve();
 assert.equal(await save,'pending');
 assert.equal(d.edits().length,1);
 assert.deepEqual(d.codes(),['FRA']);
});

test('Favorites reject a different profile in the account read without leaking its countries to a PATCH',async()=>{
 const s=profiles(),d=favorites(s,{request:async(url,options)=>{
   if(!options.method)return [{id:other,wishlist_countries:['380'],visited_countries:[]}];
   return s.request(url,options);
 }});
 d.toggle('FRA');
 assert.equal(await d.api.flushFavorites(owner,'a'),'pending');
 assert.equal(s.patches().length,0);
 assert.equal(d.edits().length,1);
 assert.deepEqual(d.codes(),['FRA']);
});

test('Favorites reject a different profile on the write response even when the desired country is present',async()=>{
 const s=profiles(),d=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.method==='PATCH')rows[0].id=other;
   return rows;
 }});
 d.toggle('FRA');
 assert.equal(await d.api.flushFavorites(owner,'a'),'pending');
 assert.equal(d.edits().length,1);
 assert.deepEqual(d.codes(),['FRA']);
});

test('Favorites require a full confirmation that preserves unrelated and legacy countries',async()=>{
 const s=profiles(['276','legacy']);
 const d=favorites(s,{request:async(url,options)=>{
   if(options.method==='PATCH')return [{id:owner,wishlist_countries:['250'],visited_countries:[]}];
   return s.request(url,options);
 }});
 d.events().setFavoriteDestinations([{alpha3:'DEU',name:'Germany',createdAt:'2026-10-01'}],owner);
 d.toggle('FRA');
 assert.equal(await d.api.flushFavorites(owner,'a'),'pending');
 assert.equal(d.edits().length,1);
 assert.deepEqual(d.codes(),['DEU','FRA']);
});

test('Favorites read the newest desired states before uploading after a slow profile read',async()=>{
 const s=profiles(),hold=deferred();
 const d=favorites(s,{request:async(url,options)=>{
   const result=await s.request(url,options);
   if(!options.method)await hold.promise;
   return result;
 }});
 d.toggle('FRA');
 const first=d.api.flushFavorites(owner,'a');
 await settle();
 d.toggle('FRA',false);
 d.toggle('DEU');
 hold.resolve();await first;
 assert.deepEqual(s.rows.get(owner),['276']);
 assert.equal(s.patches().length,1);
 assert.equal(d.edits().length,0);
});

test('Favorites never roll back the second tab’s acknowledged countries when the first PATCH returns last',async()=>{
 const s=profiles(),hold=deferred();
 const a=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.method==='PATCH')await hold.promise;
   return rows;
 }});
 const b=favorites(s,{values:a.values});
 a.toggle('FRA');
 const first=a.api.flushFavorites(owner,'first');
 await settle();
 b.toggle('DEU');
 await b.api.flushFavorites(owner,'second');
 assert.deepEqual(b.codes(),['DEU','FRA']);
 hold.resolve();await first;
 assert.deepEqual(a.codes(),['DEU','FRA']);
 assert.deepEqual(a.edits(),[]);
 assert.equal(s.patches().length,2);
});

test('Favorites stop a delayed GET from restoring a country already removed in the other tab',async()=>{
 const s=profiles(),hold=deferred();
 const a=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(!options.method)await hold.promise;
   return rows;
 }});
 const b=favorites(s,{values:a.values});
 a.toggle('FRA');
 const first=a.api.flushFavorites(owner,'first');
 await settle();
 b.toggle('FRA',false);
 await b.api.flushFavorites(owner,'second');
 const count=s.patches().length;
 hold.resolve();await first;
 assert.deepEqual(a.codes(),[]);
 assert.deepEqual(s.rows.get(owner),[]);
 assert.equal(s.patches().length,count);
});

test('Favorites coalesce overlapping retries for one revision and allow a new attempt after reconnection',async()=>{
 const s=profiles();
 let attempts=0,offline=true;
 const d=favorites(s,{request:async(url,options)=>{
   attempts++;
   if(offline)throw new ApiError('temporary',503);
   return s.request(url,options);
 }});
 d.toggle('FRA');
 const results=await Promise.all(Array.from({length:12},()=>d.api.flushFavorites(owner,'a')));
 assert.ok(results.every(result=>result==='pending'));
 assert.equal(attempts,1);
 assert.equal(d.edits().length,1);
 offline=false;
 assert.deepEqual(plain(await d.api.flushFavorites(owner,'a')),{saved:['250']});
 assert.equal(attempts,3);
 assert.deepEqual(d.edits(),[]);
});

test('Favorites clean up all pending timers after an edit made during a failed upload',async()=>{
 const hold=deferred();
 const d=favorites(profiles(),{request:async()=>{await hold.promise;throw new ApiError('temporary',503);}});
 d.toggle('FRA');
 const stop=d.api.startFavoriteSync(owner,'a',()=>{});
 await settle();
 d.toggle('DEU');
 hold.resolve();await settle();
 stop();
 assert.equal(d.timers.size,0);
 assert.deepEqual(d.codes(),['DEU','FRA']);
});

test('Favorites wait if a guest import begins while the profile is being read',async()=>{
 const s=profiles(),hold=deferred();
 const d=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(!options.method)await hold.promise;
   return rows;
 }});
 d.toggle('FRA');
 const save=d.api.flushFavorites(owner,'a');
 await settle();
 assert.ok(d.importPending());
 hold.resolve();
 assert.equal(await save,'pending');
 assert.equal(s.patches().length,0);
 assert.equal(d.edits().length,1);
});

test('Favorites preserve a removal that an additive guest import might restore while the PATCH is in flight',async()=>{
 const s=profiles(['250']), hold=deferred();
 const d=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.method==='PATCH')await hold.promise;
   return rows;
 }});
 d.events().setFavoriteDestinations([{alpha3:'FRA',name:'France',createdAt:'2026-10-01'}],owner);
 d.toggle('FRA',false);
 const save=d.api.flushFavorites(owner,'a');
 await settle();
 assert.ok(d.importPending());
 hold.resolve();
 assert.equal(await save,'pending');
 assert.equal(d.edits()[0].saved,false);
 assert.deepEqual(d.codes(),[]);
});

test('Favorites never send a write under the previous token when the session is replaced',async()=>{
 const s=profiles(), hold=deferred();
 const d=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.headers.Authorization==='Bearer old'&&!options.method)await hold.promise;
   return rows;
 }});
 d.toggle('FRA');
 const stopOld=d.api.startFavoriteSync(owner,'old',()=>{});
 await settle();stopOld();
 const stopNew=d.api.startFavoriteSync(owner,'new',()=>{});
 hold.resolve();await settle();
 stopNew();
 assert.deepEqual(s.patches().map(call=>call.token),['Bearer new']);
 assert.deepEqual(d.codes(),['FRA']);
 assert.equal(d.edits().length,0);
});

test('Favorites preserve another tab’s confirmed favorite while a new edit for the first country is waiting',async()=>{
 const s=profiles(),hold=deferred();
 const a=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.method==='PATCH')await hold.promise;
   return rows;
 }});
 const b=favorites(s,{values:a.values});
 a.toggle('FRA');const first=a.api.flushFavorites(owner,'first');await settle();
 b.toggle('DEU');await b.api.flushFavorites(owner,'second');
 b.toggle('FRA',false);
 assert.deepEqual(b.codes(),['DEU']);
 hold.resolve();await first;
 assert.deepEqual(a.codes(),['DEU']);
 assert.equal(a.edits()[0].saved,false);
 await b.api.flushFavorites(owner,'second');
 assert.deepEqual(a.codes(),['DEU']);
 assert.equal(a.edits().length,0);
});

test('Favorites resume on a new session without waiting for a disconnected read to time out',async()=>{
 const s=profiles(),hold=deferred();
 const d=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.headers.Authorization==='Bearer old')await hold.promise;
   return rows;
 }});
 d.toggle('FRA');
 const old=d.api.startFavoriteSync(owner,'old',()=>{});await settle();old();
 const current=d.api.startFavoriteSync(owner,'new',()=>{});await settle();
 const savedBeforeRelease=s.patches().map(call=>call.token);
 hold.resolve();await settle();current();
 assert.deepEqual(savedBeforeRelease,['Bearer new']);
 assert.equal(d.edits().length,0);
 assert.deepEqual(d.codes(),['FRA']);
});

test('Favorites supersede a manual screen save started before the account listener loaded',async()=>{
 const s=profiles(),hold=deferred();
 const d=favorites(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.headers.Authorization==='Bearer old'&&!options.method)await hold.promise;
   return rows;
 }});
 d.toggle('FRA');
 const first=d.api.flushFavorites(owner,'old');await settle();
 const stop=d.api.startFavoriteSync(owner,'new',()=>{});await settle();
 const savedBeforeRelease=s.patches().map(call=>call.token);
 stop();d.toggle('DEU');
 hold.resolve();await first;
 assert.deepEqual(savedBeforeRelease,['Bearer new']);
 assert.deepEqual(s.patches().map(call=>call.token),['Bearer new']);
 assert.deepEqual(d.codes(),['DEU','FRA']);
 assert.deepEqual(d.edits().map(item=>item.alpha3),['DEU']);
});

test('Collections resume on a new session without waiting for an obsolete pending read',async()=>{
 const s=server(),hold=deferred();
 const d=device(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(options.headers.Authorization==='Bearer old')await hold.promise;
   return rows;
 }});
 d.events().toggleSavedTravelEvent(event('pending'),owner);
 const stop=d.sync().startAccountCollectionSync(owner,'old');await settle();stop();
 const current=d.sync().startAccountCollectionSync(owner,'new');await settle();
 const count=saveCount(s);
 hold.resolve();await settle();current();
 assert.equal(count,1);
 assert.equal(entry(d).pending.length,0);
 assert.deepEqual(ids(d),['pending']);
});

test('Collections share concurrent reads but never lose an edit made while a save is in flight',async()=>{
 const s=server(),hold=deferred();let held=false;
 const d=device(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(!held&&url.endsWith('/save_account_collection')){held=true;await hold.promise;}
   return rows;
 }});
 d.events().toggleSavedTravelEvent(event('one'),owner);
 const first=Array.from({length:12},()=>d.sync().syncAccountCollection(owner,'token','saved_events'));
 await settle();
 d.events().toggleSavedTravelEvent(event('two'),owner);
 const second=Array.from({length:12},()=>d.sync().syncAccountCollection(owner,'token','saved_events'));
 hold.resolve();await Promise.all([...first,...second]);
 assert.equal(readCount(s,'saved_events'),2);
 assert.equal(saveCount(s),2);
 assert.deepEqual(ids(d),['one','two']);
 assert.equal(entry(d).pending.length,0);
});

test('Collections preserve a queued edit when connectivity returns during a failed request',async()=>{
 const s=server(),hold=deferred();let interrupted=false;
 const d=device(s,{request:async(url,options)=>{
   if(!interrupted&&url.includes('eq.saved_events')){
     interrupted=true;await hold.promise;throw new Error('offline');
   }
   return s.request(url,options);
 }});
 const stop=d.sync().startAccountCollectionSync(owner,'token');await settle();
 d.events().toggleSavedTravelEvent(event('queued'),owner);
 d.window.dispatchEvent(new Event('online'));
 await tick(d,50);
 hold.resolve();await settle();
 await tick(d,0);
 assert.equal(entry(d).pending.length,0);
 assert.deepEqual(ids(d),['queued']);
 stop();assert.equal(d.timers.size,0);
});

const remoteEvents=(revision,...ids)=>({
 owner_id:owner,kind:'saved_events',revision,
 document:{items:Object.fromEntries(ids.map(id=>[id,event(id)])),dayIds:[]},
});
const saveCount=s=>s.calls.filter(({url})=>url.endsWith('/save_account_collection')).length;
const readCount=(s,kind)=>s.calls.filter(({url})=>new URL(url).searchParams.get('kind')==='eq.'+kind).length;
const entry=d=>d.collections().readCollection(owner,'saved_events');
const ids=d=>Object.keys(entry(d).document.items).sort();
const tick=async(d,delay)=>{
 const timer=[...d.timers].find(([,task])=>task.delay===delay);
 assert.ok(timer,'Expected a timer for '+delay+'ms');
 d.timers.delete(timer[0]);timer[1].fn();await settle();
};

test('Collections reject a blank or malformed response without treating it as an empty library',async()=>{
 let response,posts=0;
 const d=device(server(),{request:async(url)=>{if(url.endsWith('/save_account_collection'))posts++;return response;}});
 d.events().toggleSavedTravelEvent(event('local'),owner);
 await settle();
 const raw=[...d.values];
 for(response of ['',{},[null],[remoteEvents(1),remoteEvents(2)],[remoteEvents(0)]]){
   await assert.rejects(d.sync().syncAccountCollection(owner,'token','saved_events'));
   assert.equal(posts,0);
   assert.deepEqual([...d.values],raw);
 }
});

test('Collections reject the wrong owner or collection kind before applying an otherwise valid document',async()=>{
 const good=remoteEvents(2,'elsewhere');
 let response;
 const d=device(server(),{request:async()=>[response]});
 for(response of [{...good,owner_id:other},{...good,kind:'saved_places'},{revision:2,document:good.document}]){
   await assert.rejects(d.sync().syncAccountCollection(owner,'token','saved_events'));
   assert.deepEqual(ids(d),[]);
 }
});

test('Collections keep a known newer revision when a slow tab receives an old GET, including an empty replay',async()=>{
 let response=[remoteEvents(3,'latest')];
 const d=device(server(),{request:async()=>response});
 await d.sync().syncAccountCollection(owner,'token','saved_events');
 for(response of [[remoteEvents(1,'stale')],[],[remoteEvents(3,'changed-without-revision')]]){
   await assert.rejects(d.sync().syncAccountCollection(owner,'token','saved_events'));
   assert.deepEqual(ids(d),['latest']);
   assert.equal(entry(d).revision,3);
 }
});

test('Collections validate both revision and the acknowledged content before dropping a queued edit',async()=>{
 const s=server();
 let confirmation;
 const d=device(s,{request:async(url,options)=>url.endsWith('/save_account_collection')?confirmation:s.request(url,options)});
 d.events().toggleSavedTravelEvent(event('local'),owner);
 const original=entry(d).pending[0].id;
 for(confirmation of [[remoteEvents(1)],[remoteEvents(9,'local')],[remoteEvents(1,'local'),remoteEvents(1,'duplicate')],[remoteEvents(1,'unrelated')]]){
   await assert.rejects(d.sync().syncAccountCollection(owner,'token','saved_events'));
   assert.equal(entry(d).pending[0].id,original);
   assert.deepEqual(ids(d),['local']);
 }
});

test('Collections accept JSONB key reordering and avoid emitting unchanged sync events after reopen',async()=>{
 const s=server();
 const d=device(s,{request:async(url,options)=>{
   const rows=await s.request(url,options);
   if(rows[0]) for(const key of Object.keys(rows[0].document.items)){
     const item=rows[0].document.items[key];
     rows[0].document.items[key]=Object.fromEntries(Object.entries(item).reverse());
   }
   return rows;
 }});
 d.events().toggleSavedTravelEvent(event('local'),owner);
 let events=0;
 d.window.addEventListener(d.collections().COLLECTION_CHANGE,e=>{if(e.detail.fromSync)events++;});
 await d.sync().syncAccountCollection(owner,'token','saved_events');
 assert.equal(events,1);
 await d.sync().syncAccountCollection(owner,'token','saved_events');
 assert.equal(events,1);
 assert.equal(entry(d).pending.length,0);
 assert.equal(saveCount(s),1);
});

test('Collections do not overwrite newer changes made in another tab while waiting for the first save response',async()=>{
 const s=server(),hold=deferred();
 const a=device(s,{request:async(url,options)=>{
   const response=await s.request(url,options);
   if(url.endsWith('/save_account_collection'))await hold.promise;
   return response;
 }});
 const b=device(s,{values:a.values});
 a.events().toggleSavedTravelEvent(event('A'),owner);
 const pending=a.sync().syncAccountCollection(owner,'first','saved_events');
 await settle();
 b.events().toggleSavedTravelEvent(event('B'),owner);
 await b.sync().syncAccountCollection(owner,'second','saved_events');
 assert.deepEqual(ids(b),['A','B']);
 hold.resolve();await pending;
 assert.deepEqual(ids(a),['A','B']);
 assert.equal(entry(a).revision,2);
 assert.equal(entry(a).pending.length,0);
});

test('Collections acknowledge a confirmed retry after losing a POST response without sending a duplicate POST',async()=>{
 const s=server();let first=true;
 const d=device(s,{request:async(url,options)=>{
   const result=await s.request(url,options);
   if(first&&url.endsWith('/save_account_collection')){first=false;throw Error('lost after commit');}
   return result;
 }});
 d.events().toggleSavedTravelEvent(event('local'),owner);
 await assert.rejects(d.sync().syncAccountCollection(owner,'token','saved_events'));
 assert.equal(entry(d).pending.length,1);
 await d.sync().syncAccountCollection(owner,'token','saved_events');
 assert.deepEqual(ids(d),['local']);
 assert.equal(entry(d).pending.length,0);
 assert.equal(saveCount(s),1);
});

test('Collections batch rapid edits and never fetch events merely because a place note changed',async()=>{
 const s=server(),d=device(s);
 const stop=d.sync().startAccountCollectionSync(owner,'token');
 await settle();
 assert.equal(readCount(s,'saved_events'),1);
 d.places().saveTravelPlace(place(1),owner);
 for(let i=0;i<10;i++)d.places().updateTravelPlaceNote('node/1','note '+i,owner);
 await settle();d.runTimers();await settle();
 assert.equal(d.places().readSavedPlaces(owner).items[0].note,'note 9');
 assert.equal(readCount(s,'saved_events'),1);
 assert.equal(readCount(s,'saved_places'),2);
 assert.equal(saveCount(s),1);
 stop();assert.equal(d.timers.size,0);
});

test('Collections retry only the failed kind and immediately process edits in the other library',async()=>{
 const s=server();let fail=true;
 const d=device(s,{request:async(url,options)=>{
   const result=await s.request(url,options);
   if(fail&&url.includes('eq.saved_events')){fail=false;throw Error('unavailable');}
   return result;
 }});
 const stop=d.sync().startAccountCollectionSync(owner,'token');
 await settle();
 d.places().saveTravelPlace(place(1),owner);
 await settle();
 assert.equal(saveCount(s),1);
 assert.equal(readCount(s,'saved_events'),1);
 await tick(d,5000);
 assert.equal(readCount(s,'saved_events'),2);
 assert.equal(readCount(s,'saved_places'),2);
 stop();assert.equal(d.timers.size,0);
});

test('Collections resume event uploads while an unrelated place request remains unresolved',async()=>{
 const s=server(),hold=deferred();
 const d=device(s,{request:async(url,options)=>{
   if(url.includes('eq.saved_places'))await hold.promise;
   return s.request(url,options);
 }});
 const stop=d.sync().startAccountCollectionSync(owner,'token');
 await settle();
 d.events().toggleSavedTravelEvent(event('fast'),owner);
 await settle();
 assert.equal(entry(d).pending.length,0);
 assert.equal(saveCount(s),1);
 stop();hold.resolve();await settle();
 assert.equal(d.timers.size,0);
});

test('Native resume works with stale hidden visibility and coalesces adjacent browser events',async()=>{
 const d=device();let reads=0;const stop=d.load('mobile/src/lib/accountResume.ts').onAccountResume(()=>reads++);await settle();
 d.document.visibilityState='hidden';d.nativeEvents.get('appStateChange')({isActive:false});assert.equal(d.timers.size,0);
 d.nativeEvents.get('appStateChange')({isActive:true});d.document.visibilityState='visible';d.document.dispatchEvent(new Event('visibilitychange'));d.window.dispatchEvent(new Event('online'));assert.equal(d.timers.size,1);
 d.runTimers();assert.equal(reads,1);stop();assert.equal(d.removed,1);
});
test('Logout cancels queued foreground refresh and removes late native registration',async()=>{
 const d=device(server(),{heldRegistration:true});let reads=0;const stop=d.load('mobile/src/lib/accountResume.ts').onAccountResume(()=>reads++);
 d.nativeEvents.get('appStateChange')({isActive:true});stop();d.registration.resolve(d.listener);await settle();d.runTimers();assert.equal(reads,0);assert.equal(d.removed,1);
});
test('Old unscoped places remain guest-only; each signed-in account has isolated bookmarks and notes',()=>{
 const d=device(),p=d.places();p.saveTravelPlace(place(1));assert.equal(p.readSavedPlaces().items.length,1);assert.equal(p.readSavedPlaces(owner).items.length,0);
 p.saveTravelPlace(place(2),owner);p.updateTravelPlaceNote('node/2','Private note',owner);assert.equal(p.readSavedPlaces(other).items.length,0);assert.equal(p.readSavedPlaces().items[0].place.id,'node/1');
 assert.equal(p.readSavedPlaces(owner).items[0].note,'Private note');
});
test('Android and iOS merge offline saves, notes and day ordering, then propagate deletion without resurrection',async()=>{
 const s=server(),a=device(s),b=device(s);a.places().saveTravelPlace(place(1),owner);b.places().saveTravelPlace(place(2),owner);
 await a.sync().syncAccountCollection(owner,'token','saved_places');await b.sync().syncAccountCollection(owner,'token','saved_places');await a.sync().syncAccountCollection(owner,'token','saved_places');
 assert.equal(a.places().readSavedPlaces(owner).items.length,2);a.places().setTravelDayStop('node/1',true,owner);a.places().setTravelDayStop('node/2',true,owner);a.places().moveTravelDayStop('node/2',-1,owner);
 await a.sync().syncAccountCollection(owner,'token','saved_places');await b.sync().syncAccountCollection(owner,'token','saved_places');assert.deepEqual(plain(b.places().readSavedPlaces(owner).dayIds),['node/2','node/1']);
 b.places().updateTravelPlaceNote('node/1','Offline stale edit',owner);a.places().deleteTravelPlace('node/1',owner);await a.sync().syncAccountCollection(owner,'token','saved_places');await b.sync().syncAccountCollection(owner,'token','saved_places');
 assert.equal(b.places().readSavedPlaces(owner).items.some(x=>x.place.id==='node/1'),false);assert.deepEqual(plain(b.places().readSavedPlaces(owner).dayIds),['node/2']);
 b.places().saveTravelPlace(place(1),owner);await b.sync().syncAccountCollection(owner,'token','saved_places');assert.equal(Object.keys(s.rows.get(`${owner}:saved_places`).document.items).length,2,'an explicit new save is allowed');
});
test('Legacy events migrate only from the exact owner and removal syncs to the other device',async()=>{
 const s=server(),a=device(s),b=device(s);a.values.set(`l2t.mobile.saved-events.v1.user-${owner}`,JSON.stringify([event('event-1')]));a.values.set('l2t.mobile.saved-events.v1.guest',JSON.stringify([event('guest-1')]));
 await a.sync().syncAccountCollection(owner,'token','saved_events');await b.sync().syncAccountCollection(owner,'token','saved_events');assert.deepEqual(plain(b.events().getSavedTravelEvents(owner).map(x=>x.id)),['event-1']);
 assert.equal(a.events().getSavedTravelEvents(other).length,0);assert.equal(a.events().getSavedTravelEvents().length,1);
 b.events().removeSavedTravelEvent('event-1',owner);await b.sync().syncAccountCollection(owner,'token','saved_events');await a.sync().syncAccountCollection(owner,'token','saved_events');assert.equal(a.events().getSavedTravelEvents(owner).length,0);
});
test('A revision conflict rebases only pending changes and never loops indefinitely',async()=>{
 const s=server();let conflict=true;const d=device(s,{request:async(url,options)=>{if(url.endsWith('/save_account_collection')&&conflict){conflict=false;s.rows.set(`${owner}:saved_events`,{revision:1,document:{items:{'event-remote':event('event-remote')},dayIds:[]}});throw new ApiError('40001',400);}return s.request(url,options);}});
 d.events().toggleSavedTravelEvent(event('event-local'),owner);await d.sync().syncAccountCollection(owner,'token','saved_events');assert.equal(d.events().getSavedTravelEvents(owner).length,2);
 let failures=0;const bad=device(server(),{request:async(url)=>{if(url.endsWith('/save_account_collection')){failures++;throw new ApiError('40001',400);}return [];}});bad.events().toggleSavedTravelEvent(event('pending'),owner);await assert.rejects(bad.sync().syncAccountCollection(owner,'token','saved_events'));assert.equal(failures,4);assert.equal(bad.collections().readCollection(owner,'saved_events').pending.length,1);
});
test('An edit made during an upload stays queued and cannot be accidentally acknowledged',async()=>{
 const s=server(),hold=deferred();const d=device(s,{request:async(url,options)=>{const result=await s.request(url,options);if(url.endsWith('/save_account_collection'))await hold.promise;return result;}});
 d.places().saveTravelPlace(place(1),owner);const pending=d.sync().syncAccountCollection(owner,'token','saved_places');await settle();d.places().updateTravelPlaceNote('node/1','Typed while syncing',owner);hold.resolve();await pending;
 assert.equal(d.places().readSavedPlaces(owner).items[0].note,'Typed while syncing');assert.equal(d.collections().readCollection(owner,'saved_places').pending.length,1);
});
test('A late response after logout cannot change the account cache',async()=>{
 const s=server(),hold=deferred();let active=true;const d=device(s,{request:async()=>hold.promise});d.events().toggleSavedTravelEvent(event('pending'),owner);const before=[...d.values];const pending=d.sync().syncAccountCollection(owner,'token','saved_events',()=>active);await settle();active=false;hold.resolve([{revision:1,document:{items:{'other':event('other')},dayIds:[]}}]);await pending;assert.deepEqual([...d.values],before);
});
test('Unreadable local queues and failed writes preserve earlier data and do not upload an empty collection',async()=>{
 const s=server(),d=device(s);const key=d.collections().collectionKey(owner,'saved_places');d.values.set(key,'{broken');await assert.rejects(d.sync().syncAccountCollection(owner,'token','saved_places'));assert.equal(d.values.get(key),'{broken');assert.equal(s.calls.length,0);
});
const tripRow=(id,createdAt='2026-10-01T00:00:00Z')=>({id,user_id:owner,title:`Plan ${id}`,destination:'Rome',created_at:createdAt,trip_data:{mobile_kind:'route_plan',client_key:`saved-plan-${id}`,saved_at:'2026-10-01T00:00:00Z',input:{},plan:{routes:[{name:'Rome',country:'Italy'}]}}});
// Model the database predicates independently of page sizes. Offset requests
// deliberately retain their real shifting-page behavior for the regression.
function tripPage(rows,query){
 const cursor=query.get('or');let remaining=rows;
 if(cursor?.includes('created_at.is.null')){
  const match=/^\(and\(created_at\.is\.null,id\.lt\.(-?\d+)\),created_at\.not\.is\.null\)$/.exec(cursor);assert.ok(match,`Unsupported cursor ${cursor}`);
  remaining=rows.filter(row=>row.created_at!==null||BigInt(row.id)<BigInt(match[1]));
 }else if(cursor){
  const match=/^\(created_at\.lt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.lt\.(-?\d+)\)\)$/.exec(cursor);assert.ok(match,`Unsupported cursor ${cursor}`);assert.equal(match[1],match[2]);
  remaining=rows.filter(row=>row.created_at!==null&&(row.created_at<match[1]||row.created_at===match[1]&&BigInt(row.id)<BigInt(match[3])));
 }
 const offset=Number(query.get('offset')||0);return plain(remaining.slice(offset,offset+100));
}

test('A mixed account or malformed trip page cannot be shown directly in Plans or interpreted as a deletion',async()=>{
 for (const bad of [{...tripRow(1),user_id:other},{...tripRow(1),user_id:null},{...tripRow(1),id:null}]){
  const d=device(server(),{request:async()=>[tripRow(2),bad]});
  await assert.rejects(d.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan'),error=>error.status===503);
 }
});
test('A blank native response never means all saved trips were deleted',async()=>{
 const broken=device(server(),{request:async()=>''});
 await assert.rejects(broken.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan'),error=>error.status===503);
 const empty=device(server(),{request:async()=>[]});
 assert.equal((await empty.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan')).length,0);
});
test('Even short trip pages reject rounded or empty IDs before combining rows',async()=>{
 for(const id of [Number.MAX_SAFE_INTEGER+1,'','  ']){
  const d=device(server(),{request:async()=>[{...tripRow(1),id},{...tripRow(2),id}]});
  await assert.rejects(d.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan'),error=>error.status===503);
 }
});
test('Saved-route pagination uses timestamp and ID cursors across timestamp ties and new inserts',async()=>{
 const calls=[],rows=Array.from({length:101},(_,index)=>tripRow(101-index));
 const d=device(server(),{request:async url=>{const query=new URL(url).searchParams;calls.push(query);const page=tripPage(rows,query);if(calls.length===1)rows.unshift(tripRow(102));return page;}});
 const result=await d.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan');assert.deepEqual(plain(result.map(row=>row.id)),Array.from({length:101},(_,index)=>101-index));assert.equal(calls.length,2);
 assert.ok(calls.every(query=>query.get('order')==='created_at.desc.nullsfirst,id.desc'&&query.get('user_id')===`eq.${owner}`&&!query.has('offset')));
 assert.equal(calls[1].get('or'),'(created_at.lt."2026-10-01T00:00:00Z",and(created_at.eq."2026-10-01T00:00:00Z",id.lt.2))');
});

test('A deletion between route pages never tombstones or deletes the route shifted across the page boundary',async()=>{
 const rows=Array.from({length:101},(_,index)=>tripRow(101-index));let reads=0;const deleted=[];
 const d=device(server(),{request:async(url,options={})=>{
  const query=new URL(url).searchParams;
  if(options.method==='DELETE'){const id=Number(query.get('id').slice(3));deleted.push(id);const index=rows.findIndex(row=>row.id===id);return index<0?[]:rows.splice(index,1);}
  const page=tripPage(rows,query);if(++reads===1)rows.shift();return page;
 }});
 const box=d.load('mobile/src/lib/routeOutbox.ts'),sync=d.load('mobile/src/lib/routeSync.ts');
 box.writeRouteOutbox(owner,Object.fromEntries(rows.map(row=>[row.trip_data.client_key,{kind:'save',revision:`ack-${row.id}`,pending:false,route:{id:row.trip_data.client_key,createdAt:row.created_at,input:{},plan:row.trip_data.plan}}])),true);
 await sync.syncSavedRoutes(owner,'token');
 assert.equal(box.readRouteOutbox(owner)['saved-plan-1'].kind,'save','the skipped boundary route must remain a saved route');
 await sync.syncSavedRoutes(owner,'token');
 assert.equal(rows.some(row=>row.id===1),true,'a later reconciliation must preserve the real server record');assert.deepEqual(deleted,[]);
 assert.equal(d.events().getSavedRoutePlans(owner).length,100,'only the route actually removed on the other device should disappear');
});

test('Route cursors preserve nullable legacy timestamps, microseconds and string BIGINT IDs',async()=>{
 const timestamp='2026-10-01T00:00:00.123456+00:00',calls=[];
 const rows=Array.from({length:203},(_,index)=>tripRow(String(9007199254741200n-BigInt(index)),index<101?null:index<202?timestamp:'2026-10-01T00:00:00.123455+00:00'));
 const d=device(server(),{request:async url=>{const query=new URL(url).searchParams;calls.push(query);return tripPage(rows,query);}});
 const result=await d.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan');assert.deepEqual(plain(result.map(row=>row.id)),rows.map(row=>row.id));assert.equal(calls.length,3);
 assert.equal(calls[1].get('or'),'(and(created_at.is.null,id.lt.9007199254741101),created_at.not.is.null)');
 assert.equal(calls[2].get('or'),`(created_at.lt."${timestamp}",and(created_at.eq."${timestamp}",id.lt.9007199254741001))`);
});

test('An unreadable route page cursor fails before a partial account list can be reconciled',async()=>{
 for(const invalid of [{id:Number.MAX_SAFE_INTEGER+1},{created_at:'not-a-timestamp'}]){
  let calls=0;const rows=Array.from({length:100},(_,index)=>tripRow(100-index));Object.assign(rows[99],invalid);
  const d=device(server(),{request:async()=>{calls++;return rows;}});
  await assert.rejects(d.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan'),error=>error.status===503);assert.equal(calls,1);
 }
});
test('A server repeating the same route page fails instead of deleting uncaptured account items or fetching forever',async()=>{
 let calls=0;const rows=Array.from({length:100},(_,id)=>({id,user_id:owner,trip_data:{mobile_kind:'route_plan'},created_at:'2026-10-01T00:00:00Z'}));const d=device(server(),{request:async()=>{calls++;return rows;}});
 await assert.rejects(d.load('mobile/src/lib/supabaseData.ts').listUserTrips(owner,'token','route_plan'),error=>error.status===503);assert.equal(calls,2);
});
