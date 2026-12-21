import test from "node:test";
import assert from "node:assert/strict";
import { assessPeriod } from "../scripts/assess-product-pilot.mjs";

const fixture = {
  consentedAggregates:true, currency:"EUR", rates:{return7d:{hits:8,eligible:50},stamp:{hits:0,eligible:0}},
  costs:{hosting:2.50,flights:1.20,maps:0,ai:0.5,storage:0,support:0,other:0},
  scenarios:[{payers:7,netPerPayer:0.9,extraCostPerPayer:0.3}]
};
test('Only opted-in aggregate counters, with independent denominators, are accepted',()=>{
  const out = assessPeriod(fixture);
  assert.equal(out.percentages.return7d,16);
  assert.equal(out.percentages.stamp,null);
  assert.equal(out.percentages.routeSave,null);
  for (const change of [{consentedAggregates:false},{currency:["EUR"]},{email:"fixture"},{rates:{stamp:{hits:2,eligible:1}}},
    {rates:{stamp:{hits:1,eligible:1,id:"hidden"}}},{costs:{ai:-1}},{scenarios:[{payers:-1}]}]) {
    assert.throws(()=>assessPeriod({...fixture,...change}));
  }
});
test('Missing invoices cannot be counted as zero and nonpositive margins have no break-even claim',()=>{
  assert.deepEqual(assessPeriod(fixture).scenarios[0],{payers:7,contribution:0.6,periodBalance:0,breakEvenPayers:7});
  assert.equal(assessPeriod({...fixture,costs:{hosting:1}}).scenarios[0].periodBalance,null);
  assert.equal(assessPeriod({...fixture,scenarios:[{...fixture.scenarios[0],netPerPayer:0.2}]}).scenarios[0].breakEvenPayers,null);
});
test('Cost comparisons use the minor units of the chosen currency and reject unsafe totals',()=>{
  const input = {...fixture,currency:'KWD',costs:{...fixture.costs,hosting:2.501}};
  assert.equal(assessPeriod(input).scenarios[0].periodBalance,-0.001);
  assert.equal(assessPeriod(input).scenarios[0].breakEvenPayers,8);
  assert.throws(()=>assessPeriod({...input,scenarios:[{payers:1e9,netPerPayer:100000,extraCostPerPayer:0}]}));
});
