import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import * as geo from 'd3-geo';
const require=createRequire(import.meta.url);
function device(){
  const stats = { polygons:0, loads:0 };
  const files=new Map(),cache=new Map();
  const storage={getItem:k=>files.get(k)??null,setItem:(k,v)=>files.set(k,v),removeItem:k=>files.delete(k)};
  const fixtures={
    'd3-geo':{...geo,geoContains:(shape,point)=>{ stats.polygons++; return geo.geoContains(shape,point); }},
    '../data/locationBounds.json':{default:require('../mobile/src/data/locationBounds.json')},
    '../data/locationCountries.json':{default:require('../mobile/src/data/locationCountries.json')},
    '../data/visitCoasts.json':{default:require('../mobile/src/data/visitCoasts.json')},
    '../data/countryIso':{alpha3FromAlpha2:id=>require('../mobile/src/data/iso3166.json').find(c=>c.alpha2===id)?.alpha3||''},
    './journeyStamps':{readJourneyStamps:()=>[{date:'2026-12-20'}]},
    './travelJournal':{readJournal:()=>({entries:[{entryDate:'2026-12-21'}]})},
  };
  function load(id){
    if(id==='../data/locationCountries.json')stats.loads++;
    if(Object.hasOwn(fixtures,id))return fixtures[id];
    if(cache.has(id))return cache.get(id);
    const js=ts.transpileModule(readFileSync('mobile/src/lib/'+id+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const result={};cache.set(id,result);
    new Function('exports','require','localStorage',js)(result,load,storage);
    return result;
  }
  return {seals:load('./visitSeal'),goals:load('./explorerGoals'),keys:load('./guestPassportKeys'),files,stats};
}
test('On-device stamps skip polygons outside all boxes, reject water in boxes and retain date-line and edge checks',async t=>{
  const now=Date.now(), checks=[];
  const find=async(latitude,longitude)=>{
    const {seals,stats}=device();
    const result=await seals.resolveVisit({coords:{latitude,longitude,accuracy:20},timestamp:now},now);
    checks.push({...stats,code:result?.code??null});
  };
  // French overseas territories make the box span (0,0), a point in the sea.
  for(const point of [[-30,-130],[0,0],[50.85,4.35],[48.8566,2.3522],[39.93,32.85],[40.76,-111.89],[-37.78,175.28],[55.75,37.62]])await find(...point);
  t.diagnostic(JSON.stringify(checks));
  assert.deepEqual(checks.map(row=>row.code),[null,null,'BEL','FRA','TUR','USA','NZL','RUS']);
  assert.deepEqual(checks[0],{polygons:0,loads:0,code:null});
  assert.deepEqual(checks[1],{polygons:1,loads:1,code:null});
  for(const row of checks.slice(2))assert.ok(row.polygons>=17 && row.polygons<=30);
});
test('One-off visit requires a fresh, precise, inland position and stores no device location',async()=>{
  const {seals}=device(),now=Date.now();
  const find=(latitude,longitude,accuracy=20,timestamp=now)=>seals.resolveVisit({coords:{latitude,longitude,accuracy},timestamp},now);
  const belgium=await find(50.85,4.35);
  assert.equal(belgium.code,'BEL');
  assert.deepEqual(Object.keys(belgium),['code','date']);
  assert.equal((await find(48.8566,2.3522)).code,'FRA');
  for(const args of [[0,0],[NaN,4],[91,0],[40,400],[50,4,1200],[50,4,0],[50,4,25,now-60000],[50,4,25,now+10000]])assert.equal(await find(...args),null);
});
test('Precise coastal fixes retain Istanbul and Dubai landmarks but reject open water and uncertain fixes',async()=>{
  const {seals}=device(),now=Date.now();
  const find=(latitude,longitude,accuracy=22)=>seals.resolveVisit({coords:{latitude,longitude,accuracy},timestamp:now},now);
  for(const [lat,lon] of [[41.005385,28.976825],[41.011951,28.983604],[41.008333,28.98],[41.036944,28.985833]])
    assert.equal((await find(lat,lon))?.code,'TUR',String(lat));
  for(const [lat,lon] of [[25.197222,55.274167],[25.23553,55.30032]])
    assert.equal((await find(lat,lon))?.code,'ARE',String(lat));
  for(const [lat,lon] of [[41.02,29],[41.04,29.02],[40.98,28.98],[25.20,55.18]])
    assert.equal(await find(lat,lon),null);
  assert.equal(await find(41.01,28.98,601),null);
});
test('Duplicate, private, removable seals and local wonder marks stay bound to the account',()=>{
  const {seals,goals,keys,files}=device();
  const first={code:'BEL',date:'2026-12-12'};
  seals.updateVisitSeal('owner', {...first,longitude:25});
  assert.deepEqual(seals.updateVisitSeal('owner',{code:'BEL',date:'2026-12-20'}),[first]);
  assert.deepEqual(seals.readVisitSeals('other'),[]);
  assert.deepEqual(seals.readVisitSeals(null),[]);
  assert.equal([...files.values()].join('').includes('longitude'),false);
  assert.deepEqual(seals.updateVisitSeal('owner',first,true),[]);
  seals.updateVisitSeal('owner',first);
  seals.updateVisitSeal(null,first);
  assert.deepEqual(goals.markWonder('owner','ITA',true),['ITA']);
  assert.deepEqual(goals.readWonders('other'),[]);
  assert.throws(()=>goals.markWonder('owner','ZZZ',true));
  assert.equal(keys.clearDevicePassport('owner'),true);
  assert.deepEqual(goals.readWonders('owner'),[]);
  assert.deepEqual(seals.readVisitSeals('owner'),[]);
  assert.deepEqual(seals.readVisitSeals(null),[first]);
  files.set(keys.visitKey('owner'),'broken');
  assert.throws(()=>seals.updateVisitSeal('owner',first));
  assert.equal(files.get(keys.visitKey('owner')),'broken');
});
test('Personal journal achievements count distinct recorded days without leaking entries into the result',()=>{
  const {goals}=device();
  const entries=['2026-11-01','2026-12-01','2026-12-01','2026-12-02','2026-12-15','2026-12-30','2026-12-32',''].map(entryDate=>({entryDate,note:'private'}));
  assert.deepEqual(goals.journalDays(entries,'2026-12-15'),{first:true,month:3});
  assert.deepEqual(goals.journalDays(entries,'2026-12-01'),{first:true,month:1});
  assert.deepEqual(goals.journalDays(entries,'2027-01-01'),{first:true,month:0});
  assert.deepEqual(goals.journalDays(entries,'2026-10-01'),{first:false,month:0});
  assert.deepEqual(goals.journalDays([],'2026-12-15'),{first:false,month:0});
});
test('Local Mondays reset weekly progress and countdown skips cancelled or malformed trips',()=>{
  const {goals,files}=device();
  assert.deepEqual(goals.weeklyGoals(null,new Date(2026,11,20,12)),{city:true,journal:false});
  assert.deepEqual(goals.weeklyGoals(null,new Date(2026,11,21,12)),{city:false,journal:true});
  const base={id:'t',destinationCode:'DEU',destinationCity:'Berlin',status:'upcoming',startDate:'2027-01-02'};
  files.set('l2t:safety-trips:v1:guest',JSON.stringify([{...base,startDate:'2027-01-01',status:'cancelled'},base,{...base,startDate:'9999-99-99'}]));
  assert.deepEqual(goals.tripCountdown(null,'2026-12-31'),{destination:'Berlin',days:2});
  assert.equal(goals.tripCountdown(null,'2027-01-03'),null);
  assert.equal(goals.tripCountdown('owner','2026-12-31'),null);
});
