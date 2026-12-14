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
  assert.equal(dayBudget(trip,date,null,{...details,budget:{...budget,city:'Berlin'}}),undefined);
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
    storage.set(key,'broken');
    assert.equal(saveDayPocket(owner,'scope',date,value),false);
    assert.equal(storage.get(key),'broken');
    storage.set('l2t:journey-progress:v1:owner',JSON.stringify({version:1,ownerId:owner,entries:[entry]}));
    assert.equal(readStoredJourneyProgress(owner)[0].journeyId,'plan');
    assert.deepEqual(readStoredJourneyProgress('other'),[]);
  } finally {delete globalThis.localStorage;}
});
