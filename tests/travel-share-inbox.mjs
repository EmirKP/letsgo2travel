import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {incomingPlace,readTravelShares,removeTravelShare} = require('../mobile/src/lib/travelShare.ts');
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
