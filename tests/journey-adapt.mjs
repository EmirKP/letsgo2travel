import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const j=require('../mobile/src/lib/mapJourney.ts');
const a=require('../mobile/src/lib/journeyAdapt.ts');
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
