import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {currentTrip,returnLeg,travelDay,dayBudget,tripClock,readAmount}=require('../mobile/src/lib/travelDay.ts');
const {rememberWalk}=require('../mobile/src/lib/homeWalking.ts');
const {dayPocket,saveDayPocket}=require('../mobile/src/lib/dayPocket.ts');
const {readStoredJourneyProgress}=require('../mobile/src/lib/journeyProgress.ts');

const now=Date.parse('2026-12-14T12:15:00Z'),date='2026-12-14',owner='owner';
const city={countryCode:'FR',alpha3:'FRA',code:'CDG',name:'Paris',center:{latitude:48.85,longitude:2.34}};
const trip={userId:owner,originIata:'LHR',destinationIata:'CDG',destinationCode:'FR',destinationCity:'Paris',id:'trip',
  status:'active',startDate:'2026-12-13',endDate:'2026-12-16'};
const stops=['a','b','c'].map((id,order)=>({id,day:2,order,place:{id:'node/'+order,name:id}}));
const plan={id:'plan',city:'Paris',center:city.center,dayCount:4,startDate:trip.startDate,stops};
const stamp=(offset=0)=>new Date(now+offset*3600000).toISOString();
const entry={version:1,ownerId:owner,journeyId:'plan',day:2,startedAt:stamp(-1),expiresAt:stamp(7),updatedAt:stamp(),endedAt:null,
  stopIds:['a','b','c'],completedStopIds:['a']};
const details={ownerId:owner,tripId:trip.id,route:{route:{mapJourney:plan},dates:{startDate:trip.startDate}}};
const select=(args={})=>travelDay({now,cities:[city],routes:[],entries:[],owner,...args});

test('The active account, preferred trip and local destination day determine the home card',()=>{
  const t={...trip,startDate:date};
  assert.equal(currentTrip([t],owner,[city],Date.parse('2026-12-13T22:59:00Z')),undefined);
  assert.equal(currentTrip([t],owner,[city],Date.parse('2026-12-13T23:00:00Z')),t);
  assert.equal(currentTrip([trip],'other',[city],now),undefined);
  assert.equal(currentTrip([trip],null,[city],now),undefined);
  assert.equal(currentTrip([{...trip,status:'cancelled'}],owner,[city],now),undefined);
  const preferred={...trip,id:'preferred',status:'upcoming'};
  assert.equal(currentTrip([trip,preferred],owner,[city],now,preferred.id),preferred);
  assert.equal(tripClock(now,'Europe/Istanbul').time.slice(0,5),'15:15');
});
test('Discovery remains unchanged without a valid trip or a dated route for today',()=>{
  assert.equal(select(),undefined);
  assert.equal(select({trip:{...trip,userId:'other'},details}),undefined);
  assert.equal(select({routes:[{...plan,startDate:undefined}]}),undefined);
  assert.equal(select({routes:[{...plan,startDate:date}]}),undefined);
  assert.equal(select({routes:[plan]}).next.id,'a');
  assert.equal(select({routes:[plan],unreadable:true}).next,undefined);
  assert.equal(select({trip,details:{...details,ownerId:'other'}}).plan,undefined);
  assert.equal(select({trip,details:{...details,tripId:'other'}}).intent,undefined);
  assert.equal(select({trip}).day,2);
});
test('The current guide wins and uses the correct launch intent without modifying the route',()=>{
  const other={...plan,id:'local',startDate:undefined};
  const before=JSON.stringify(other);
  const local=select({trip,details,routes:[other],entries:[{...entry,journeyId:'local'}]});
  assert.deepEqual(local.intent,{journeyId:'local',day:2});
  assert.equal(local.trip,undefined);
  assert.equal(local.end,undefined);
  assert.equal(JSON.stringify(other),before);
  const linked=select({trip,details,entries:[entry]});
  assert.deepEqual(linked.intent,{journeyId:plan.id,day:2,tripId:trip.id});
  assert.equal(linked.complete,1);
  assert.equal(linked.next.id,'b');
  assert.equal(select({trip,details,entries:[{...entry,ownerId:'other'}]}).next.id,'a');
  assert.equal(select({trip,details,entries:[{...entry,deferredStopIds:['b']}]}).next.id,'c');
  assert.equal(select({trip,details,entries:[{...entry,completedStopIds:['a','b','c']}]}).done,true);
});
test('The actual active local walk wins over its edited copy in a linked trip',()=>{
  const edited={...plan,stops:[stops[0],{...stops[1],id:'changed'},stops[2]]};
  const snapshot={...details,route:{...details.route,route:{mapJourney:edited}}};
  const view=select({trip,details:snapshot,routes:[plan],entries:[entry]});
  assert.equal(view.next.id,'b');
  assert.deepEqual(view.intent,{journeyId:plan.id,day:2});
});
test('When a linked trip moves, the new departure sets the day unless guidance is active',()=>{
  const snapshot={...details,route:{dates:{startDate:'2026-12-12'},route:{mapJourney:{...plan,startDate:'2026-12-12'}}}};
  assert.equal(select({trip,details:snapshot}).intent.day,2);
  assert.equal(select({trip:{...trip,startDate:date},details:snapshot,entries:[entry]}).intent.day,2);
});
test('Resumable walks keep progress without reviving expired guidance',()=>{
  const routes=[{...plan,startDate:undefined}];
  const ended={...entry,endedAt:stamp()};
  assert.equal(select({routes,entries:[ended]}).active,false);
  assert.equal(select({routes,entries:[ended]}).next.id,'b');
  assert.equal(select({routes,entries:[entry],now:now+8*3600000}).active,false);
  assert.equal(select({routes,entries:[ended],now:now+24*3600000}),undefined);
  assert.equal(select({routes,entries:[entry],now:now-2*3600000}),undefined);
});
test('A walk duration requires the exact previous stop, owner, order and an unexpired leg',()=>{
  const args={routes:[plan],entries:[entry]};
  rememberWalk(owner,plan,stops,{fetchedAt:stamp(),legs:[{durationSeconds:715}]});
  assert.equal(select(args).walk,12);
  assert.equal(select({...args,now:now+900000}).walk,undefined);
  assert.equal(select({...args,entries:[{...entry,deferredStopIds:['b']}]}).walk,undefined);
  assert.equal(select({...args,owner:'other',entries:[{...entry,ownerId:'other'}]}).walk,undefined);
  assert.equal(select({...args,routes:[{...plan,stops:[{...stops[0],place:{id:'changed'}},...stops.slice(1)]}]}).walk,undefined);
});
test('The outbound flight, ambiguous or stale rows are never labeled as a return',()=>{
  const back={...trip,id:'flight',flightNumber:'XY16',startDate:trip.endDate,originIata:'CDG',destinationIata:'LHR',departureAt:'2026-12-16T11:00:00Z'};
  assert.deepEqual(returnLeg(trip,[trip,back],now),{id:'flight',time:'12:00',minutes:2805});
  assert.equal(returnLeg(trip,[back],Date.parse(back.departureAt)-1000).minutes,1);
  assert.equal(currentTrip([back,trip],owner,[city],Date.parse(back.departureAt)-1000),trip);
  assert.equal(currentTrip([back,trip],owner,[city],Date.parse(back.departureAt)-1000,back.id),back);
  assert.equal(currentTrip([back,trip],owner,[city],Date.parse(back.departureAt)),back);
  for(const items of [[trip],[back,{...back,id:'dup'}],[{...back,userId:'other'}],[{...back,departureAt:'2026-12-16T23:30:00Z'}],[{...back,status:'cancelled'}]])
    assert.equal(returnLeg(trip,items,now),undefined);
  assert.equal(returnLeg(trip,[back],Date.parse(back.departureAt)),undefined);
});
test('Group share counts only today, no currency mixing or unrelated budget estimates',()=>{
  const expenses=[{spentAt:date,currency:'EUR',amount:14.25},{spentAt:trip.startDate,currency:'EUR',amount:25}];
  const group={trip,budget:{currency:'EUR',targetAmount:400},members:[{userId:owner}],expenses};
  assert.deepEqual(dayBudget(trip,date,group),{kind:'group',limit:10000,spent:1425,currency:'EUR'});
  assert.equal(dayBudget(trip,date,{...group,members:[]}),undefined);
  assert.equal(dayBudget(trip,date,{...group,expenses:[...expenses,{...expenses[0],currency:'USD'}]}),undefined);
  const budget={displayTotal:800,displayCurrency:'EUR',city:'Paris',countryCode:'FR',estimate:{days:4}};
  assert.deepEqual(dayBudget(trip,date,null,{...details,budget}),{kind:'estimate',currency:'EUR',limit:20000,spent:0});
  const comparison={currency:'EUR',amount:1240.24,legs:[{city:'Rome',countryCode:'IT',id:'IT-rome'},{city:'Paris',countryCode:'FR',id:'FR-paris'}]};
  const saved={...details,budget:{...budget,comparison}};
  assert.deepEqual(dayBudget(trip,date,null,saved),{kind:'estimate',currency:'EUR',limit:31006,spent:0});
  assert.deepEqual(dayBudget(trip,date,group,saved),{kind:'group',limit:10000,spent:1425,currency:'EUR'});
  assert.equal(dayBudget(trip,date,null,{...saved,ownerId:'someone-else'}),undefined);
  assert.equal(dayBudget(trip,date,null,{...details,budget:{...budget,comparison:{...comparison,currency:'USD'}}}),undefined);
  assert.equal(dayBudget(trip,date,null,{...details,budget:{...budget,city:'Berlin'}}),undefined);
});
test('The exact trip total is shared in cents across days, including the saved multi-city price',()=>{
  const days=['2026-12-13','2026-12-14','2026-12-15','2026-12-16'];
  for(const [total,shares] of [[100.02,[2501,2501,2500,2500]],[99.99,[2500,2500,2500,2499]]]){
    const group={trip,budget:{currency:'EUR',targetAmount:total},members:[{userId:owner}],expenses:[]};
    const budget={displayTotal:500,displayCurrency:'EUR',city:'Paris',countryCode:'FR',estimate:{days:4},
      comparison:{currency:'EUR',amount:total,legs:[{city:'Paris',countryCode:'FR',id:'FR-paris'}]}};
    assert.deepEqual(days.map(day=>dayBudget(trip,day,group).limit),shares);
    assert.deepEqual(days.map(day=>dayBudget(trip,day,null,{...details,budget}).limit),shares);
    assert.equal(dayBudget(trip,'2026-12-14T18:00:00Z',group),undefined);
  }
});
test('Per-day cents add up to the price shown in the itinerary even at half-cent boundaries',()=>{
  const {createBudgetCockpitIntent}=require('../mobile/src/lib/budgetCockpitIntent.ts');
  const {CITY_BENCHMARKS}=require('../lib/country-intelligence/city-benchmarks.ts');
  const price=new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',maximumFractionDigits:2});
  for(const row of CITY_BENCHMARKS){
    for(const [days,people] of [[1,5],[3,1],[7,1],[9,5]]){
      const budget=createBudgetCockpitIntent(row,days,people,'GBP',null,owner);
      const current={...trip,destinationCode:row.code,destinationCity:row.city.en,startDate:'2026-12-01',endDate:'2026-12-0'+days};
      let sum=0;
      for(let i=1;i<=days;i++)sum+=dayBudget(current,'2026-12-0'+i,null,{...details,budget}).limit;
      assert.equal(price.format(sum/100),price.format(budget.displayTotal),row.id+' '+days+' days');
    }
  }
});
test('A saved estimate without a rate retains the original GBP amount, never a made-up conversion',()=>{
  const {createBudgetCockpitIntent,validateBudgetCockpitIntent}=require('../mobile/src/lib/budgetCockpitIntent.ts');
  const {CITY_BENCHMARKS}=require('../lib/country-intelligence/city-benchmarks.ts');
  const source=CITY_BENCHMARKS.find(item=>item.city.en==='Paris');
  const budget=createBudgetCockpitIntent(source,4,2,'TRY',null,owner);
  assert.equal(validateBudgetCockpitIntent(budget),true);
  assert.equal(budget.displayTotal,null);
  const pieces=[13,14,15,16].map(d=>dayBudget(trip,'2026-12-'+d,null,{...details,budget}));
  assert.ok(pieces.every(item=>item?.currency==='GBP'&&item.kind==='estimate'));
  assert.equal(pieces.reduce((sum,item)=>sum+item.limit,0),Math.round(budget.estimate.total*100));
  assert.equal(dayBudget(trip,date,null,{...details,budget:{...budget,ownerId:'other'}}),undefined);
});
test('Stale saves and resets cannot replace a changed budget, even after a temporary read failure',()=>{
  let raw=null,writes=0,denied=false;
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,writable:true,value:{
    getItem(){if(denied)throw Error('denied');return raw;},setItem(k,v){writes++;raw=v;},
  }});
  try{
    const value={limit:21000,spent:3300,currency:'EUR'},changed={...value,spent:4500};
    assert.equal(saveDayPocket(owner,'a',date,value,{previous:undefined}),true);
    denied=true;
    const unknown=dayPocket(owner,'a',date);
    denied=false;
    assert.equal(saveDayPocket(owner,'a',date,changed,{previous:unknown}),false);
    assert.equal(saveDayPocket(owner,'a',date,changed,{previous:undefined}),false);
    assert.equal(writes,1);
    assert.equal(saveDayPocket(owner,'b',date,value),true);
    assert.equal(saveDayPocket(owner,'a',date,changed,{previous:value}),true);
    assert.equal(saveDayPocket(owner,'a',date,undefined,{previous:value}),false);
    assert.equal(saveDayPocket(owner,'a',date,value,{previous:value}),false);
    assert.equal(writes,3);
    assert.equal(dayPocket(owner,'a',date).spent,4500);
    assert.equal(saveDayPocket(owner,'a',date,undefined,{previous:changed}),true);
    assert.equal(saveDayPocket(owner,'a',date,value,{previous:changed}),false);
    assert.equal(dayPocket(owner,'b',date).spent,3300);
  }finally{
    if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else delete globalThis.localStorage;
  }
});
test('Daily personal totals are owner, day and route specific and never overwrite damaged storage',()=>{
  const storage=new Map();
  globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
  try{
    assert.equal(readAmount('0,01'),1);
    assert.equal(readAmount(' 12.59 '),1259);
    for(const s of ['','-20','1.003','2e2','Infinity','1,2,3'])assert.equal(readAmount(s),undefined);
    const value={limit:10000,spent:1500,currency:'EUR'};
    assert.equal(saveDayPocket(owner,'scope',date,value),true);
    assert.equal(dayPocket(owner,'scope',date).limit,value.limit);
    assert.equal(dayPocket(owner,'scope',trip.endDate),undefined);
    assert.equal(dayPocket(owner,'other',date),undefined);
    assert.equal(dayPocket(null,'scope',date),undefined);
    assert.equal(saveDayPocket(owner,'scope',date),true);
    assert.equal(dayPocket(owner,'scope',date),undefined);
    const key=storage.keys().next().value;
    for(const broken of ['broken','',JSON.stringify([{...value,currency:['EUR'],scope:'scope',date}])]){
      storage.set(key,broken);
      assert.equal(dayPocket(owner,'scope',date),null);
      assert.equal(saveDayPocket(owner,'scope',date,value),false);
      assert.equal(storage.get(key),broken);
    }
    storage.set('l2t:journey-progress:v1:owner',JSON.stringify({version:1,ownerId:owner,entries:[entry]}));
    assert.equal(readStoredJourneyProgress(owner)[0].journeyId,'plan');
    assert.deepEqual(readStoredJourneyProgress('other'),[]);
  } finally {delete globalThis.localStorage;}
});

const progress=require('../mobile/src/lib/journeyProgress.ts');
const {closeTravelPlan,tripSummary}=require('../mobile/src/lib/journeyCompletion.ts');
const {createMapJourney,addJourneyStop}=require('../mobile/src/lib/mapJourney.ts');

function walkTest(title,fn){
  test(title,async()=>{
    const store=new Map();
    globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
    globalThis.window=new EventTarget();
    const point=city.center;
    let route=createMapJourney({city:city.name,center:point,dayCount:3});
    for(let day=1;day<=3;day++)route=addJourneyStop(route,{
      id:'node/'+day,name:'Musée '+day,category:'museum',hours:null,address:null,free:null,accessible:null,
      website:null,description:null,representedCountry:null,sourceUrl:'https://www.openstreetmap.org/node/'+day,
      fetchedAt:new Date().toISOString(),...point,latitude:point.latitude+.005*day,
    },day,{durationMinutes:45});
    const t=Date.now()-10000;
    const visit=day=>{
      const start=progress.startJourneyProgress(owner,route,day,t+day*100);
      const id=route.stops.find(s=>s.day===day).id;
      return progress.completeJourneyStop(owner,route,day,id,true,Date.parse(start.startedAt)+30);
    };
    const home=()=>travelDay({owner,cities:[city],routes:[route],entries:readStoredJourneyProgress(owner),now:Date.now()});
    try{await fn({store,route,home,visit});}finally{delete globalThis.localStorage;delete globalThis.window;}
  });
}
walkTest('Finishing the final day is explicit, keeps history and cannot resurface until a real restart',async({route,home,visit})=>{
  visit(1);
  assert.equal(home().done,true);
  assert.ok(!home().finalStart);
  visit(2);const last=visit(3);
  assert.equal(home().finalStart,last.startedAt);
  assert.equal(tripSummary(owner,route).visits,3);
  const args={owner,started:last.startedAt,plan:route,inScope:()=>true};
  await closeTravelPlan(args);
  assert.equal(home(),undefined);
  assert.equal(readStoredJourneyProgress(owner).length,3);
  assert.equal(tripSummary(owner,route).visits,3);
  assert.equal(tripSummary('other',route).visits,0);
  progress.startJourneyProgress(owner,route,1);
  assert.equal(home().active,true);
  assert.equal(home().day,1);
  assert.equal(tripSummary(owner,route).visits,2);
});
walkTest('Reusing an itinerary keeps earlier visits in history but outside the new trip summary',({route,visit})=>{
  const last=visit(1);
  const end=Date.parse(last.endedAt);
  const zone='Europe/Istanbul';
  assert.equal(tripSummary(owner,route,tripClock(end,zone).date,zone).visits,1);
  assert.equal(tripSummary(owner,route,tripClock(end+86400000,zone).date,zone).visits,0);
  assert.equal(tripSummary(owner,route).visits,1);
});
walkTest('No false completion when account, remote confirmation or the guide changes',async({route,home,visit})=>{
  const last=visit(3);
  const record={...trip,updatedAt:stamp()};
  const args={owner,trip:record,started:last.startedAt,plan:route,inScope:()=>true};
  let calls=0;
  const save=async()=>{calls++;return {...record,status:'completed'};};
  await assert.rejects(closeTravelPlan({...args,trip:{...record,userId:'stranger'},persist:save}));
  await assert.rejects(closeTravelPlan({...args,started:'stale',persist:save}));
  await assert.rejects(closeTravelPlan({...args,inScope:()=>false,persist:save}));
  assert.equal(calls,0);
  await assert.rejects(closeTravelPlan({...args,persist:async()=>record}));
  await assert.rejects(closeTravelPlan({...args,persist:async()=>{throw Error('conflict');}}));
  assert.equal(home().finalStart,last.startedAt);
  let current=true;
  await assert.rejects(closeTravelPlan({...args,inScope:()=>current,persist:async()=>{current=false;return save();}}));
  assert.equal(home().finalStart,last.startedAt);
  assert.deepEqual(await closeTravelPlan({...args,persist:save}),{deviceSaved:true});
  assert.equal(home(),undefined);
});
walkTest('Storage failure keeps local trip visible and reports partial remote completion',async({route,home,visit})=>{
  const last=visit(3),record={...trip,updatedAt:stamp()};
  const args={owner,started:last.startedAt,plan:route,inScope:()=>true};
  globalThis.localStorage.setItem=()=>{throw Error('full');};
  await assert.rejects(closeTravelPlan(args));
  assert.equal(home().finalStart,last.startedAt);
  assert.deepEqual(await closeTravelPlan({...args,trip:record,persist:async()=>({...record,status:'completed'})}),{deviceSaved:false});
});

const {imminentTrip,departureInfo,leaveForAirport,tomorrowPreview}=require('../mobile/src/lib/travelDay.ts');
test('preparation counts in local calendar days and excludes foreign, closed and distant trips',()=>{
  const future={...trip,startDate:'2026-12-16',status:'upcoming'};
  const preview=(list,routes=[],entries=[])=>imminentTrip(list,owner,[city],routes,entries,now);
  assert.equal(preview([future]).until,2);
  assert.equal(preview([{...future,userId:'other'},{...future,status:'completed'},{...future,status:'cancelled'},
    {...future,startDate:'2026-12-22',endDate:'2026-12-26'},trip]),undefined);
  const upcomingPlan={...plan,startDate:'2026-12-15'};
  const selected=preview([future],[upcomingPlan]);
  assert.equal(selected.until,1);
  assert.equal(selected.next.id,'a');
  assert.equal(selected.intent.day,2);
  assert.equal(preview([],[upcomingPlan],[{...entry,tripFinishedAt:stamp()}]),undefined);
  assert.equal(preview([future],[{...upcomingPlan,startDate:future.startDate}]).trip.id,future.id);
});
test('airport timing crosses midnight in the origin time zone and ignores incomplete flight data',()=>{
  const row={...trip,originIata:'IST',startDate:'2026-12-15',departureAt:'2026-12-14T22:10:00.000Z'};
  const dep=departureInfo(row,now);
  assert.equal(dep.minutes,595);
  assert.equal(dep.local.time.slice(0,5),'01:10');
  const leave=leaveForAirport(dep,45,120,now);
  assert.equal(leave.time.slice(0,5),'22:25');
  assert.equal(leave.date,'2026-12-14');
  assert.equal(leave.minutes,430);
  assert.equal(leaveForAirport(dep,45,120,leave.at+60000).minutes,-1);
  assert.equal(leaveForAirport(dep,-1,60,now),undefined);
  assert.equal(leaveForAirport(dep,35,800,now),undefined);
  assert.equal(leaveForAirport(dep,0,0,now),undefined);
  for(const patch of [{flightLookupManaged:true},{departureAt:null},{departureAt:'invalid'},{startDate:date},
    {status:'cancelled'},{originIata:'XXX'},{destinationIata:'IST'}])assert.equal(departureInfo({...row,...patch},now),undefined);
  assert.equal(departureInfo(row,dep.at),undefined);
  assert.equal(imminentTrip([row],owner,[city],[],[],Date.parse('2026-12-14T21:05Z')).until,0);
  const west={...row,destinationIata:'JFK',destinationCity:'New York',destinationCode:'US'};
  assert.equal(imminentTrip([west],owner,[],[],[],dep.at-60000).until,0);
  for(const minutes of [0,1,360,420]){
    assert.equal(imminentTrip([west],owner,[],[],[],dep.at+minutes*60000),undefined);
  }
});
test('the next day is offered in the evening or after finishing, without skipping an empty day',()=>{
  const next={...stops[0],id:'tomorrow',day:3,durationMinutes:60};
  const route={...plan,stops:[...stops,next]};
  const day=select({routes:[route],entries:[entry]});
  assert.equal(tomorrowPreview(day),undefined);
  const tomorrow=tomorrowPreview({...day,done:true});
  assert.equal(tomorrow.intent.day,3);
  assert.equal(tomorrow.visit,60);
  assert.equal(tomorrowPreview({...day,local:{...day.local,time:'18:02'}}).first.id,next.id);
  assert.equal(tomorrowPreview({...day,day:4,done:true}),undefined);
  assert.equal(tomorrowPreview({...day,plan,done:true}),undefined);
  assert.equal(tomorrowPreview({...day,unreadable:true,done:true}),undefined);
});

test('reusing a saved plan on a later linked trip starts with clean stops without deleting old visits',()=>{
  const oldStamp='2026-11-13T12:00:00.000Z';
  const closed={...entry,startedAt:'2026-11-13T09:00:00.000Z',endedAt:oldStamp,updatedAt:oldStamp,
    expiresAt:'2026-11-13T17:00:00.000Z',completedStopIds:['a','b','c']};
  const entries=[closed,{...closed,day:4,tripFinishedAt:oldStamp}];
  const projection=select({trip,details,routes:[plan],entries});
  assert.equal(projection.next.id,'a');
  assert.equal(projection.day,2);
  assert.equal(projection.complete,0);
  assert.equal(entries[1].tripFinishedAt,oldStamp);
  assert.equal(select({trip,details,entries:[entry]}).complete,1);
});

test('shortening a linked trip never suggests stops after its last day',()=>{
  const short={...trip,endDate:date};
  const mapJourney={...plan,stops:[...stops,{...stops[0],id:'future',day:3,durationMinutes:20}]};
  const agenda={...details,route:{...details.route,route:{mapJourney}}};
  const result=select({trip:short,details:agenda,now:stamp(7)});
  assert.ok(result);
  assert.equal(tomorrowPreview(result),undefined);
  assert.equal(tomorrowPreview({...result,trip}).first.id,'future');
});
