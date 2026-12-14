import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {memoryYears}=require('../mobile/src/lib/travelMemories.ts');
const {passportSummary,cityCollections,memoryTotals,cityOnAtlas}=require('../mobile/src/lib/memoryPassport.ts');
const {readMemories}=require('../mobile/src/lib/travelMemories.ts');
const {createMapJourney,addJourneyStop}=require('../mobile/src/lib/mapJourney.ts');
const {startJourneyProgress,completeJourneyStop,finishJourney}=require('../mobile/src/lib/journeyProgress.ts');
const {COUNTRY_LIST}=require('../mobile/src/data/countries.ts');
const {drawStory}=require('../mobile/src/lib/travelStory.ts');
const center={latitude:48.856,longitude:2.35};
const journey={id:'walk-a',city:'Paris',center,dayCount:1,
  stops:['A','B'].map((id,order)=>({order,day:1,id,place:{...center,id,name:'Stop '+id}}))};
const progress={journeyId:journey.id,day:1,ownerId:'guest',startedAt:'2025-12-31T12:00:00Z',endedAt:'2025-12-31T13:00:00Z',
  tripFinishedAt:'2026-01-01T11:00:00Z',stopIds:['A','B'],completedStopIds:['B','A']};
const read=(entry,other={})=>memoryYears({journeys:[journey],progress:[entry],trips:[],stamps:[],journalDates:[],...other},'2026-01-02');

test('passport uses unique profile countries and territories, including tiny islands and Kosovo aliases',()=>{
  const all=COUNTRY_LIST.map(c=>c.alpha3),total=new Set(all).size;
  assert.deepEqual(passportSummary([]),{total,codes:[],ratio:0});
  assert.equal(passportSummary([...all,...all]).ratio,1);
  assert.deepEqual(passportSummary(['TUR',' tur ','FRa','XKK','XKX','383','TUV','invalid','ZZZ','','  ']),
    {codes:['TUR','FRA','XKK','TUV'],total,ratio:4/total});
});

test('recorded days and finished route counts stay distinct across year-end, without exposing coordinates',()=>{
  const years=read(progress,{progress:[progress,progress]});
  assert.equal(years.length,2);
  assert.equal(years[0].stats.finished,1);
  assert.equal(years[0].stats.trips,0);
  assert.equal(years[0].walks.length,0);
  assert.equal(years[1].stats.finished,undefined);
  assert.equal(years[1].walks.length,1);
  assert.equal(years[1].walks[0].journeyId,'walk-a');
  assert.equal(years[1].stops.length,2);
  assert.doesNotMatch(JSON.stringify(years),/latitude|longitude|coordinates|48\.856|ownerId|tripFinishedAt/);
  assert.equal(read({...progress,tripFinishedAt:undefined})[0].walks.length,1);
  assert.equal(read({...progress,tripFinishedAt:'2026-02-11T11:00:00Z'})[0].stats.finished,undefined);
});

test('unfinished, reordered and foreign-account routes cannot be replayed as completed days',()=>{
  for(const testCase of [{stopIds:['B','A']},{stopIds:['A','B','C']},{completedStopIds:['A']},{stopIds:undefined}]){
    const [year]=read({...progress,...testCase});
    assert.equal(year.walks.length,0);assert.equal(year.stats.finished,undefined);
  }
  assert.deepEqual(read({...progress,ownerId:'another'}),[]);
  const multi={...journey,dayCount:2};
  assert.equal(read(progress,{journeys:[multi]})[0].stats.finished,undefined);
});

test('city filter counts actual visited stops across matching place aliases',()=>{
  const stops=read(progress).at(-1).stops;
  const other={...stops[0],city:'Rome',cityKey:'roma'};
  assert.deepEqual(cityCollections([...stops,other,{...other,city:'Roma'}]),[
    {key:stops[0].cityKey,name:'Paris',count:2},{key:'roma',name:'Rome',count:2},
  ]);
  assert.deepEqual(memoryTotals([{stops,stamps:[]},{stops:[other],stamps:[{key:'roma'},{key:'tirana'}]}]),{cities:3,stops:3});
});

test('city markers match the local Natural Earth map projection, including points near the date line',async()=>{
  const {geoNaturalEarth1}=await import('d3-geo');
  const {feature}=await import('topojson-client');
  const atlas=require('world-atlas/countries-110m.json');
  const projection=geoNaturalEarth1().fitSize([800,400],feature(atlas,atlas.objects.countries));
  for(const [longitude,latitude] of [[2.35,48.86],[0,0],[179,-21],[-179,76],[-122.4,37.7],[139,35]]){
    const [expectedX,expectedY]=projection([longitude,latitude]);
    const {x,y}=cityOnAtlas({longitude,latitude});
    assert.ok(Math.hypot(x-expectedX,y-expectedY)<.001);
  }
  assert.equal(cityOnAtlas({longitude:999,latitude:0}),undefined);
  assert.equal(cityOnAtlas({longitude:0,latitude:NaN}),undefined);
});

test('a real local finish is counted once, isolated per account and cleared only by restarting the journey',()=>{
  const db=new Map();
  globalThis.localStorage={getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v)};
  globalThis.window=new EventTarget();
  try{
    let plan=createMapJourney({city:'Paris',center,dayCount:1});
    for(const i of [0,1]){
      plan=addJourneyStop(plan,{...center,latitude:center.latitude+i*.002,id:'node/'+(100+i),name:'Stop '+i,category:'museum',
        hours:null,website:null,free:null,description:null,accessible:null,representedCountry:null,sourceUrl:'https://www.openstreetmap.org/node/'+(100+i),fetchedAt:new Date().toISOString()},1);
    }
    const owner='fixture';
    const start=startJourneyProgress(owner,plan,1);
    for(const {id} of plan.stops)completeJourneyStop(owner,plan,1,id,true);
    assert.equal(readMemories(owner,[plan]).years[0].stats.finished,undefined);
    finishJourney(owner,plan,start.startedAt);
    finishJourney(owner,plan,start.startedAt);
    const previous=structuredClone(db);
    const [year]=readMemories(owner,[plan]).years;
    assert.equal(year.stats.finished,1);assert.equal(year.walks.length,1);
    assert.equal(readMemories('other',[plan]).years.length,0);
    assert.deepEqual(db,previous);
    startJourneyProgress(owner,plan,1);
    assert.equal(readMemories(owner,[plan]).years.length,0);
  }finally{delete globalThis.window;delete globalThis.localStorage;}
});

test('themes export only counts and map marks, never route names, dates, notes or arbitrary country input',()=>{
  const texts=[],styles=new Set();
  const context=new Proxy({
    fillText:text=>texts.push(text),
    createLinearGradient:()=>({addColorStop:(n,color)=>{if(n===0)styles.add(color);}}),
  },{get:(obj,key)=>key in obj?obj[key]:()=>{}});
  const canvas={getContext:()=>context};
  globalThis.Path2D=class{};
  try{
    for(const locale of ['tr','en','sq','ro']){
      for(const theme of ['sky','dusk','night']){
        drawStory(canvas,{kind:'year',stats:{year:2025,stops:5,trips:2,days:7,stamps:3,entries:8,finished:1,private:'PRIVATE'}},locale,theme);
        drawStory(canvas,{kind:'world',codes:['TUR','FRA','PRIVATE','TUR'],route:{date:'2026-02-02',city:'PRIVATE'}},locale,theme);
        assert.equal(canvas.width,1080);assert.equal(canvas.height,1920);
      }
    }
    assert.equal(styles.size,3);
    assert.ok(texts.includes('2025')&&texts.includes('Bitirilen rota'));
    assert.doesNotMatch(texts.join('|'),/PRIVATE|2026-02-02/);
  }finally{delete globalThis.Path2D;}
});
