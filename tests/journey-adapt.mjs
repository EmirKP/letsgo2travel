import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const j=require('../mobile/src/lib/mapJourney.ts');
const a=require('../mobile/src/lib/journeyAdapt.ts');
const {dayAdvice,weatherClock,destinationDate,canVisit,planDelta}=require('../mobile/src/lib/journeyAdvice.ts');
const point={latitude:48.86,longitude:2.35};
const venue=(n,category='museum',extra={})=>({
  ...point,latitude:point.latitude+n*.0001,id:'node/'+n,name:'Paris '+n,category,hours:null,address:null,website:null,
  free:null,accessible:null,description:null,representedCountry:null,sourceUrl:'https://www.openstreetmap.org/node/'+n,
  fetchedAt:new Date().toISOString(),...extra,
});
function sample(){
  let plan=j.createMapJourney({city:'Paris',center:point,dayCount:2,startDate:'2027-06-21'});
  plan=j.addJourneyStop(plan,venue(1),1,{durationMinutes:45});
  plan=j.addJourneyStop(plan,venue(2,'park',{group:'nature'}),1,{durationMinutes:40,note:'Take the pass'});
  plan=j.addJourneyStop(plan,venue(3),1,{durationMinutes:60,priority:'high'});
  plan=j.addJourneyStop(plan,venue(4),1,{durationMinutes:30,fixedTime:'16:40'});
  plan=j.addJourneyStop(plan,venue(5),1,{durationMinutes:60});
  plan=j.addJourneyStop(plan,venue(6),2);
  return {journey:plan,day:1,completedIds:['node/1'],nextId:'node/2'};
}

const reading=(time,extra={})=>({localTime:'2027-06-21T'+time,timeZone:'Europe/Paris',temperature:18,weatherCode:0,precipitation:0,...extra});
const instant=time=>Date.parse('2027-06-21T'+time+':00+02:00');
const tip=(context,time,extra={},low=false)=>dayAdvice({...context,active:true},reading(time,extra),instant(time),low);
const walking=()=>({mode:'walking',fromId:'node/1',toId:'node/2',durationMinutes:35,
  sourceUrl:'https://www.openstreetmap.org/',fetchedAt:new Date().toISOString()});

test('advice reads local time at destination, rejects stale or wrong-day weather, and never edits protected or completed stops',()=>{
  const context=sample(), rain={weatherCode:61};
  assert.deepEqual(weatherClock(reading('10:00'),instant('10:05')),{date:'2027-06-21',minute:605});
  for(const item of [reading('08:59'),reading('10:06'),reading('10:00',{timeZone:'invalid'}),reading('10:00',{temperature:NaN})]){
    assert.equal(weatherClock(item,instant('10:00')),undefined);
  }
  assert.equal(tip(context,'10:00',rain).reason,'rain');
  assert.equal(tip(context,'10:00',{precipitation:1}).edit.target.place.id,'node/2');
  assert.equal(destinationDate({...context,day:2}),'2027-06-22');
  assert.equal(tip({...context,day:2},'12:15',{},true),undefined);
  assert.equal(tip({...context,nextId:'node/3'},'10:00',rain,true),undefined);
  const done={...context,completedIds:context.journey.stops.map(s=>s.place.id)};
  assert.equal(tip(done,'10:00',rain,true),undefined);
});
test('local precipitation or heat offers a reversible indoor-first order without losing a stop',()=>{
  const context=sample();
  const following=context.journey.stops[2];
  following.priority='normal';
  const before=JSON.stringify(context);
  for(const [condition,reason] of [[{weatherCode:71},'rain'],[{precipitation:.2},'rain'],[{temperature:32},'heat']]){
    const suggestion=tip(context,'10:00',condition);
    assert.equal(suggestion.reason,reason);
    const {first,second,preview}=suggestion.order;
    assert.equal(first.id,following.id);
    assert.equal(second.note,'Take the pass');
    assert.deepEqual(j.journeyDayStops(preview,1).map(s=>s.place.id),['node/1','node/3','node/2','node/4','node/5']);
    assert.deepEqual(j.journeyDayStops(preview,2),j.journeyDayStops(context.journey,2));
    assert.equal(j.validateMapJourney(preview),true);
    assert.equal(JSON.stringify(context),before);
  }
  assert.equal(tip(context,'10:00',{temperature:31}),undefined);
  assert.equal(tip({...context,deferredStopIds:[following.id]},'10:00',{weatherCode:61}).order,undefined);
  assert.equal(tip({...context,completedIds:['node/1','node/3']},'10:00',{weatherCode:61}).order,undefined);
  for (const patch of [{priority:'high'},{fixedTime:'11:30'},{place:{...following.place,hours:'Mo off'}},
    {place:{...following.place,category:'park'}}]){
    const plan=structuredClone(context);
    Object.assign(plan.journey.stops[2],patch);
    assert.equal(tip(plan,'10:00',{temperature:36}).order,undefined);
  }
  assert.equal(dayAdvice({...context,active:true},reading('06:00',{temperature:35}),instant('10:00'),false),undefined);
});
test('indoor-first advice checks the next reservation from the destination clock',()=>{
  const context=sample(), heat={temperature:35};
  context.journey.stops[2].priority='normal';
  const late=tip(context,'16:00',heat);
  assert.equal(late.reason,'heat');
  assert.equal(late.edit.mode,'rain');
  assert.equal(late.order,undefined,'100 minutes of visits cannot fit before 16:40');
  assert.ok(tip(context,'14:00',heat).order);
  const walk={...walking(),fromId:'node/2',toId:'node/4',durationMinutes:65};
  assert.equal(tip({...context,scheduleLegs:[walk]},'14:00',heat).order,undefined);
  const extra=j.moveJourneyStop(context.journey,context.journey.stops[4].id,1,3);
  assert.equal(tip({...context,journey:extra},'14:00',heat).order,undefined,'another visit before the booking');
  context.journey.stops[1].place.hours='Mo 09:00-15:00,16:30-19:00';
  assert.equal(tip(context,'14:00',{weatherCode:61}).order,undefined,'the park reopens too late');
});
test('closing times take priority and never invent hours from holidays, overlapping windows or midnight',()=>{
  const context=sample(),next=context.journey.stops[1];
  next.place.hours='Mo 09:00-10:25,14:00-18:00';
  const closing=tip(context,'10:00',{precipitation:1});
  assert.equal(closing.reason,'closing');
  assert.equal(closing.time,'10:25');
  assert.equal(closing.edit.mode,'swap');
  assert.equal(tip(context,'19:10').reason,'closed');
  assert.equal(tip(context,'11:00'),undefined);
  next.place.hours='Mo off';
  assert.equal(tip(context,'10:00').reason,'closed');
  next.place.hours='Mo 09:00-10:25';
  next.priority='high';
  assert.equal(tip(context,'10:00').edit,undefined);
  for(const hours of [null,'24/7','Mo 08:00-10:30; PH off','Mo 09:00-10:30; Mo 09:00-15:00']){
    next.place.hours=hours;
    assert.equal(tip(context,'10:00'),undefined);
  }
});
test('long walks and lateness depend on validated walking legs and actual progress',()=>{
  const context={...sample(),scheduleLegs:[walking()]};
  assert.deepEqual(tip(context,'10:15'),{reason:'walk',minutes:35,edit:{mode:'break',minutes:20,preferred:'cafe'}});
  assert.deepEqual(tip(context,'10:50'),{reason:'delay',minutes:30,edit:{mode:'short',minutes:30}});
  assert.equal(tip({...context,nextId:'node/5'},'10:50'),undefined);
  assert.equal(tip({...context,completedIds:['node/1','node/3']},'10:50')?.reason,'walk');
  assert.equal(tip(sample(),'10:50'),undefined);
  context.scheduleLegs[0].fetchedAt='2000-01-01T00:00:00Z';
  assert.equal(tip(context,'10:50'),undefined);
});
test('meal, budget and sunset hints respect existing meals, admission and weather',()=>{
  const context=sample();
  assert.deepEqual(tip(context,'12:20').edit,{mode:'break',minutes:45,preferred:'restaurant'});
  assert.equal(tip(context,'12:20',{},true).reason,'budget');
  context.journey.stops[1].place.free=true;
  assert.equal(tip(context,'12:20',{},true).reason,'lunch');
  context.journey.stops[0].place.category='restaurant';
  assert.equal(tip(context,'12:20'),undefined);
  const sunset=tip(context,'21:00');
  assert.equal(sunset.reason,'sunset');
  assert.match(sunset.time,/^21:\d\d$/);
  assert.notEqual(tip(context,'21:00',{precipitation:1})?.reason,'sunset');
});
test('free alternatives require explicit free admission, fit known windows and show visit-time differences only',()=>{
  const context={...sample(),active:true};
  const places=[venue(7),venue(8,'park',{free:false}),venue(9,'park',{free:true,hours:'Mo 09:00-11:00'}),venue(10,'cafe',{free:true})];
  const ranked=a.rankedAlternatives('free',places,context.journey.center,context.journey);
  assert.deepEqual(ranked.map(r=>r.place.id),['node/9']);
  for(const candidate of [places[0],places[1],places[3]]){
    assert.equal(a.adaptPlace(context,'free',candidate,context.nextId),undefined);
    assert.equal(a.adaptPlace(context,'swap',candidate,context.nextId,undefined,{freeOnly:true}),undefined);
  }
  const draft=a.adaptPlace(context,'free',places[2],context.nextId);
  assert.deepEqual(planDelta(context,draft.preview),{before:235,after:235,count:5});
  assert.equal(canVisit(context,draft.preview,draft.inserted,{date:'2027-06-21',minute:600}),true);
  assert.equal(canVisit(context,draft.preview,draft.inserted,{date:'2027-06-21',minute:625}),false);
  const food=a.adaptPlace(context,'break',venue(15,'restaurant'),undefined,undefined,{preferred:'restaurant',minutes:45});
  assert.deepEqual(planDelta(context,food.preview),{before:235,after:280,count:6});
  assert.equal(context.journey.stops[1].place.id,context.nextId);
});

test('rain and one-tap swap preview new places without editing history, manual notes, other days or protected stops',()=>{
  const context=sample(), original=structuredClone(context.journey);
  const {next,flexible}=a.remainingDay(context);
  assert.equal(next.place.id,'node/2');
  assert.deepEqual(flexible.filter(a.rainTarget).map(s=>s.place.id),['node/2']);
  assert.equal(a.discoveryGroup('rain',next),'culture');
  assert.equal(a.discoveryGroup('swap',next),'nature');
  for(const id of ['node/1','node/3','node/4','node/6']){
    assert.equal(a.adaptPlace(context,'swap',venue(7),id),undefined);
  }
  assert.equal(a.adaptPlace(context,'rain',venue(7,'park'),next.place.id),undefined);
  assert.equal(a.adaptPlace(context,'rain',venue(7),'node/5'),undefined);
  assert.equal(a.adaptPlace(context,'swap',venue(6),next.place.id),undefined);
  const swap=a.adaptPlace(context,'rain',venue(7),next.place.id);
  assert.ok(j.validateMapJourney(swap.preview));
  const day=j.journeyDayStops(swap.preview,1);
  assert.deepEqual(day.map(s=>s.place.id),['node/1','node/7','node/3','node/4','node/5']);
  assert.equal(day[1].durationMinutes,40);
  assert.equal(day[1].note,'Take the pass');
  assert.notEqual(day[1].id,next.id);
  assert.equal(day[1].sourceUrl,venue(7).sourceUrl);
  assert.deepEqual(day[0],original.stops[0]);
  assert.deepEqual(day.slice(2),original.stops.slice(2,5));
  assert.deepEqual(j.journeyDayStops(swap.preview,2),j.journeyDayStops(original,2));
  assert.deepEqual(context.journey,original);
  next.noteOrigin={text:next.note,locale:'en'};
  assert.equal(j.journeyDayStops(a.adaptPlace(context,'swap',venue(8),next.place.id).preview,1)[1].note,'');
});

test('break adds twenty minutes before the actual next unvisited stop including after a defer',()=>{
  const context=sample();context.nextId='node/5';
  const candidate=a.adaptPlace(context,'break',venue(7,'cafe'));
  const day=j.journeyDayStops(candidate.preview,1);
  assert.deepEqual(day.map(s=>s.place.id),['node/1','node/2','node/3','node/4','node/7','node/5']);
  assert.equal(day[4].durationMinutes,20);
  assert.equal(day[3].fixedTime,'16:40');
  context.journey.stops[3].fixedTime='11:42';
  assert.equal(j.scheduleJourneyDay(context.journey,1).issues.includes('reservation-conflict'),false);
  context.nextId='node/2';
  assert.equal(a.adaptPlace(context,'break',venue(8,'cafe')),undefined);
});

test('a break cannot make a later stop miss its opening window or overflow a full journey',()=>{
  const context=sample();
  context.journey.stops[1].place.hours='09:00-10:30';
  assert.equal(j.scheduleJourneyDay(context.journey,1).issues.includes('closed'),false);
  assert.equal(a.adaptPlace(context,'break',venue(8,'cafe')),undefined);
  const full=sample();
  const stops=full.journey.stops;
  for(let n=stops.length;n<j.MAX_JOURNEY_STOPS;n++){
    stops.push({...stops[5],id:'extra-'+n,order:n-5,place:venue(100+n)});
  }
  assert.equal(j.validateMapJourney(full.journey),true);
  assert.equal(a.adaptPlace(full,'break',venue(8,'cafe')),undefined);
  assert.equal(a.adaptPlace(full,'swap',venue(8),'node/2').preview.stops.length,j.MAX_JOURNEY_STOPS);
});
test('time saving is proportional and bounded, preserving every stop and protected duration',()=>{
  const context=sample();
  const {preview,saving,total}=a.shorterVisits(context,40);
  assert.equal(saving,40);assert.equal(total,80);
  assert.deepEqual(preview.stops.map(s=>s.durationMinutes),[45,25,60,30,35,60]);
  assert.deepEqual(preview.stops.map(s=>s.id),context.journey.stops.map(s=>s.id));
  assert.deepEqual(a.shorterVisits(context,140).preview.stops.map(s=>s.durationMinutes),[45,10,60,30,10,60]);
  assert.equal(a.shorterVisits(context,-15),undefined);
  assert.equal(a.shorterVisits({...context,completedIds:['node/1','node/2','node/5']},60),undefined);
  assert.deepEqual(context.journey.stops.map(s=>s.durationMinutes),[45,40,60,30,60,60]);
});
test('discovery ranking excludes existing venues, distant cafes and unsuitable categories',()=>{
  const {journey}=sample();
  const items=[venue(1),venue(7,'cafe',{name:' Paris 1 '}),venue(8,'park'),venue(9),venue(10,'cafe'),venue(11,'cafe',{latitude:49}),venue(12,'viewpoint')];
  const ids=kind=>a.rankedAlternatives(kind,items,point,journey).map(item=>item.place.id);
  assert.deepEqual(ids('rain'),['node/9','node/10']);
  assert.deepEqual(ids('break'),['node/10']);
  assert.deepEqual(ids('sunset'),['node/12','node/8']);
  assert.deepEqual(ids('swap'),['node/8','node/9','node/10','node/12']);
});
test('sunset uses destination civil time, correct season, date-line handling and no fabricated polar/unknown result',()=>{
  const summer=a.sunsetMinute('2027-06-21',point,'Europe/Paris');
  const winter=a.sunsetMinute('2027-12-21',point,'Europe/Paris');
  assert.ok(summer>21*60+45&&summer<22*60);
  assert.ok(winter>16*60+45&&winter<17*60+15);
  assert.equal(a.sunsetMinute('2027-06-21',point,'bad/zone'),null);
  assert.equal(a.sunsetMinute('2027-02-30',point,'Europe/Paris'),null);
  assert.equal(a.sunsetMinute('2027-06-21',{latitude:78,longitude:15},'Arctic/Longyearbyen'),null);
  const dateline=a.sunsetMinute('2027-01-01',{latitude:1.87,longitude:-157.4},'Pacific/Kiritimati');
  assert.ok(dateline>=18*60&&dateline<19*60);
  const context=sample();context.day=2;
  const slot=a.sunsetSlot(context,'Europe/Paris',Date.parse('2027-06-20T18:00:00Z'));
  assert.equal(slot.date,'2027-06-22');assert.equal(slot.sunset-slot.start,20);
  assert.equal(a.sunsetSlot(context,'Europe/Paris',Date.parse('2027-06-22T20:00:00Z')),undefined);
  assert.equal(a.sunsetSlot(context,'Europe/Paris',Date.parse('2027-06-23T09:00:00Z')),undefined);
  const result=a.adaptPlace(context,'sunset',venue(8,'viewpoint'),undefined,slot.start);
  assert.equal(result.fixedTime,j.formatJourneyTime(slot.start));
  assert.equal(j.journeyDayStops(result.preview,2).at(-1).fixedTime,result.fixedTime);
  assert.equal(a.adaptPlace(sample(),'sunset',venue(8,'viewpoint'),undefined,16*60+30),undefined);
});
