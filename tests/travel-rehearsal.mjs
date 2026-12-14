import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {rehearsal,stages}=require('../mobile/src/lib/travelRehearsal.ts');

for(const city of ['IST','CDG'])for(const locale of ['tr','en','sq','ro']){
  test('Disposable itinerary and actions · '+city+' · '+locale,()=>{
    const calls=[];
    const storage=globalThis.localStorage,fetch=globalThis.fetch;
    try{
      Object.defineProperty(globalThis,'localStorage',{value:new Proxy({},{get:(_,key)=>{calls.push(key);throw Error('no storage');}}),configurable:true});
      globalThis.fetch=()=>{calls.push('fetch');throw Error('no network');};
      const simulate=(stage,completed=1,adapted=false)=>rehearsal({stage,city,completed,adapted,locale,photo:'local',checklist:['ticket','bag']});
      assert.equal(stages.length,7);
      assert.equal(simulate('before').view.upcoming,3);
      assert.equal(simulate('before').view.trip.checklistItems[1].completed,false);
      assert.equal(simulate('flight').view.departure.destination,city);
      assert.equal(simulate('flight').view.departure.minutes,375);
      const {view,stops}=simulate('walk');
      assert.equal(view.complete,1);
      assert.equal(view.next.id,stops[1].id);
      assert.equal(view.active,true);
      assert.equal(simulate('walk',2).view.next.id,stops[2].id);
      assert.equal(simulate('rain',1,true).view.next.place.category,'museum');
      assert.equal(simulate('rain').view.next.place.category,city==='IST'?'park':'garden');
      assert.equal(simulate('late',1,true).view.next.fixedTime,'11:50');
      assert.equal(simulate('late').view.local.time.slice(0,5),'11:30');
      assert.ok(simulate('late',1,true).view.next.fixedTime>simulate('late').view.local.time);
      assert.equal(simulate('late').view.next.fixedTime,'11:05');
      assert.equal(simulate('budget',1,true).stops.some(s=>s.place.category==='museum'),false);
      assert.equal(simulate('budget').pocket.currency,city==='IST'?'TRY':'EUR');
      assert.ok(simulate('budget',3,true).view.finalStart);
      assert.ok(simulate('walk',4).view.finalStart);
      assert.equal(simulate('walk',3).view.finalStart,undefined);
      assert.ok(simulate('finish').view.finalStart);
      assert.deepEqual(calls,[]);
    }finally{
      if(storage===undefined)delete globalThis.localStorage;
      else Object.defineProperty(globalThis,'localStorage',{value:storage,configurable:true});
      globalThis.fetch=fetch;
    }
  });
}

test('only the internal iOS workflow enables rehearsal and it cannot open real trip controls',()=>{
  const config=readFileSync('codemagic.yaml','utf8');
  assert.equal(config.match(/L2T_TRIP_REHEARSAL:/g)?.length,1);
  assert.match(config.split('  letsgo2travel-ios-testflight:')[1].split('    publishing:')[0],/L2T_TRIP_REHEARSAL: "testflight"/);
  const source=readFileSync('mobile/src/components/TripRehearsal.tsx','utf8');
  assert.doesNotMatch(source,/TripFinishSheet|localStorage|localNotification|fetch\(|supabaseData|saveMapJourney|createCockpitTrip/);
  assert.match(source,/example=\{demo\}/);
});
