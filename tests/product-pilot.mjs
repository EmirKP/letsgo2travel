import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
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

const rate = (hits,eligible) => ({hits,eligible});
// Synthetic values, including thresholds. They are not product targets.
const full = {
  ...fixture,
  rates:{
    return1d:rate(30,100), return7d:rate(20,80), return30d:rate(8,40),
    routeCreate:rate(60,80), routeSave:rate(40,60), tripComplete:rate(6,10),
    stamp:rate(18,20), share:rate(8,16), community:rate(9,90), tutorial:rate(42,50),
    webToApp:rate(15,30), premiumConversion:rate(0,50), sessionCrash:rate(1,1000), adInstall:rate(6,75),
  },
  totals:{
    dau:46, mau:220, sessionUsers:40, sumUserMeanSeconds:3250,
    acquisitionSpend:100, acquiredUsers:8, cohortComplete:true, cohortUsers:75,
    cohortContribution:150, revenue:171, adViews:80, adWatchSeconds:840,
  },
  pilotCriteria:{minUsers:40,minSessions:1000,return1d:30,return7d:25,return30d:20,routeSave:60,sessionCrash:0.1},
};

test("21 indicators have separate units and denominators",()=>{
  const out=assessPeriod(full);
  assert.deepEqual(out.percentages,{
    return1d:30, return7d:25, return30d:20, routeCreate:75, routeSave:66.67, tripComplete:60,
    stamp:90, share:50, community:10, tutorial:84, webToApp:50, premiumConversion:0, sessionCrash:0.1, adInstall:8,
  });
  assert.deepEqual(out.measures,{
    dau:46,mau:220,meanSessionSeconds:81.25,cac:12.5,ltv:2,arpu:0.78,
    adViewing:{views:80,watchSeconds:840,meanSeconds:10.5},
  });
  assert.deepEqual(out.missingMetrics,[]);
  assert.deepEqual(out.premiumPilot,{status:"reviewFreePilot",absent:[],small:[],missed:[]});
});

test("Same intake cohort can return more often on day 30, but cannot have more observable users",()=>{
  const withRates=rates=>assessPeriod({...full,rates:{...full.rates,...rates}});
  assert.equal(withRates({return30d:rate(30,40)}).percentages.return30d,75);
  assert.throws(()=>withRates({return30d:rate(8,81)}));
  assert.throws(()=>withRates({return7d:null,return30d:rate(8,101)}));
  const immature=withRates({return30d:rate(0,0)});
  assert.equal(immature.percentages.return30d,null);
  assert.deepEqual(immature.missingMetrics,["return30d"]);
  assert.deepEqual(immature.premiumPilot.absent,["return30d"]);
  assert.equal(immature.premiumPilot.status,"insufficient");
});

test("Unobserved quantities remain unknown, including unfinished lifetime cohorts",()=>{
  const empty=assessPeriod({...fixture,rates:{}});
  assert.equal(empty.missingMetrics.length,21);
  assert.equal(empty.premiumPilot.status,"insufficient");
  const totals={dau:0,mau:0,sessionUsers:0,sumUserMeanSeconds:0,acquisitionSpend:36,acquiredUsers:0,
    cohortComplete:false,cohortContribution:200,cohortUsers:20,revenue:0,adViews:0,adWatchSeconds:0};
  assert.deepEqual(assessPeriod({...fixture,totals}).measures,{
    dau:0,mau:0,meanSessionSeconds:null,cac:null,ltv:null,arpu:null,
    adViewing:{views:0,watchSeconds:0,meanSeconds:null},
  });
  assert.equal(assessPeriod({...fixture,totals:{adViews:6}}).measures.adViewing,null);
  const loss=assessPeriod({...full,currency:"KWD",totals:{...full.totals,cohortContribution:-20}});
  assert.equal(loss.measures.ltv,-0.267);
  assert.equal(loss.measures.arpu,0.777);
  const cents=assessPeriod({...fixture,totals:{mau:2,revenue:2.01}});
  assert.equal(cents.measures.arpu,1.01);
});

test("Readiness needs declared thresholds, actual sample sizes and raw rates",()=>{
  const rules=pilotCriteria=>assessPeriod({...full,pilotCriteria}).premiumPilot;
  assert.deepEqual(rules(null),{status:"insufficient",absent:["pilotCriteria"],small:[],missed:[]});
  const small=rules({...full.pilotCriteria,minUsers:41,minSessions:1001});
  assert.equal(small.status,"insufficient");
  assert.deepEqual(small.small,["return30d","sessionCrash"]);
  const hold=rules({...full.pilotCriteria,routeSave:66.67,sessionCrash:0.09});
  assert.equal(hold.status,"hold");
  assert.deepEqual(hold.missed,["routeSave","sessionCrash"]);
  assert.equal(assessPeriod({...full,rates:{...full.rates,sessionCrash:null}}).premiumPilot.status,"insufficient");
});

test("Reject inconsistent activity, invalid amounts, invalid targets and raw records",()=>{
  for(const totals of [{dau:4,mau:1},{sessionUsers:8,mau:5},{adViews:0,adWatchSeconds:12},
      {sessionUsers:0,sumUserMeanSeconds:1},{cohortUsers:0,cohortContribution:-1},
      {cohortComplete:"yes"},{acquiredUsers:0.8},{acquisitionSpend:-1},{revenue:Infinity},
      {dau:2**54},{campaign:"x"},{sessions:[{}]},{mau:{uid:2}}]) {
    assert.throws(()=>assessPeriod({...full,totals}));
  }
  for (const change of [{minUsers:0},{minSessions:-1},{sessionCrash:101},{return30d:null},{deviceId:"x"}]){
    assert.throws(()=>assessPeriod({...full,pilotCriteria:{...full.pilotCriteria,...change}}));
  }
  assert.throws(()=>assessPeriod({...full,consentedAggregates:false}));
});

test("CLI reads stdin and never prints rejected data",()=>{
  const run=data=>spawnSync(process.execPath,[fileURLToPath(new URL("../scripts/assess-product-pilot.mjs", import.meta.url))],
    {input:JSON.stringify(data),encoding:"utf8",windowsHide:true,timeout:10000});
  const valid=run(full);
  assert.equal(valid.status,0);
  assert.deepEqual(JSON.parse(valid.stdout),assessPeriod(full));
  for(const value of [{...full,raw:"private-example"}, {...full,totals:{dau:"private-example"}}, {raw:"private-example".repeat(2000)}]){
    const result=run(value);
    assert.equal(result.status,1);
    assert.equal(result.stdout,"");
    assert.doesNotMatch(result.stderr,/private-example/);
  }
});
