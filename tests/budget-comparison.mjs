import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetComparisonInputs, closestCities, comparisonTotal, EMPTY_MANUAL_BUDGET } from '../mobile/src/lib/budgetComparison.ts';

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
