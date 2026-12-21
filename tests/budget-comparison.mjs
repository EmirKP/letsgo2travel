import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateNights, budgetComparisonInputs, cityBudgetInputs, closestCities, comparisonTotal, EMPTY_MANUAL_BUDGET, splitTripEstimate } from '../mobile/src/lib/budgetComparison.ts';
import { DEFAULT_PERSONAL_BUDGET } from '../lib/country-intelligence/personal-budget.ts';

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
