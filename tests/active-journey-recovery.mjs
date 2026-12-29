import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const route=require('../mobile/src/lib/mapJourney.ts');
const p=require('../mobile/src/lib/journeyProgress.ts');
const context=require('../mobile/src/lib/activeTripContext.ts');
const {closeTravelPlan,tripSummary}=require('../mobile/src/lib/journeyCompletion.ts');
const {travelDay}=require('../mobile/src/lib/travelDay.ts');

const owner='fixture',other='fixture-b';
const key='l2t:journey-progress:v1:'+owner;
const city={countryCode:'FR',alpha3:'FRA',code:'CDG',name:'Paris',center:{latitude:48.85,longitude:2.34}};
const trip={userId:owner,id:'test-trip',destinationCode:'FR',destinationCity:city.name,destinationIata:city.code,
  startDate:'2026-12-17',endDate:'2026-12-19',status:'active',updatedAt:'2026-12-17T09:00:00.000Z'};
const selection={tripId:trip.id,title:'Paris',countryCode:'FR',city:city.name,startDate:trip.startDate,endDate:trip.endDate};
const iso=ms=>new Date(ms).toISOString();
function fixture(t,counts=[2,2,2]){
  const values=new Map();
  let denied=false,writes=0;
  const oldWindow=globalThis.window,oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  globalThis.window=new EventTarget();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem(k){if(denied){denied=false;throw Error('Temporary storage failure');}return values.get(k)??null;},
    setItem(k,v){values.set(k,v);writes++;},removeItem:k=>values.delete(k),
  }});
  t.after(()=>{
    if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;
    if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;
  });
  let plan=route.createMapJourney({city:city.name,center:city.center,dayCount:counts.length});
  let serial=0;
  for(const [index,count] of counts.entries())for(let i=0;i<count;i++){
    ++serial;
    plan=route.addJourneyStop(plan,{id:'node/'+serial,name:'Stop '+serial,category:'museum',hours:null,address:null,
      free:null,accessible:null,website:null,description:null,representedCountry:null,
      sourceUrl:'https://www.openstreetmap.org/node/'+serial,fetchedAt:iso(Date.now()),
      ...city.center,latitude:city.center.latitude+.002*serial},index+1,{durationMinutes:30});
  }
  let time=Date.now()-100000;
  const tick=()=>time+=200;
  const begin=day=>p.startJourneyProgress(owner,plan,day,tick());
  const visit=day=>{
    let progress=begin(day);
    for(const id of progress.stopIds)progress=p.completeJourneyStop(owner,plan,day,id,true,tick());
    return progress;
  };
  return {values,plan,tick,begin,visit,denied:()=>{denied=true;},writes:()=>writes};
}

test('A failed first read cannot erase party counts while refreshing the same selected trip',t=>{
  const f=fixture(t);
  assert.equal(context.writeActiveTripContext(owner,{...selection,adults:3,children:2,rooms:2,currency:'EUR'}),true);
  f.denied();
  assert.equal(context.writeActiveTripContext(owner,{...selection,title:'Updated'}),false);
  assert.equal(context.readActiveTripContext(owner).adults,3);
  assert.equal(context.writeActiveTripContext(owner,{...selection,title:'Updated'}),true);
  assert.deepEqual(context.readActiveTripContext(owner),{...selection,title:'Updated',adults:3,children:2,rooms:2,currency:'EUR'});
  assert.equal(context.readActiveTripContext(other),null);
});

test('A mismatched owner envelope is not overwritten by an automatic selection refresh',t=>{
  const f=fixture(t),k='l2t:active-trip:v1:'+owner;
  const original=JSON.stringify({version:1,ownerId:other,trip:selection});
  f.values.set(k,original);
  assert.equal(context.readActiveTripContext(owner),null);
  assert.equal(context.writeActiveTripContext(owner,selection),false);
  assert.equal(f.values.get(k),original);
});

test('Refreshing an unchanged selected trip does not dispatch another write or redraw',t=>{
  const f=fixture(t);
  const full={...selection,adults:2,children:1,rooms:1,currency:'EUR'};
  let changes=0;
  window.addEventListener('l2t:active-trip-change',()=>changes++);
  assert.equal(context.writeActiveTripContext(owner,full),true);
  assert.equal(context.writeActiveTripContext(owner,selection),true);
  assert.equal(context.writeActiveTripContext(owner,full),true);
  assert.equal(f.writes(),1);
  assert.equal(changes,1);
});

test('Completing the first day opens the next unvisited day, skipping blank days without starting it',t=>{
  const f=fixture(t,[2,0,2]);
  f.visit(1);
  const before=f.values.get(key);
  assert.equal(p.resumeJourneyDay(owner,f.plan),3);
  assert.equal(p.resumeJourneyDay(other,f.plan),1);
  assert.equal(p.readJourneyProgress(owner,f.plan,3).startedAt,null);
  assert.equal(f.values.get(key),before);
});

test('A fully visited trip reopens on the final day for review until it is explicitly closed',async t=>{
  const f=fixture(t);
  f.visit(1);f.visit(2);const last=f.visit(3);
  assert.equal(p.resumeJourneyDay(owner,f.plan),3);
  await closeTravelPlan({owner,plan:f.plan,started:last.startedAt,inScope:()=>true});
  assert.equal(p.resumeJourneyDay(owner,f.plan),1);
  assert.equal(tripSummary(owner,f.plan).visits,6);
});

test('Simply viewing an older day cannot change which paused day opens or write the same progress again',t=>{
  const f=fixture(t);
  f.begin(1);p.endJourneyProgress(owner,f.plan,1,f.tick());
  f.begin(2);p.endJourneyProgress(owner,f.plan,2,f.tick());
  assert.equal(p.resumeJourneyDay(owner,f.plan),2);
  const before=f.writes();
  p.persistReconciledJourneyProgress(owner,f.plan,1);
  assert.equal(f.writes(),before);
  assert.equal(p.resumeJourneyDay(owner,f.plan),2);
});

test('Edited days with no remaining places do not hide a still resumable paused day',t=>{
  const f=fixture(t,[2,2,1]);
  f.begin(2);f.begin(3);
  const edited=route.removeJourneyStop(f.plan,route.journeyDayStops(f.plan,3)[0].id);
  assert.equal(p.resumeJourneyDay(owner,edited),2);
});

test('An interrupted progress write cannot be silently replaced by an empty guide',t=>{
  const f=fixture(t);
  f.values.set(key,'');
  assert.throws(()=>p.startJourneyProgress(owner,f.plan,1));
  assert.equal(f.values.get(key),'');
});

test('A clock correction cannot poison the entire progress store with an impossible end',t=>{
  const f=fixture(t);
  const progress=f.begin(1),before=f.values.get(key);
  assert.throws(()=>p.endJourneyProgress(owner,f.plan,1,Date.parse(progress.startedAt)-120000));
  assert.equal(f.values.get(key),before);
  assert.equal(p.readStoredJourneyProgress(owner)[0].startedAt,progress.startedAt);
});

test('An expired guide with no foreground expiry callback cannot count toward a new linked trip',t=>{
  const f=fixture(t),plan=f.plan;
  const before=Date.parse('2026-12-01T10:00:00Z');
  const first=p.startJourneyProgress(owner,plan,1,before);
  p.completeJourneyStop(owner,plan,1,first.stopIds[0],true,before+2000);
  const entries=p.readStoredJourneyProgress(owner);
  assert.equal(entries[0].endedAt,null);
  const view=travelDay({owner,trip,entries,cities:[city],routes:[],now:Date.parse('2026-12-17T10:00:00Z'),
    details:{ownerId:owner,tripId:trip.id,route:{route:{mapJourney:plan}}}});
  assert.equal(view.complete,0);
  assert.equal(view.next.id,first.stopIds[0]);
  assert.equal(tripSummary(owner,plan,trip.startDate,'Europe/Paris').visits,0);
  assert.equal(tripSummary(owner,plan).visits,1);
});

test('A previous confirmation cannot close the trip a second time after another tab finishes it',async t=>{
  const f=fixture(t),last=f.visit(3);
  let calls=0;
  const args={owner,trip,plan:f.plan,started:last.startedAt,inScope:()=>true,
    persist:async record=>{calls++;return {...record,status:'completed'};}};
  await closeTravelPlan(args);
  await assert.rejects(closeTravelPlan(args));
  assert.equal(calls,1);
});

test('Reopening another day invalidates a stale last-day confirmation before contacting the account',async t=>{
  const f=fixture(t),last=f.visit(3);
  let calls=0;
  const args={owner,trip,plan:f.plan,started:last.startedAt,inScope:()=>true,
    persist:async record=>{calls++;return {...record,status:'completed'};}};
  f.begin(1);
  await assert.rejects(closeTravelPlan(args));
  assert.equal(calls,0);
  const view=travelDay({owner,cities:[city],routes:[f.plan],entries:p.readStoredJourneyProgress(owner),now:Date.now()});
  assert.equal(view.day,1);
  assert.equal(view.active,true);
});

test('A late account confirmation cannot hide a day started during the request',async t=>{
  const f=fixture(t),last=f.visit(3),gate=Promise.withResolvers();
  const response=closeTravelPlan({owner,trip,plan:f.plan,started:last.startedAt,inScope:()=>true,
    persist:()=>gate.promise});
  f.begin(2);
  const bytes=f.values.get(key);
  gate.resolve({...trip,status:'completed'});
  assert.deepEqual(await response,{deviceSaved:false});
  assert.equal(f.values.get(key),bytes);
  assert.equal(p.resumeJourneyDay(owner,f.plan),2);
});

test('A closed plan cannot reopen automatically on an older paused day',async t=>{
  const f=fixture(t);
  const last=f.visit(3);
  f.begin(2);p.endJourneyProgress(owner,f.plan,2,f.tick());
  await closeTravelPlan({owner,plan:f.plan,started:last.startedAt,inScope:()=>true});
  assert.equal(p.resumeJourneyDay(owner,f.plan),1);
  assert.equal(tripSummary(owner,f.plan).visits,2);
});
