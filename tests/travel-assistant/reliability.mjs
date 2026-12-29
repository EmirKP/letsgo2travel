import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from '../fixtures/real-locale-modules.mjs';
const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {normalizeOfflineMap, validateOfflinePack, offlineMapQuery} = require('../../lib/travel-assistant/offline-map.ts');
const {transitDirectionsUrl} = require('../../lib/travel-assistant/transit.ts');
const {createPlacesLoader} = require('../../lib/travel-assistant/responses.ts');
const center = {latitude:41.01,longitude:28.98};
const raw = {elements:[{type:'way',id:1,tags:{highway:'residential',name:'Street'},geometry:[{lat:41.01,lon:28.98},{lat:41.011,lon:28.981}]},{type:'way',id:2,tags:{amenity:'hospital',name:'Hospital'},geometry:[{lat:41.01,lon:28.98},{lat:41.011,lon:28.981}]}]};
function moduleFrom(path,imports={},globals={}) {
  const source = ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const loaded={exports:{}};
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`,{Date,URL,URLSearchParams,Response,Request,Buffer,AbortSignal,TextDecoder,...globals})(name=>imports[name]||realLocaleModule(name),loaded,loaded.exports);
  return loaded.exports;
}

async function providerFixture({preferFallback=false}={}){
  const state={now:100000,calls:[],timeouts:[],logs:[]};let reply;
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {
    process:{env:{}},Date:class extends Date {static now(){return state.now;}},
    console:{warn:(...args)=>state.logs.push(args)},
    AbortSignal:{timeout:ms=>{state.timeouts.push(ms);return {timeoutMs:ms};}},
    fetch:async(url,options)=>{
      state.calls.push(url.hostname);
      if(reply)return reply(url,options.signal.timeoutMs,state);
      if(url.hostname==='maps.mail.ru'){state.now+=500;return new Response('',{status:503});}
      state.now+=18500;return Response.json({elements:[{id:7}]});
    },
  });
  if(preferFallback){
    assert.equal((await provider.queryOverpass('[timeout:12];warm bounded query')).elements[0].id,7);
    assert.deepEqual(state.timeouts,[21000,25500],'An early primary failure leaves the remaining shared budget to establish a healthy fallback');
    state.now+=61000;state.calls.length=0;state.timeouts.length=0;state.logs.length=0;
  }
  return {provider,state,setReply:fn=>{reply=fn;}};
}

test('A healthy fallback stays preferred after cooldown and receives the same bounded first-attempt window',async()=>{
  const {provider,state,setReply}=await providerFixture({preferFallback:true});
  setReply(async(_url,budget,clock)=>{assert.ok(budget>=18500);clock.now+=18500;return Response.json({elements:[{id:8}]});});
  const start=state.now;
  assert.equal((await provider.queryOverpass('[timeout:12];another bounded query')).elements[0].id,8);
  assert.deepEqual(state.calls,['overpass.private.coffee']);assert.deepEqual(state.timeouts,[21000]);
  assert.equal(state.now-start,18500);assert.ok(state.timeouts[0]<=21000,'At least five seconds remain for another public provider');
});

test('Cold or preferred providers reserve sequential failover without exceeding a short caller budget or the 26s ceiling',async()=>{
  for(const preferFallback of [false,true])for(const [budget,expected] of [[5000,[2500,2500]],[10000,[5000,5000]],[26000,[21000,5000]],[90000,[21000,5000]]]){
    const {provider,state,setReply}=await providerFixture({preferFallback});
    const first=preferFallback?'overpass.private.coffee':'maps.mail.ru',second=preferFallback?'maps.mail.ru':'overpass.private.coffee';
    setReply(async(url,timeout,clock)=>{
      if(url.hostname===first){clock.now+=timeout;throw Error('network timeout');}
      return Response.json({elements:[{id:9}]});
    });
    const start=state.now;
    assert.equal((await provider.queryOverpass('[timeout:12];bounded query',budget)).elements[0].id,9);
    assert.deepEqual(state.calls,[first,second]);assert.deepEqual(state.timeouts,expected);
    assert.equal(state.timeouts.reduce((sum,value)=>sum+value,0),Math.min(budget,26000));
    assert.ok(state.now-start<=Math.min(budget,26000));
  }
});

test('The longer preferred-provider window never bypasses terminal denials or memory guards, or exposes partial results',async()=>{
  for(const failure of [
    {body:null,status:429,code:'http-429',message:/declined/},
    {body:{elements:[{id:999}],remark:'runtime error: The server is probably too busy. Rate limit exceeded.'},code:'runtime-declined',message:/declined/},
    {body:{elements:[{id:999}],remark:'runtime error: Query ran out of memory in recurse.'},code:'runtime-memory',message:/resource budget/},
    {body:{elements:[{id:999}],remark:'runtime error: Query timed out: memory limit exceeded.'},code:'runtime-memory',message:/resource budget/},
  ]){
    const {provider,state,setReply}=await providerFixture({preferFallback:true});
    setReply(async(_url,_budget,clock)=>{clock.now+=500;return failure.body?Response.json(failure.body):new Response('',{status:failure.status});});
    await assert.rejects(provider.queryOverpass('[timeout:12];private coordinates 41.12345,28.12345'),failure.message);
    await assert.rejects(provider.queryOverpass('retry'),/busy/);
    assert.deepEqual(state.calls,['overpass.private.coffee']);assert.deepEqual(state.timeouts,[21000]);
    assert.equal(state.logs.length,1);assert.equal(state.logs[0][1].code,failure.code);
    assert.doesNotMatch(JSON.stringify(state.logs),/41\.12345|28\.12345|private coordinates|timeout:12/);
  }
});

test('Map outages fail over once within one time budget and avoid the failed host for the next request',async()=>{
  const calls=[],timeouts=[]; let now=100000;
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {
    process:{env:{}}, Date:class extends Date {static now(){return now;}},
    AbortSignal:{timeout:milliseconds=>{timeouts.push(milliseconds);return undefined;}},
    fetch:async(url,options)=>{
      calls.push({host:url.hostname,query:options.body.get('data')});
      if(url.hostname==='maps.mail.ru'){now+=21000;throw new Error('network timeout');}
      return Response.json({elements:[{type:'node',id:123}]});
    },
  });
  const first=await provider.queryOverpass('bounded query');
  assert.equal(first.elements[0].id,123);
  assert.deepEqual(timeouts,[21000,5000]);
  assert.deepEqual(calls.map(call=>call.host),['maps.mail.ru','overpass.private.coffee']);
  assert.ok(calls.every(call=>call.query==='bounded query'));
  await provider.queryOverpass('another bounded query');
  assert.equal(calls.length,3); assert.equal(calls[2].host,'overpass.private.coffee');
});

test('A cold first mail.ru request can complete in 18.5 seconds without historical measurements or an unnecessary fallback',async()=>{
  let now=100000;const calls=[],timeouts=[];
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {
    process:{env:{}},Date:class extends Date {static now(){return now;}},
    AbortSignal:{timeout:ms=>{timeouts.push(ms);return undefined;}},
    fetch:async url=>{calls.push(url.hostname);const budget=timeouts.at(-1);if(budget<18500){now+=budget;throw Error('network timeout');}now+=18500;return Response.json({elements:[{type:'node',id:5}]});},
  });
  assert.equal((await provider.queryOverpass('[out:json][timeout:12];bounded query')).elements[0].id,5);
  assert.deepEqual(calls,['maps.mail.ru']);assert.deepEqual(timeouts,[21000]);assert.equal(now,118500);
});

test('Offline query budget and short caller deadlines preserve one bounded sequential failover budget',async()=>{
  for(const [query,budget,expected] of [['[out:json][timeout:18];bounded offline query',26000,[21000,5000]],['[timeout:12];bounded query',5000,[2500,2500]]]){
    let now=100000;const timeouts=[];
    const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {
      process:{env:{}},Date:class extends Date {static now(){return now;}},
      AbortSignal:{timeout:ms=>{timeouts.push(ms);return undefined;}},
      fetch:async()=>{if(timeouts.length===1){now+=timeouts[0];throw new Error('network timeout');}return Response.json({elements:[]});},
    });
    await provider.queryOverpass(query,budget);assert.deepEqual(timeouts,expected);
    assert.equal(timeouts.reduce((a,b)=>a+b,0),budget);
  }
});

test('HTTP 200 runtime overloads fail over once and never expose their partial elements as success',async()=>{
  for(const remark of ['runtime error: Query timed out in "query" at line 1 after 12 seconds.','runtime error: open64: Dispatcher_Client::request_read: The server is probably too busy to handle your request.']){
    let calls=0;
    const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},fetch:async()=>++calls===1?Response.json({elements:[{id:999}],remark}):Response.json({elements:[{id:123}]})});
    assert.equal((await provider.queryOverpass('bounded query')).elements[0].id,123);assert.equal(calls,2);
  }
});

test('HTTP 200 rate/quota denials cannot masquerade as retryable runtime overloads',async()=>{
  let calls=0;
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},fetch:async()=>{calls++;return Response.json({elements:[],remark:'runtime error: The server is probably too busy. Rate limit exceeded.'});}});
  await assert.rejects(provider.queryOverpass('query'),/declined/);
  await assert.rejects(provider.queryOverpass('query'),/busy/);assert.equal(calls,1);
});

test('Configured provider runtime overload stays on the configured host',async()=>{
  const calls=[];
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{TRAVEL_OVERPASS_URL:'https://maps.example.test/interpreter'}},fetch:async url=>{calls.push(url.hostname);return Response.json({elements:[],remark:'runtime error: Query timed out in query after 12 seconds.'});}});
  await assert.rejects(provider.queryOverpass('query'),/runtime unavailable/);assert.deepEqual(calls,['maps.example.test']);
});

test('Oversized map bodies remain rejected even when response cancellation fails',async()=>{
  let calls=0,cancelled=0;
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},fetch:async()=>{calls++;return new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array(4000001));},cancel(){cancelled++;return Promise.reject(new Error('cancel failure'));}}));}});
  const query=require('../../lib/travel-assistant/places.ts').overpassQuery(center,'needs');
  assert.match(query,/\[maxsize:67108864\]/);
  await assert.rejects(provider.queryOverpass(query),/too large/);assert.equal(calls,1);assert.equal(cancelled,1);
});

test('Longer provider budgets do not expand the shared worker request limit',async()=>{
  let calls=0;
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},Date:class extends Date {static now(){return 100000;}},fetch:async()=>{calls++;return Response.json({elements:[]});}});
  for(let i=0;i<12;i++)await provider.queryOverpass('bounded query');
  await assert.rejects(provider.queryOverpass('query'),/busy/);assert.equal(calls,12);
});
test('Map provider denials and rate limits pause requests without hopping to another host',async()=>{
  for(const status of [400,403,406,429]){
    let calls=0;
    const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},fetch:async()=>{calls++;return new Response('',{status});}});
    await assert.rejects(()=>provider.queryOverpass('query'),/declined/);
    await assert.rejects(()=>provider.queryOverpass('query'),/busy/);
    assert.equal(calls,1);
  }
});
test('Map server errors use the second service but custom providers remain exclusive',async()=>{
  const calls=[]; let cancelled=0;
  const fallback=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},fetch:async url=>{calls.push(url.hostname);return calls.length===1?new Response(new ReadableStream({cancel(){cancelled++;}}),{status:503}):Response.json({elements:[]});}});
  assert.equal((await fallback.queryOverpass('query')).elements.length,0);assert.equal(calls.length,2);assert.equal(cancelled,1);
  const customCalls=[];
  const custom=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{TRAVEL_OVERPASS_URL:'https://maps.example.test/interpreter'}},fetch:async url=>{customCalls.push(url.hostname);throw new Error('unreachable');}});
  await assert.rejects(()=>custom.queryOverpass('private configured query'),/unreachable/);
  assert.deepEqual(customCalls,['maps.example.test']);
});
test('Two failed map providers stop, and partial or malformed data never becomes an empty success',async()=>{
  let calls=0;
  const failed=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},fetch:async()=>{calls++;throw new Error('network unavailable');}});
  await assert.rejects(()=>failed.queryOverpass('query'));await assert.rejects(()=>failed.queryOverpass('query'));
  assert.equal(calls,2);
  for(const body of [null,{elements:[],remark:'timeout'},{}]){
    let reads=0;
    const partial=moduleFrom('lib/travel-assistant/overpass.ts',{}, {process:{env:{}},fetch:async()=>{reads++;return Response.json(body);}});
    await assert.rejects(()=>partial.queryOverpass('query'),/Incomplete/);assert.equal(reads,1);
  }
});
test('Building outlines become offline hospital points and unsafe cached fields are rejected',()=>{
  const pack=normalizeOfflineMap(raw,center);
  assert.equal(pack.places.length,1); assert.equal(pack.places[0].category,'hospital'); assert.ok(validateOfflinePack(pack));
  for (const changed of [{website:'javascript:alert(1)'},{category:'injected'},{fetchedAt:'2020-01-01'},{sourceUrl:'https://www.openstreetmap.org/node/999'}])
    assert.equal(validateOfflinePack({...pack,places:[{...pack.places[0],...changed}]}),null);
  assert.equal(validateOfflinePack({...pack,places:[pack.places[0],pack.places[0]]}),null);
  assert.equal(validateOfflinePack({...pack,roads:[null]}),null);
  const busyArea={elements:[raw.elements[0],...Array.from({length:60},(_,i)=>({...raw.elements[1],id:i+2}))]};
  const limited=normalizeOfflineMap(busyArea,center);
  assert.equal(limited.places.length,50);assert.equal(limited.limited,true);
});
test('Damaged stored packs cannot be overwritten or silently deleted by subsequent operations',()=>{
  let stored='{damaged'; let writes=0;
  const storage=moduleFrom('mobile/src/lib/offlineMaps.ts',{'../../../lib/travel-assistant/offline-map':{validateOfflinePack}},{Blob,localStorage:{getItem:()=>stored,setItem:(_,v)=>{stored=v;writes++;},removeItem:()=>{stored=null;writes++;}}});
  assert.equal(storage.hasUnreadableOfflineMaps(),true);
  assert.throws(()=>storage.saveOfflineMap(normalizeOfflineMap(raw,center)),/corrupt/);
  assert.throws(()=>storage.deleteOfflineMap('41.01:28.98'),/corrupt/);
  assert.equal(writes,0); assert.equal(stored,'{damaged');
  storage.resetOfflineMaps();
  assert.equal(writes,1);assert.equal(storage.hasUnreadableOfflineMaps(),false);
  storage.saveOfflineMap(normalizeOfflineMap(raw,center));
  assert.equal(storage.readOfflineMaps().length,1);
});

test('Late older offline packs preserve newer same-area data without writes, while newer updates remain atomic',()=>{
  let stored=null, writes=0, quota=false;
  const storage=moduleFrom('mobile/src/lib/offlineMaps.ts',{'../../../lib/travel-assistant/offline-map':{validateOfflinePack}},{Blob,localStorage:{
    getItem:()=>stored,
    setItem:(_,value)=>{if(quota)throw new Error('quota');stored=value;writes++;},
  }});
  const now=Date.now();
  const older={...normalizeOfflineMap({elements:[raw.elements[0]]},center,new Date(now-7200000)),stale:true};
  const current=normalizeOfflineMap(raw,center,new Date(now-3600000));
  const newer=normalizeOfflineMap({...raw,elements:[raw.elements[0],{...raw.elements[1],tags:{amenity:'hospital',name:'Updated hospital'}}]},center,new Date(now));
  storage.saveOfflineMap(current);
  storage.saveOfflineMap(normalizeOfflineMap(raw,{...center,latitude:41.02}));
  storage.saveOfflineMap(normalizeOfflineMap(raw,{...center,longitude:28.99}));
  const before=stored, beforeWrites=writes;
  quota=true;
  const retained=storage.saveOfflineMap(older).find(pack=>pack.id===current.id);
  assert.equal(retained.downloadedAt,current.downloadedAt);
  assert.equal(retained.places[0].name,'Hospital');
  assert.equal(retained.stale,undefined);
  assert.equal(stored,before);assert.equal(writes,beforeWrites);
  assert.throws(()=>storage.saveOfflineMap(newer),/quota/);
  assert.equal(stored,before);assert.equal(writes,beforeWrites);
  quota=false;
  const updated=storage.saveOfflineMap(newer);
  assert.equal(updated.length,3);assert.equal(updated[0].downloadedAt,newer.downloadedAt);
  assert.equal(updated[0].places[0].name,'Updated hospital');
  const after=stored;
  assert.throws(()=>storage.saveOfflineMap(normalizeOfflineMap(raw,{latitude:41.02,longitude:28.99})),/full/);
  assert.equal(stored,after);
});
test('Repeated identical point searches share a request while different map modes do not',async()=>{
  const pending=[];
  const loader=createPlacesLoader((c,mode)=>new Promise(resolve=>pending.push({c,mode,resolve})));
  const first=loader(center,'needs'),second=loader({...center,latitude:41.0101},'needs'),third=loader(center,'explore');
  await Promise.resolve();
  assert.equal(pending.length,2);
  for (const p of pending) p.resolve({center:p.c,places:[],fetchedAt:new Date().toISOString(),radius:3000,limited:false});
  const [a,b]=await Promise.all([first,second,third]); assert.equal(a,b);
});
test('A synchronous provider failure does not poison later retries for the same map cell',async()=>{
  let attempts=0;
  const loader=createPlacesLoader(c=>{if(++attempts===1) throw new Error('offline'); return Promise.resolve({center:c,places:[],fetchedAt:new Date().toISOString(),radius:3000,limited:false});});
  await assert.rejects(loader(center,'needs'),/offline/);
  const result=await loader(center,'needs');
  assert.equal(attempts,2);assert.equal(result.places.length,0);
});
test('Worldwide transport handoff preserves both addresses, safely encodes them and rejects empty or identical endpoints',()=>{
  const u=new URL(transitDirectionsUrl(' İstanbul & Kadıköy ','Bodrum ? centre'));
  assert.equal(u.origin,'https://www.google.com'); assert.equal(u.searchParams.get('origin'),'İstanbul & Kadıköy');assert.equal(u.searchParams.get('destination'),'Bodrum ? centre');assert.equal(u.searchParams.get('travelmode'),'transit');
  assert.equal(transitDirectionsUrl('','Paris'),null);assert.equal(transitDirectionsUrl('Paris',' paris '),null);
});
test('A failed TfL interchange expansion does not hide healthy station results',async()=>{
  const transit=require('../../lib/travel-assistant/transit.ts');
  const route=moduleFrom('app/api/travel-assistant/transit/route.ts',{
    '@/lib/travel-assistant/transit':transit,
    '@/lib/country-intelligence/fetch':{publicJson:async(url)=>{if(url.includes('/Search?'))return {matches:[{id:'HUBWAT',name:'Waterloo'},{id:'940GZZLUVIC',name:'Victoria'}]};throw new Error('one hub unavailable');}},
  });
  const response=await route.GET(new Request('https://local/api?city=london&q=station'));
  assert.equal(response.status,200); assert.deepEqual((await response.json()).stops,[{id:'940GZZLUVIC',name:'Victoria'}]);
});
test('HEIC can use native browser decoding, 48MP inputs are resized, and JPEG stays within the server byte budget',async()=>{
  const qualities=[];let revoked=0;
  const photoModule=moduleFrom('mobile/src/lib/travelPhoto.ts',{}, {
    URL:{createObjectURL:()=> 'blob:fixture',revokeObjectURL:()=>revoked++},
    Image:class{naturalWidth=8000;naturalHeight=6000;decode(){return Promise.resolve();}},setTimeout,clearTimeout,
    document:{createElement:()=>({width:0,height:0,getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:(_,quality)=>{qualities.push(quality);return 'data:image/jpeg;base64,'+'a'.repeat(quality===0.8?1_400_000:1_200_000);}})},
  });
  const photo=await photoModule.prepareImage({name:'photo.heic',type:'image/heic',size:8_000_000});
  assert.ok(photo.length<1_320_000);assert.deepEqual(qualities,[0.8,0.7]);assert.equal(revoked,1);
});
test('Albanian weather suggestions remain Albanian and invalid coordinates never reach the provider',async()=>{
  let calls=0;
  const route=moduleFrom('app/api/travel-now/route.ts',{'next/server':{NextResponse:Response}}, {fetch:async()=>{calls++;return Response.json({timezone:'Europe/Tirane',current:{temperature_2m:24,apparent_temperature:24,precipitation:0,weather_code:0,time:'2026-09-30T12:00'}});}});
  const request=body=>new Request('https://local',{method:'POST',body:JSON.stringify(body)});
  assert.equal((await route.POST(request({latitude:null,longitude:0,locale:'sq'}))).status,400);assert.equal(calls,0);
  const response=await route.POST(request({...center,locale:'sq',interest:'calm',budget:'free'}));
  const {data}=await response.json(); assert.equal(data.weather.description,'Kthjellët');assert.match(data.recommendations[0].title,/shëtitje/);assert.match(data.privacy,/Vendndodhja/);
});

test('Map cooldown honors Retry-After and diagnostics never expose configured URLs or queries',async()=>{
  let now=100000, calls=0; const logs=[];
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {
    process:{env:{TRAVEL_OVERPASS_URL:'https://maps.example.test/interpreter?key=private-token'}},
    Date:class extends Date {static now(){return now;}}, console:{warn:(...args)=>logs.push(args)},
    fetch:async()=>{calls++;return new Response('',{status:429,headers:{'retry-after':'120'}});},
  });
  await assert.rejects(provider.queryOverpass('exact location 41.12345,28.12345'),/declined/);
  now+=61000;
  await assert.rejects(provider.queryOverpass('another query'),/busy/); assert.equal(calls,1);
  now+=60000;
  await assert.rejects(provider.queryOverpass('retry query'),/declined/); assert.equal(calls,2);
  assert.equal(logs[0][0],'travel_map_provider_failure'); assert.equal(logs[0][1].provider,'configured');
  assert.equal(logs[0][1].code,'http-429'); assert.equal(logs[0][1].durationMs,0);
  assert.doesNotMatch(JSON.stringify(logs),/private-token|maps\.example|41\.12345|28\.12345|query/);
});

test('The last healthy provider stays preferred after the failed provider cooldown expires',async()=>{
  let now=100000; const calls=[];
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {
    process:{env:{}}, Date:class extends Date {static now(){return now;}},
    fetch:async url=>{calls.push(url.hostname); if(url.hostname==='maps.mail.ru')throw new Error('down');return Response.json({elements:[]});},
  });
  await provider.queryOverpass('first'); now+=61000; await provider.queryOverpass('second');
  assert.deepEqual(calls,['maps.mail.ru','overpass.private.coffee','overpass.private.coffee']);
});

test('Map fallback cache is bounded, preserves source time, and expires instead of reviving old data',()=>{
  const {createMapResultCache}=require('../../lib/travel-assistant/result-cache.ts');
  let now=Date.now(); const original=new Date(now).toISOString();
  const cache=createMapResultCache(value=>value.fetchedAt,()=>now);
  for(let i=0;i<17;i++)cache.remember(`cell-${i}`,{fetchedAt:original,id:i});
  assert.equal(cache.read('cell-0'),null); assert.equal(cache.read('cell-1',true).id,1);
  assert.equal(cache.read('other-mode'),null);
  now+=3600001;
  assert.equal(cache.read('cell-1',true),null); assert.equal(cache.read('cell-1').fetchedAt,original);
  now+=5*3600000;
  assert.equal(cache.read('cell-1'),null);
  assert.throws(()=>cache.remember('expired',{fetchedAt:original}),/Expired/);
  assert.throws(()=>cache.remember('invalid',{fetchedAt:'bad'}),/Expired/);
  assert.throws(()=>cache.remember('future',{fetchedAt:new Date(now+60001).toISOString()}),/Expired/);
});

test('Client fresh map reuse avoids requests; explicit refresh retains a failed snapshot with its warning',async()=>{
  let calls=0, now=Date.now(), down=false;
  const loader=createPlacesLoader(async c=>{calls++;if(down)throw new Error('outage');return {center:c,places:[],fetchedAt:new Date(now).toISOString(),radius:3000,limited:false};},()=>now);
  const first=await loader(center,'needs'); now+=1000; down=true;
  assert.equal((await loader(center,'needs')).fetchedAt,first.fetchedAt); assert.equal(calls,1);
  const stale=await loader(center,'needs',{refresh:true}); assert.equal(stale.stale,true); assert.equal(stale.fetchedAt,first.fetchedAt);
  assert.equal((await loader(center,'needs')).stale,true); assert.equal(calls,2);
  await assert.rejects(loader(center,'explore'),/outage/);
  now+=6*3600000;await assert.rejects(loader(center,'needs'),/outage/);
});

test('Actual places and offline endpoints preserve only the same cached area during outages, and mark shared stale cache',async()=>{
  const places=require('../../lib/travel-assistant/places.ts');
  const offline=require('../../lib/travel-assistant/offline-map.ts');
  const http=require('../../lib/travel-assistant/http.ts');
  for(const kind of ['places','offline']){
    let now=Date.now(), down=false, calls=0, shared=null;
    class Clock extends Date {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
    const cache=moduleFrom('lib/travel-assistant/result-cache.ts',{}, {Date:Clock});
    const next={unstable_cache:fn=>(...args)=>shared?Promise.resolve(shared):fn(...args)};
    const overpass={queryOverpass:async()=>{calls++;if(down)throw new Error('actual upstream unavailable');return raw;}};
    let request;
    if(kind==='places'){
      const server=moduleFrom('lib/travel-assistant/server.ts',{'next/cache':next,'../country-intelligence/fetch':{},'./places':places,'./money':{},'./overpass':overpass,'./result-cache':cache},{Date:Clock});
      request=async(c=center,mode='needs')=>server.getPlaces(c,mode);
    }else{
      const route=moduleFrom('app/api/travel-assistant/offline-map/route.ts',{'next/cache':next,'@/lib/travel-assistant/places':places,'@/lib/travel-assistant/offline-map':{...offline,normalizeOfflineMap:(data,c)=>offline.normalizeOfflineMap(data,c,new Date(now))},'@/lib/travel-assistant/overpass':overpass,'@/lib/travel-assistant/http':http,'@/lib/travel-assistant/result-cache':cache},{Date:Clock});
      request=async(c=center)=>{const response=await route.POST(new Request('https://local/offline',{method:'POST',body:JSON.stringify(c)}));if(!response.ok)throw new Error(`status ${response.status}`);return response.json();};
    }
    const first=await request();const timestamp=kind==='places'?'fetchedAt':'downloadedAt';
    now+=1000;down=true;
    assert.equal((await request())[timestamp],first[timestamp]);assert.equal(calls,1);
    now+=3600000;
    const stale=await request(); assert.equal(stale.stale,true);assert.equal(stale[timestamp],first[timestamp]);assert.equal(calls,2);
    await assert.rejects(request({latitude:48.85,longitude:2.35}));
    if(kind==='places')await assert.rejects(request(center,'explore'));
    // Next's cache can return an old successful value while provider revalidation fails.
    shared=first; const sharedStale=await request();assert.equal(sharedStale.stale,true);assert.equal(sharedStale[timestamp],first[timestamp]);
    now+=5*3600000;await assert.rejects(request());
  }
});

test('The actual offline query prioritises its healthy first provider while reserving a bounded five-second fallback',async()=>{
  let now=100000; const deadlines=[];
  const query=offlineMapQuery(center);
  const declared=Number(query.match(/\[timeout:(\d+)\]/)[1])*1000;
  const provider=moduleFrom('lib/travel-assistant/overpass.ts',{}, {
    process:{env:{}},Date:class extends Date {static now(){return now;}},
    AbortSignal:{timeout:ms=>{deadlines.push(ms);return undefined;}},
    fetch:async()=>{if(deadlines.length===1){now+=deadlines[0];throw new Error('network timeout');}return Response.json(raw);},
  });
  assert.equal((await provider.queryOverpass(query,26000)).elements.length,raw.elements.length);
  assert.equal(deadlines.length,2);
  assert.deepEqual(deadlines,[21000,5000]);assert.ok(deadlines[0]>=declared+1000);
  assert.equal(deadlines.reduce((sum,ms)=>sum+ms,0),26000);
});

test('Local offline reuse requires a validated same-area recent package and never changes its source date',()=>{
  const places=require('../../lib/travel-assistant/places.ts');
  const storage=moduleFrom('mobile/src/lib/offlineMaps.ts',{
    '../../../lib/travel-assistant/offline-map':{validateOfflinePack},'../../../lib/travel-assistant/places':places,
  });
  const now=Date.now(), pack=normalizeOfflineMap(raw,center,new Date(now-86400000));
  assert.equal(storage.reusableOfflineMap({...center,latitude:41.011},[pack],now).downloadedAt,pack.downloadedAt);
  assert.equal(storage.reusableOfflineMap({...center,latitude:41.02},[pack],now),null);
  assert.equal(storage.reusableOfflineMap(center,[{...pack,stale:true}],now),null);
  assert.equal(storage.reusableOfflineMap(center,[{...pack,roads:[]}],now),null);
  assert.equal(storage.reusableOfflineMap(center,[pack],now+8*86400000),null);
});

test('Preparation map counts distinguish empty, valid, corrupt and blocked storage without modifying downloads',()=>{
  let stored=null,blocked=false,writes=0;
  const api=moduleFrom('mobile/src/lib/offlineMaps.ts',{'../../../lib/travel-assistant/offline-map':{validateOfflinePack}},{localStorage:{getItem(){if(blocked)throw Error('Storage blocked');return stored;},setItem(){writes++;}}});
  assert.deepEqual({...api.readOfflineMapStatus()},{status:'ready',count:0});
  stored=JSON.stringify([normalizeOfflineMap(raw,center)]);
  assert.deepEqual({...api.readOfflineMapStatus()},{status:'ready',count:1});
  const before=stored;blocked=true;
  assert.deepEqual({...api.readOfflineMapStatus()},{status:'unavailable',count:null});assert.equal(stored,before);
  blocked=false;stored='{corrupt';
  assert.deepEqual({...api.readOfflineMapStatus()},{status:'unavailable',count:null});assert.equal(stored,'{corrupt');assert.equal(writes,0);
});

test('Blank or duplicate legacy map records cannot be overwritten by a later download or delete',()=>{
  const good=normalizeOfflineMap(raw,center);
  for(const before of ['',JSON.stringify([good,good])]){
    let stored=before;
    const api=moduleFrom('mobile/src/lib/offlineMaps.ts',{'../../../lib/travel-assistant/offline-map':{validateOfflinePack}},
      {Blob,localStorage:{getItem:()=>stored,setItem:(_,value)=>{stored=value;}}});
    assert.equal(api.readOfflineMapStatus().status,'unavailable');
    assert.equal(api.hasUnreadableOfflineMaps(),true);
    assert.throws(()=>api.saveOfflineMap(good));
    assert.throws(()=>api.deleteOfflineMap(good.id));
    assert.equal(stored,before);
  }
});

test('A duplicate legacy region appears once with its newest readable copy, with no automatic storage repair',()=>{
  const recent=normalizeOfflineMap(raw,center);
  const older=normalizeOfflineMap(raw,center,new Date(Date.now()-86400000));
  assert.ok(validateOfflinePack(older));assert.ok(validateOfflinePack(recent));
  const other=normalizeOfflineMap(raw,{...center,latitude:41.02});
  for(const records of [[older,recent,other],[recent,older,other]]){
    let writes=0;
    const api=moduleFrom('mobile/src/lib/offlineMaps.ts',{'../../../lib/travel-assistant/offline-map':{validateOfflinePack}},
      {Blob,localStorage:{getItem:()=>JSON.stringify(records),setItem:()=>{writes++;},removeItem:()=>{writes++;}}});
    const rows=api.readOfflineMaps();
    assert.equal(rows.length,2);
    assert.equal(rows[0].downloadedAt,recent.downloadedAt);
    assert.equal(rows[1].id,other.id);
    assert.equal(api.hasUnreadableOfflineMaps(),true);
    assert.equal(writes,0);
  }
});

test('Offline API never sends an invalid or other-area shared cache entry as ready',async()=>{
  const places=require('../../lib/travel-assistant/places.ts'), offline=require('../../lib/travel-assistant/offline-map.ts');
  const cache=moduleFrom('lib/travel-assistant/result-cache.ts');
  for(const cachedPack of [{...normalizeOfflineMap(raw,center),roads:[]},normalizeOfflineMap(raw,{...center,latitude:41.02})]){
    const route=moduleFrom('app/api/travel-assistant/offline-map/route.ts',{
      'next/cache':{unstable_cache:()=>async()=>cachedPack},
      '@/lib/travel-assistant/places':places,'@/lib/travel-assistant/offline-map':offline,
      '@/lib/travel-assistant/overpass':{},'@/lib/travel-assistant/http':require('../../lib/travel-assistant/http.ts'),
      '@/lib/travel-assistant/result-cache':cache,
    });
    const result=await route.POST(new Request('https://local/offline',{method:'POST',body:JSON.stringify(center)}));
    assert.equal(result.status,503);assert.equal((await result.json()).code,'map-unavailable');
  }
});
