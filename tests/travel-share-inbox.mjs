import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {incomingPlace,readTravelShares,removeTravelShare,clearTravelShares,LINK_LIFETIME} = require('../mobile/src/lib/travelShare.ts');
const item = { id: 'seed1', createdAt: 1780000000000, url: 'https://www.instagram.com/reel/demo/?igsh=private', text: '📍 İzmir Saat Kulesi' };

test('iOS inbox turns the supplied caption into an editable hint, never a place ID or a raw URL', () => {
  for (const [url,platform] of [[item.url,'Instagram'],['https://vm.tiktok.com/test','TikTok'],['http://example.org/?secret=data','Web']]) {
    const place=incomingPlace({...item,url,text:item.text+' '+url});
    assert.equal(place.suggestion,'İzmir Saat Kulesi');
    assert.equal(place.platform,platform);
    assert.doesNotMatch(JSON.stringify(place),/https?:|igsh|private|secret/);
    assert.equal(incomingPlace({...item,url,text:''}).suggestion,'');
  }
  for (const url of ['file:///var', 'data:text/plain,H', 'javascript:alert(1)', 'https://user@evil.test', 'not a url']) {
    assert.equal(incomingPlace({...item,url}),null);
  }
  assert.equal(incomingPlace({...item,text:'📍 @username'}).suggestion,'');
  assert.equal(incomingPlace({...item,createdAt:Infinity}),null);
  assert.equal(incomingPlace({...item,createdAt:item.createdAt+0.75}),null);
  assert.equal(incomingPlace({...item,createdAt:8.64e15}),null);
});

test('native map shares expose only the place name and respect a manually edited caption', () => {
  const url = 'https://maps.apple.com/place?name=Museum&coordinate=41,28&tracking=private';
  const chosen=incomingPlace({...item,url});
  assert.equal(chosen.platform, 'Apple Maps');
  assert.equal(chosen.suggestion,'İzmir Saat Kulesi');
  assert.equal(incomingPlace({...item,url,text:''}).suggestion,'Museum');
  assert.doesNotMatch(JSON.stringify(chosen),/private|41,28|maps\.apple/);
});

test('A different map name and edited caption both survive without forwarding coordinates, redirects or tracking data',()=>{
  const url='https://maps.apple.com/place?name=Topkap%C4%B1+Saray%C4%B1&coordinate=41,28&tracking=private';
  const selected=incomingPlace({...item,url});
  assert.equal(selected.suggestion,'İzmir Saat Kulesi');
  assert.equal(selected.linkSuggestion,'Topkapı Sarayı');
  assert.doesNotMatch(JSON.stringify(selected),/maps\.apple|https?:|41,28|tracking|private/i);
  assert.equal(incomingPlace({...item,url:url.replace('Topkap%C4%B1+Saray%C4%B1','41,28')}).linkSuggestion,undefined);
  assert.equal(incomingPlace({...item,url:url.replace('Topkap%C4%B1+Saray%C4%B1','https%3A%2F%2Fexample.invalid')}).linkSuggestion,undefined);
  assert.equal(incomingPlace({...item,url,text:'📍 Topkapı Sarayı'}).linkSuggestion,undefined);
});

test('a delayed account switch cannot expose a previous owner or delete from the new inbox', async t => {
  let user='a', release;
  const calls=[];
  const start=Promise.withResolvers();
  const plugin={
    setOwner:async ({owner})=>{calls.push(['bind',owner]);user=owner;},
    list:async ({owner})=>{
      calls.push(['read',owner]);
      if(owner==='a'){start.resolve();await new Promise(resolve=>{release=resolve;});}
      return {items:[{...item,id:owner}]};
    },
    remove:async ({owner,id})=>{if(owner!==user)throw new Error('wrong owner'); calls.push(['remove',owner,id]);}
  };
  globalThis.window={Capacitor:{Plugins:{TravelShare:plugin}}};
  t.after(()=>{delete globalThis.window;});
  const old=readTravelShares('a',()=>user==='a');
  await start.promise;
  assert.deepEqual((await readTravelShares('b',()=>true)).map(i=>i.id),['b']);
  release();
  assert.deepEqual(await old,[]);
  assert.deepEqual(await readTravelShares('a',()=>false),[]);
  await assert.rejects(removeTravelShare('a','a'),/wrong owner/);
  await removeTravelShare('b','b');
  assert.deepEqual(calls,[['bind','a'],['read','a'],['bind','b'],['read','b'],['remove','b','b']]);
});

function pendingInbox(t, items) {
  const calls=[];
  const api={
    setOwner:async args=>calls.push(['bind',args]),
    list:async args=>{calls.push(['read',args]);return {items};},
    remove:async args=>calls.push(['remove',args]),
  };
  globalThis.window={Capacitor:{isNativePlatform:()=>true,Plugins:{TravelShare:api}}};
  t.after(()=>{delete globalThis.window;});
  return {api,calls};
}

test('An old confirmation cannot remove a newly received share with the same URL-derived ID', async t=>{
  const latest={...item,createdAt:Date.now()};
  const {calls}=pendingInbox(t,[latest]);
  await assert.rejects(removeTravelShare('a',latest.id,latest.createdAt-60000),/share_changed/);
  assert.deepEqual(calls,[['read',{owner:'a'}]]);
});

test('A removal rechecks the selected owner without rebinding, keeping captions and links out of the request',async t=>{
  const latest={...item,createdAt:Date.now()};
  const {calls}=pendingInbox(t,[latest]);
  await removeTravelShare('a',latest.id,latest.createdAt);
  assert.deepEqual(calls,[['read',{owner:'a'}],['remove',{owner:'a',id:latest.id,createdAt:latest.createdAt}]]);
});

test('A replacement arriving between native list and remove survives the last compare-and-delete',async t=>{
  let current={...item,createdAt:Date.now()-5000};
  const reviewed=current;
  const {api}=pendingInbox(t,[current]);
  api.remove=async({owner,id,createdAt})=>{
    assert.equal(owner,'a');assert.equal(id,current.id);
    current={...current,createdAt:Date.now()};
    if(createdAt!==undefined&&createdAt!==current.createdAt)return {changed:true};
    current=null;return {};
  };
  await assert.rejects(removeTravelShare('a',reviewed.id,reviewed.createdAt),/share_changed/);
  assert.ok(current.createdAt>reviewed.createdAt);
});

test('Legacy native callers retain the owner/id-only removal contract',async t=>{
  const {calls}=pendingInbox(t,[item]);
  await removeTravelShare('a',item.id);
  assert.deepEqual(calls,[['remove',{owner:'a',id:item.id}]]);
});

test('A missing or expired link does not trigger deletion by its reusable ID',async t=>{
  const {calls}=pendingInbox(t,[]);
  await removeTravelShare('a',item.id,Date.now());
  await removeTravelShare('a',item.id,Date.now()-LINK_LIFETIME-10);
  assert.equal(calls.filter(([op])=>op==='remove').length,0);
});

test('Failed, invalid or ambiguous native snapshots never authorize a removal',async t=>{
  const row={...item,createdAt:Date.now()};
  const {calls,api}=pendingInbox(t,[row]);
  for(const result of [null,{}, {items:{}}, {items:[row,{...row,createdAt:row.createdAt+1}]}, {items:[{id:row.id}]}]){
    api.list=async()=>result;
    await assert.rejects(removeTravelShare('a',row.id,row.createdAt));
  }
  api.list=async()=>{throw Error('locked');};
  await assert.rejects(removeTravelShare('a',row.id,row.createdAt),/locked/);
  assert.equal(calls.length,0);
});

test('Switching owners while the removal check is pending fences the old request',async t=>{
  const row={...item,createdAt:Date.now()},check=Promise.withResolvers();
  const {api,calls}=pendingInbox(t,[row]);
  let active=true;
  api.list=()=>check.promise;
  const pending=removeTravelShare('a',row.id,row.createdAt,()=>active);
  active=false;check.resolve({items:[row]});
  await pending;
  await removeTravelShare('a',row.id,row.createdAt,()=>false);
  assert.equal(calls.length,0);
});

test('An unavailable native inbox cannot report empty data or successful device cleanup, while web has no device inbox',async t=>{
  globalThis.window={Capacitor:{isNativePlatform:()=>true,Plugins:{}}};
  t.after(()=>{delete globalThis.window;});
  await assert.rejects(readTravelShares('a',()=>true),/share_unavailable/);
  assert.equal(await clearTravelShares('a'),false);
  window.Capacitor.isNativePlatform=()=>false;
  assert.deepEqual(await readTravelShares('a',()=>true),[]);
  assert.equal(await clearTravelShares('a'),true);
});
