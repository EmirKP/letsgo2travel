import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {memoryYears,memoryPhoto,readMemories,journeyAlbum}=require('../mobile/src/lib/travelMemories.ts');
const {createMapJourney,addJourneyStop}=require('../mobile/src/lib/mapJourney.ts');
const {startJourneyProgress,completeJourneyStop}=require('../mobile/src/lib/journeyProgress.ts');
const {shareStory}=require('../mobile/src/lib/travelStory.ts');
const snapshot={ownerId:'mine',journeys:[],progress:[],stamps:[],journalDates:[],trips:[]};

test('annual recap separates cross-year trips, deduplicates shared days and omits cancelled and future records',()=>{
  const trip={id:'A',destinationCity:'Paris',status:'completed',startDate:'2025-12-30',endDate:'2026-01-02'};
  const years=memoryYears({...snapshot,
    trips:[trip,{...trip,id:'B',startDate:'2026-01-02',endDate:'2026-01-06',status:'active'},
      {...trip,id:'C',status:'cancelled'},{...trip,id:'D',startDate:'2026-02-01',endDate:'2026-02-02'}],
    stamps:[{date:'2025-12-28',city:'Paris',key:'paris'}],
    journalDates:['2025-12-31','2026-01-02','2026-02-30','2026-02-01']},'2026-01-04');
  assert.deepEqual(years.map(y=>y.stats),[
    {year:2026,days:4,trips:2,entries:1,stamps:0,stops:0},
    {year:2025,days:2,trips:1,entries:1,stamps:1,stops:0}
  ]);
});
test('album uses completed stops on a matching route and account, with attribution and no private metadata',()=>{
  const place={id:'node/42',name:'Eyfel Kulesi',latitude:48.85837,longitude:2.29448,description:'Private text'};
  const route={id:'route',city:'Paris',budgetNote:'Private budget',stops:[
    {id:'1',day:2,place,note:'Private note'},
    {id:'2',day:2,place:{...place,name:'Future'}},
    {id:'3',day:1,place:{...place,name:'Other day'}}
  ]};
  const done={journeyId:'route',ownerId:'mine',day:2,startedAt:'2026-03-09T11:55:00.000Z',completedStopIds:['1','3','deleted']};
  const years=memoryYears({...snapshot,journeys:[route],progress:[done,done,{...done,ownerId:'other',completedStopIds:['2']}]},'2026-04-10');
  assert.equal(years[0].stats.stops,1);
  const [stop]=years[0].stops;
  assert.equal(stop.name,'Eyfel Kulesi');
  assert.match(stop.image.source,/^https:\/\/commons\.wikimedia\.org/);
  assert.ok(stop.image.credit&&stop.image.license&&stop.image.terms);
  assert.doesNotMatch(JSON.stringify(years),/Private|Future|Other day|latitude|longitude/);
  assert.equal(memoryPhoto({...place,latitude:47}),undefined);
  assert.equal(memoryPhoto({...place,name:'Café'}),undefined);
  assert.equal(memoryPhoto({...place,name:'Fake',imageUrl:'https://example.org/image.jpg'}),undefined);
  assert.deepEqual(memoryYears({...snapshot,journeys:[route]}),[]);
});
test('route-end album joins only completed days and matching owner, route, stop and time',()=>{
  const tower={name:'Eyfel Kulesi',latitude:48.85837,longitude:2.29448,note:'private'};
  const journey={id:'walk',stops:[
    {id:'2',day:2,order:0,place:{...tower,name:'Square'}},
    {id:'1',day:1,order:0,place:tower},
    {id:'3',day:1,order:1,place:{...tower,name:'unvisited'}},
  ]};
  const entry={ownerId:'mine',journeyId:'walk',day:1,startedAt:'2025-12-31T13:00:00.000Z',completedStopIds:['1','2']};
  const records=[entry,entry,{...entry,day:2,startedAt:'2026-01-01T11:00:00.000Z',completedStopIds:['2']},
    { ...entry,journeyId:'another',completedStopIds:['3'] },{ ...entry,ownerId:'other',completedStopIds:['3'] }];
  const album=(owner,day,when)=>journeyAlbum(journey,owner,records,day,undefined,Date.parse(when));
  const photos=album('mine',2,'2026-01-02');
  assert.deepEqual(photos.map(x=>x.name),['Eyfel Kulesi','Square']);
  assert.ok(photos[0].image.credit&&photos[0].image.terms);
  assert.equal(photos[1].image,undefined);
  assert.doesNotMatch(JSON.stringify(photos),/latitude|longitude|private|unvisited|ownerId/);
  assert.equal(album('mine',1,'2026-01-02').length,1);
  assert.equal(album('mine',2,'2025-12-31T17:00:00Z').length,1);
  assert.deepEqual(album('guest',2,'2026-01-02'),[]);
});
test('validated owner snapshot is read-only even if journey progress is corrupt',()=>{
  const db=new Map();
  globalThis.localStorage={getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v)};
  globalThis.window=new EventTarget();
  try{
    const center={latitude:48.85837,longitude:2.29448};
    let route=createMapJourney({city:'Paris',center,dayCount:1});
    route=addJourneyStop(route,{...center,id:'node/100',name:'Eiffel Tower',group:'culture',category:'monument',
      hours:null,website:null,free:null,description:null,accessible:null,representedCountry:null,sourceUrl:'https://www.openstreetmap.org/node/100',fetchedAt:new Date().toISOString()},1);
    startJourneyProgress('mine',route,1);
    completeJourneyStop('mine',route,1,route.stops[0].id,true);
    const old=structuredClone(db);
    assert.equal(readMemories('mine',[route]).years[0].stats.stops,1);
    assert.deepEqual(readMemories('other',[route]).years,[]);
    assert.deepEqual(db,old);
    const key=[...db.keys()].find(k=>k.includes('journey-progress'));
    db.set(key,'{');
    assert.deepEqual(readMemories('mine',[route]),{years:[],partial:true});
    assert.equal(db.get(key),'{');
  }finally{delete globalThis.window;delete globalThis.localStorage;}
});
test('native story share passes only PNG data to the explicit OS chooser bridge',async()=>{
  const calls=[];
  globalThis.window={Capacitor:{isNativePlatform:()=>true,Plugins:{JourneyMovie:{shareStory:async input=>calls.push(input)}}}};
  try{
    await assert.rejects(shareStory('https://example.org/remote.png'));
    await assert.rejects(shareStory('data:image/png;base64,aGVsbG8='));
    await assert.rejects(shareStory('data:image/png;base64,'+'a'.repeat(4194305)));
    assert.equal(calls.length,0);
    const header=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,4,56,0,0,7,128]).toString('base64');
    await shareStory('data:image/png;base64,'+header);
    assert.deepEqual(calls,[{base64:header}]);
  }finally{delete globalThis.window;}
});
