import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {createMapJourney,addJourneyStop}=require('../mobile/src/lib/mapJourney.ts');
const {startJourneyProgress,completeJourneyStop}=require('../mobile/src/lib/journeyProgress.ts');
const {readJourneyStamps,recordJourneyStamp,subscribeStamps}=require('../mobile/src/lib/journeyStamps.ts');
const {personalExpenses,recapDistance}=require('../mobile/src/lib/journeyRecap.ts');
const {filmChapters,filmCodec}=require('../mobile/src/lib/journeyMovie.ts');

test('stamp requires all stops, persists only city and date, deduplicates and isolates accounts',()=>{
  const storage=new Map();
  globalThis.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
  globalThis.window=new EventTarget();
  const center={latitude:41.01,longitude:28.98};
  let plan=createMapJourney({city:'İstanbul',center,dayCount:1,interests:['culture']});
  for (const n of [1,2]) plan=addJourneyStop(plan,{
    ...center,id:'node/'+n,name:'Private stop '+n,group:'culture',category:'monument',hours:null,
    website:null,free:null,description:null,accessible:null,representedCountry:null,
    sourceUrl:'https://www.openstreetmap.org/node/'+n,fetchedAt:new Date().toISOString(),
  },1);
  const owner='fixture1';
  let updates=0;
  const unsubscribe=subscribeStamps(owner,()=>updates++);
  recordJourneyStamp(plan,1,owner);
  startJourneyProgress(owner,plan,1);
  completeJourneyStop(owner,plan,1,plan.stops[0].id,true);
  recordJourneyStamp(plan,1,owner);
  assert.deepEqual(readJourneyStamps(owner),[]);
  completeJourneyStop(owner,plan,1,plan.stops[1].id,true);
  recordJourneyStamp(plan,1,owner);
  recordJourneyStamp({...plan,city:'Istanbul'},1,owner);
  const stamps=readJourneyStamps(owner);
  assert.equal(stamps.length,1);
  assert.deepEqual(stamps[0],{city:'İstanbul',key:'istanbul',date:stamps[0].date});
  assert.match(stamps[0].date,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(updates,1);
  assert.deepEqual(readJourneyStamps('fixture2'),[]);
  assert.deepEqual(readJourneyStamps(null),[]);
  unsubscribe();
  const key=[...storage.keys()].find(key=>key.includes('city-stamps'));
  storage.set(key,'invalid');
  recordJourneyStamp(plan,1,owner);
  assert.equal(storage.get(key),'invalid');
  delete globalThis.window;
  delete globalThis.localStorage;
});

test('recap excludes other people’s expenses, separates currencies and rejects wrong accounts',()=>{
  const userId='a',other='b';
  const workspace={trip:{id:'t'},members:[{userId}],expenses:[
    {currency:'EUR',amount:100,shares:[{userId,amount:32.11},{userId:other,amount:67.89}]},
    {currency:'EUR',shares:[{userId,amount:2.21}]},
    {currency:'TRY',shares:[{userId,amount:34}]},
    {currency:'USD',shares:[{userId:other,amount:75}]},
  ]};
  assert.deepEqual(personalExpenses(workspace,'t',userId),[{amount:34.32,currency:'EUR'},{amount:34,currency:'TRY'}]);
  assert.throws(()=>personalExpenses(workspace,'another',userId));
  assert.throws(()=>personalExpenses(workspace,'t',other));
  workspace.expenses[0].shares.push({userId,amount:10});
  assert.throws(()=>personalExpenses(workspace,'t',userId));
  assert.equal(recapDistance(0,'en'),'');
  assert.equal(recapDistance(NaN,'en'),'');
  assert.equal(recapDistance(510,'tr'),'510 m');
  assert.equal(recapDistance(3210,'tr'),'3,21 km');
});

test('film has ordered highlights including the last stop and is optional without recording support',()=>{
  const names=Array.from({length:17},(_,n)=>'Stop '+(n+1));
  const scenes=filmChapters(names);
  assert.equal(scenes.length,8);
  assert.deepEqual(scenes[0],{order:1,name:'Stop 1'});
  assert.deepEqual(scenes.at(-1),{order:17,name:'Stop 17'});
  assert.ok(scenes.every(({order,name},i)=>name===names[order-1]&&(!i||order>scenes[i-1].order)));
  assert.deepEqual(filmChapters(['One']),[{order:1,name:'One'}]);
  assert.equal(filmCodec(),undefined);
});