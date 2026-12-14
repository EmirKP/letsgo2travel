import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {awayFromPath,movement,routeSignal}=require('../mobile/src/lib/tourNavigation.ts');
const {partyCipher,newPartyCode,partyExpiry,partyName}=require('../mobile/src/lib/journeyParty.ts');

test('Only plausible walks count. Jitter, large gaps, bad accuracy and jumps never accumulate',()=>{
  const fix={latitude:0,longitude:0,accuracy:6,at:1000};
  const east={...fix,longitude:.0001,at:10000};
  const leg=movement(fix,east);
  assert.ok(leg.meters>11&&leg.meters<12);
  assert.equal(leg.heading,90);
  assert.equal(movement(fix,{...east,longitude:.00002}),'still');
  for(const change of [{at:1000},{at:50000},{at:2500},{accuracy:78}])
    assert.equal(movement(fix,{...east,...change}),undefined);
});
test('Check the closest part of each map polyline, without bridging legs or wrapping around the globe',()=>{
  const path=(...coordinates)=>({coordinates});
  const p={latitude:0,longitude:0};
  assert.equal(awayFromPath(p,[]),false);
  assert.equal(awayFromPath(p,[path([0,-.1],[0,.1])]),false);
  assert.equal(awayFromPath(p,[path([0,-.1],[0,-.01]),path([0,.01],[0,.1])]),true);
  assert.equal(awayFromPath({...p,longitude:180},[path([0,179.99],[0,-179.99])]),false);
});
test('An off-route alert needs two consecutive fixes on the same target and resets when near',()=>{
  let state=routeSignal(undefined,'one',105,true);
  assert.equal(state.outside,1);
  assert.equal(routeSignal(state,'two',100,true).outside,1);
  state=routeSignal(state,'one',100,true);
  assert.equal(state.outside,2);
  state=routeSignal(state,'one',53,true);
  assert.equal(state.outside,0);assert.equal(state.near,true);
  assert.equal(routeSignal(state,'one',78,true).near,true);
  assert.equal(routeSignal(state,'one',98,true).near,false);
});
test('Ephemeral groups reject expired and malformed codes, forged or stale fixes and cross-group payloads',async()=>{
  const code=newPartyCode(),expiry=partyExpiry(code);
  assert.ok(expiry>Date.now()+3500000);
  assert.equal(partyExpiry(code,expiry),0);
  assert.equal(partyExpiry(code+'!'),0);
  assert.equal(partyName('  T\u200eest\n'),'Test');
  const a=await partyCipher(code),b=await partyCipher(code),other=await partyCipher(newPartyCode());
  assert.equal(a.topic,b.topic);
  assert.notEqual(a.topic,other.topic);
  assert.ok(!a.topic.includes(code.slice(-22)));
  const fix={id:'0123456789abcdef',name:'Companion',at:Date.now(),latitude:1.25,longitude:2.5};
  const encrypted=await a.seal(fix);
  assert.notEqual(await a.seal(fix),encrypted);
  assert.deepEqual(await b.read(encrypted),fix);
  assert.equal(await other.read(encrypted),undefined);
  assert.equal(await b.read((encrypted[0]==='a'?'b':'a')+encrypted.slice(1)),undefined);
  for(const patch of [{name:''},{at:Date.now()-24000},{at:Date.now()+50000},{longitude:181},{id:'a'}])
    assert.equal(await b.read(await a.seal({...fix,...patch})),undefined);
});
test('All 43 featured models include four original stories, visit times, photo attribution and source links',()=>{
  const {landmarkStories}=require('../mobile/src/lib/landmarkStories.ts');
  const guides=require('../mobile/src/data/journeyGuides.json');
  assert.ok(Object.keys(guides).length>=43);
  for(const [key,item] of Object.entries(guides)){
    for(const lang of ['tr','en','ro','sq'])assert.ok(landmarkStories[key]?.[lang]?.trim().length>32,key+':'+lang);
    assert.ok(item.minutes>0&&item.image.credit&&item.image.license);
    for(const link of [item.image.url,item.image.source,item.image.terms])assert.equal(new URL(link).protocol,'https:');
  }
});
