import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateNights, budgetComparisonInputs, cityBudgetInputs, closestCities, comparisonTotal, EMPTY_MANUAL_BUDGET, splitTripEstimate } from '../mobile/src/lib/budgetComparison.ts';
import { DEFAULT_PERSONAL_BUDGET, personalTripBudget } from '../lib/country-intelligence/personal-budget.ts';
import { CITY_BENCHMARKS } from '../lib/country-intelligence/city-benchmarks.ts';
import { climateMonth, countryTripCosts } from '../mobile/src/lib/countryBudgetComparison.ts';
import { dailyCityCosts } from '../mobile/src/lib/dailyCityCosts.ts';
import climate from '../mobile/src/data/budgetClimate.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('Tirana spending is a separate sourced note in each language and never a comparable daily rate', () => {
  const source = readFileSync('mobile/src/components/CountryBudgetComparison.tsx','utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,
  }});
  const dependency = createRequire(new URL('../mobile/src/components/CountryBudgetComparison.tsx',import.meta.url));
  const local = createRequire(import.meta.url);
  for (const locale of ['tr','en','sq','ro']) {
    const mocks = {
      '../lib/i18n': {useI18n:()=>({locale, countryName:(_,name)=>name, dateLocale:locale})},
      '../data/countries': {ISO_3166:['IT','FR','AL'].map(alpha2=>({alpha2,name:alpha2}))},
      '../data/budgetClimate.json': {default:climate},
      './CountryFlag': {CountryFlag:()=>null}, './Icon': {Icon:()=>null}, '../lib/native': {},
      './country-budget-comparison.css': {},
    };
    const result = {};
    vm.runInNewContext('(function(require,exports){'+outputText+'\n})',{Intl})(key=>
      mocks[key] ?? (key.startsWith('.') ? dependency(key+'.ts') : local(key)),result);
    const render = initialCity => renderToStaticMarkup(createElement(result.default, {
      initialCity, preferences:DEFAULT_PERSONAL_BUDGET, rate:1, extras:0, money:new Intl.NumberFormat(locale),
    }));
    const albania = render('AL-tirana');
    assert.match(albania,/TravelSpend · 306/);
    assert.match(albania,/39–95|39 to 95|39 și 95/);
    assert.doesNotMatch(albania.match(/<table.*?<\/table>/s)[0],/TravelSpend|39–95|39 to 95|39 și 95/);
    assert.doesNotMatch(render('FR-paris'),/TravelSpend/);
  }
  assert.equal(dailyCityCosts('AL'),null);
});

test('Dated daily reports compare matching units without filling a missing trip budget',()=>{
  const turkey=dailyCityCosts('TR');
  assert.deepEqual(turkey.cities.map(row=>[row.city.en,row.local,row.usd,row.updated]),[
    ['Izmir',3960,78,'2026-11-29'],['Ankara',4535,89,'2026-12-04'],
    ['Antalya',5354,105,'2026-11-29'],['Istanbul',7394,145,'2026-12-06'],
  ]);
  assert.deepEqual([turkey.min,turkey.max],[78,145]);
  assert.equal(dailyCityCosts('ZZ'),null);
  assert.equal(countryTripCosts('TR',7,DEFAULT_PERSONAL_BUDGET,1,0).prices,null);
  for(const code of ['TR','IT','FR','GR','RO','BA','RS','HU','CZ']){
    const report=dailyCityCosts(code);
    assert.ok(climate[code]);
    if(code!=='TR')assert.equal(report.min,report.max);
    for(const row of report.cities){
      assert.equal(new URL(row.source).origin,'https://www.budgetyourtrip.com');
      assert.equal(new Date(row.updated).toISOString().slice(0,10),row.updated);
      assert.ok(row.local>0 && row.usd>0);
    }
  }
});

test('Daily figures use the city and date of the report, never a national average or a hotel price',()=>{
  for(const [code,id,local,currency,usd,updated] of [
    ['BA','BA-sarajevo',170,'BAM',94,'2026-12-06'],
    ['RS','RS-belgrade',5617,'RSD',52,'2026-11-26'],
    ['HU','HU-budapest',40590,'HUF',119,'2026-12-03'],
    ['CZ','CZ-prague',3044,'CZK',135,'2026-11-24'],
  ]){
    const report=dailyCityCosts(code);
    const row=report.cities.find(city=>city.id===id);
    assert.deepEqual([row.local,row.currency,row.usd,row.updated],[local,currency,usd,updated]);
    assert.equal(new URL(row.source).pathname.split('/').filter(Boolean).at(-1),id.slice(3));
    assert.ok(CITY_BENCHMARKS.some(city=>city.id===id && city.code===code));
  }
  assert.equal(dailyCityCosts('AL'),null,'Tirana lacks a comparable city report');
  assert.ok(CITY_BENCHMARKS.some(city=>city.id==='AL-tirana'),'Keep the independent weekend basket');
});

test('Country comparisons use 12 matched climate months and preserve unreported countries as gaps',()=>{
  for(const row of Object.values(climate)) {
    assert.equal(row.temperatureC.length,12);
    assert.equal(row.precipitationMm.length,12);
    for(let month=1;month<=12;month++) assert.ok(climateMonth(row,month));
  }
  for(const city of CITY_BENCHMARKS) assert.ok(climate[city.code],city.code);
  assert.deepEqual(climateMonth(climate.TR,7),{temperature:22.8,precipitation:16.71});
  assert.deepEqual(climateMonth(climate.FR,1),{temperature:4.31,precipitation:72.28});
  assert.equal(climateMonth(climate.AQ,1),null);
  assert.equal(climateMonth(climate.IT,13),null);
  assert.equal(climateMonth({temperatureC:[1],precipitationMm:[null]},1),null);
  assert.deepEqual(climateMonth({temperatureC:[0],precipitationMm:[0]},1),{temperature:0,precipitation:0});
});

test('Country costs give the span of actual city scenarios for one departure month, keeping dates and extras intact',()=>{
  const preferences=Object.freeze({...DEFAULT_PERSONAL_BUDGET,days:'1',startDate:'2028-02-27',endDate:'2028-03-01'});
  const result=countryTripCosts('FR',7,preferences,2,33);
  assert.ok(result.cities.length>1);
  const amounts=result.cities.map(row=>comparisonTotal(personalTripBudget(row,{...preferences,startDate:'2028-07-01',endDate:'2028-07-04'}),2,33).amount);
  assert.deepEqual(result.prices,{min:Math.min(...amounts),max:Math.max(...amounts)});
  assert.ok(result.prices.min>countryTripCosts('FR',1,preferences,2,33).prices.min);
  const fixed={...preferences,season:'normal'};
  assert.deepEqual(countryTripCosts('FR',1,fixed,2,33).prices,countryTripCosts('FR',7,fixed,2,33).prices);
  const single=countryTripCosts('RO',2,preferences,1,0);
  assert.equal(single.cities.length,1);
  assert.equal(single.prices.min,single.prices.max);
});

test('Unavailable and incomplete city costs cannot yield a country price even when climate is available',()=>{
  assert.ok(climate.TR);
  assert.deepEqual(countryTripCosts('TR',1,DEFAULT_PERSONAL_BUDGET,1,0),{cities:[],prices:null});
  for(const [month,rate,extras] of [[0,1,0],[13,1,0],[1,0,0],[1,1,null],[1,1,-1]]) {
    assert.equal(countryTripCosts('IT',month,DEFAULT_PERSONAL_BUDGET,rate,extras).prices,null);
  }
  assert.equal(countryTripCosts('IT',7,{...DEFAULT_PERSONAL_BUDGET,activities:'paid'},1,0).prices,null);
  const partial=countryTripCosts('AT',7,{...DEFAULT_PERSONAL_BUDGET,transport:'taxi'},1,0);
  assert.ok(partial.cities.length>1);
  assert.equal(partial.prices,null);
});

test('city overrides respect people, taxes, explicit zero and inherited values without mutating shared costs',()=>{
  const base={target:"990",flight:"90",visa:"10",transfer:"40",other:"5"};
  assert.deepEqual(cityBudgetInputs(base,{flight:"120",visa:"0",other:"",transfer:"32,50"},2),{target:990,extras:277.5});
  assert.deepEqual(cityBudgetInputs(base,undefined,2),{target:990,extras:245});
  assert.equal(cityBudgetInputs(base,{transfer:"-3"},2),null);
});

test('group transfer + taxes are charged once and return tickets and visas per person', () => {
  const fields = { ...EMPTY_MANUAL_BUDGET, flight: '502,15', visa: '50.70', transfer: '45', other: '15' };
  assert.deepEqual(budgetComparisonInputs(fields, 3), { target: null, extras: 1718.55 });
  assert.deepEqual(comparisonTotal({total: 50, totalRange: {low: 41, high: 60}}, 2.5, 1718.55),
    {amount: 1843.55, low: 1821.05, high: 1868.55});
});

test('invalid, negative, zero target, fractional and exponent inputs never return a plausible price', () => {
  for (const field of ['-1', 'e', '1e6','Infinity','1.235','1,000.25','0']) {
    assert.equal(budgetComparisonInputs({...EMPTY_MANUAL_BUDGET,target:field},1), null);
  }
  assert.equal(budgetComparisonInputs({...EMPTY_MANUAL_BUDGET,other:'1e6'},20), null);
  assert.equal(budgetComparisonInputs(EMPTY_MANUAL_BUDGET,21), null);
  assert.equal(budgetComparisonInputs(EMPTY_MANUAL_BUDGET,0), null);
});

test('recommendations prefer affordable estimates and disclose overages without ranking partial prices', () => {
  const items = [80,120,100,90,101].map(amount => ({ amount, partial: amount===90 }));
  assert.deepEqual(closestCities(items, 100).map(item => item.amount),[100,80,101]);
  assert.deepEqual(closestCities(items, 50).map(item => item.amount),[80,100,101]);
  assert.deepEqual(items.map(item=>item.amount),[80,120,100,90,101]);
});

test('Night allocations reserve one night per city and put the balance in the final city',()=>{
  const ids=['a','b','c'];
  assert.deepEqual(allocateNights(2,ids,new Map()),[]);
  assert.deepEqual(allocateNights(3,['a','a'],new Map()),[]);
  assert.deepEqual(allocateNights(8,ids,new Map()).map(leg=>leg.nights),[3,3,2]);
  assert.deepEqual(allocateNights(8,ids,new Map([['a',4],['b',5]])).map(leg=>leg.nights),[4,3,1]);
  for(let total=2;total<=29;total++){
    for(let n=2;n<=total;n++){
      const stays=allocateNights(total,Array.from({length:n},(_,i)=>String(i)),new Map([['0',19]]));
      assert.equal(stays.reduce((sum,leg)=>sum+leg.nights,0),total);
      assert.ok(stays.every(leg=>leg.nights>=1&&leg.nights<=leg.max));
    }
  }
});

const row={hotel:200,meal:20,travel:5};
const sample={...DEFAULT_PERSONAL_BUDGET,adults:'1',food:'self-catering',activities:'paid',activityAllowance:'2',buffer:'10',days:'5'};
const stays=[{id:'a',nights:2,row},{id:'b',nights:1,row},{id:'c',nights:1,row}];
test('Four nights use five meal and activity days, one pass per stop and shared extras exactly once in display currency',()=>{
  const estimate=splitTripEstimate(stays,sample,2,20);
  assert.deepEqual(estimate.legs.map(leg=>leg.days),[2,1,2]);
  // 4 rooms x £100 + 5 x (£10 meals + £2 activities) + 3 x £5 passes + 10% buffer.
  assert.equal(estimate.amount,1065);
  assert.ok(estimate.low<estimate.amount&&estimate.amount<estimate.high);
  assert.equal(estimate.legs.reduce((total,leg)=>total+leg.amount,20),estimate.amount);
  assert.equal(stays[0].row.hotel,200);
});

test('The arrival month changes the lodging season, including across leap dates',()=>{
  const result=splitTripEstimate(stays,{...sample,buffer:'0',startDate:'2028-05-30',endDate:'2028-06-03'},1,0);
  assert.deepEqual(result.legs.map(s=>s.arrival),['2028-05-30','2028-06-01','2028-06-02']);
  assert.equal(result.amount,525);
  assert.equal(splitTripEstimate(stays,{...sample,startDate:'2028-02-27',endDate:'2028-03-02'},1,0).legs[1].arrival,'2028-02-29');
});

test('Missing costs, duplicate destinations, invalid conversion and uncovered dates do not produce a split total',()=>{
  assert.equal(splitTripEstimate(stays,{...sample,activityAllowance:''},1,0),null);
  assert.equal(splitTripEstimate([{...stays[0],row:{...row,travel:0}},...stays.slice(1)],{...sample,transport:'taxi'},1,0),null);
  assert.equal(splitTripEstimate([stays[0],stays[0]],sample,1,0),null);
  assert.equal(splitTripEstimate(stays,sample,0,0),null);
  assert.equal(splitTripEstimate(stays,sample,1,-5),null);
  assert.equal(splitTripEstimate(stays,{...sample,days:'7'},1,0),null);
});
