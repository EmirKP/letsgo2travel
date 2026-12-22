import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node',esModuleInterop:true}});
const {runFlightRefreshCron}=require('../lib/flight-refresh-cron.ts');
const {flightLookupSettings,flightBackgroundAvailable}=require('../lib/flight-lookup-access.ts');
const clock=Date.parse('2026-09-28T10:00Z'), trip='10000000-0000-4000-8000-000000000001', owner='20000000-0000-4000-8000-000000000001',lease='30000000-0000-4000-8000-000000000001';
const fixtureKey=namedCurve=>generateKeyPairSync('ec',{namedCurve}).privateKey.export({format:'pem',type:'pkcs8'});
const env={FLIGHT_LOOKUP_ENABLED:'true',FLIGHT_LOOKUP_MODE:'commercial',FLIGHT_LOOKUP_NATIVE_DISPLAY_ALLOWED:'true',FLIGHT_LOOKUP_BACKGROUND_ENABLED:'true',FLIGHT_LOOKUP_MONTHLY_LIMIT:'100',AERODATABOX_API_KEY:'NONFUNCTIONAL_KEY',FLIGHT_LOOKUP_RECEIPT_SECRET:'NONFUNCTIONAL_SECRET_32_CHARACTERS_MINIMUM',CRON_SECRET:'NONFUNCTIONAL_CRON',APNS_KEY_ID:'fixture',APNS_TEAM_ID:'fixture',APNS_ENVIRONMENT:'production',APNS_PRIVATE_KEY:fixtureKey('prime256v1')};
function fixture() {
  const progress={status:'EnRoute',phase:'en-route',sourceUpdatedAt:new Date(clock-60000).toISOString(),freshUntil:new Date(clock+14*60000).toISOString(),freshness:'fresh',departure:{revisedAt:null,revisedKind:null},arrival:{revisedAt:null,revisedKind:null}};
  const flight={departureAt:new Date(clock-3600000).toISOString(),arrivalAt:new Date(clock+3600000).toISOString(),nativeDisplayAllowed:true,progress};
  const before={tripId:trip,userId:owner,generation:clock/1000-1,terminal:false,flight,expiresAt:new Date(clock+4*86400000).toISOString(),language:'tr',tokens:[{id:'TOKEN_ID'}]};
  const after=structuredClone(before);after.generation++;after.flight.progress.sourceUpdatedAt=new Date(clock).toISOString();after.flight.progress.status='Approaching';
  const state={jobs:[{trip_id:trip,user_id:owner,lease_id:lease,generation:before.generation}],before,after,claim:'PRIVATE_TOKEN_FIXTURE',refreshStatus:200,transport:{ok:true,shouldDisableToken:false},read:0};
  const calls={rpc:[],refresh:[],send:[]};
  const db={rpc:(name,args)=>({abortSignal:async()=>{
    calls.rpc.push({name,args});
    let data;
    if(name==='claim_flight_change_refresh_batch') data=state.jobs;
    else if(name==='read_flight_native_refresh') {
      state.read++;
      data=state.read===1?state.before:state.read===2?state.after:state.recheck();
    }
    else if(name==='claim_flight_native_delivery') data=state.claim;
    else if(name==='settle_flight_native_delivery'||name==='release_flight_native_refresh') data=true;
    else throw new Error(name);
    return {data,error:null};
  }})};
  state.recheck=()=>state.after;
  const refresh=async(...args)=>{calls.refresh.push(args);return {status:state.refreshStatus,body:{cached:false}};};
  const send=async(...args)=>{calls.send.push(args);return state.transport;};
  const run=(settings=flightLookupSettings(env),options={})=>runFlightRefreshCron(db,settings,send,{refresh,clock:()=>clock,...options});
  return {state,calls,run};
}

test('Background defaults fail closed for trial/native rights and obey the bounded batch/deadline',async()=>{
  for(const override of [{mode:'trial'},{nativeDisplayAllowed:false}]) {
    const h=fixture();await h.run({...flightLookupSettings(env),...override});assert.equal(h.calls.rpc.length,0);assert.equal(h.calls.refresh.length,0);
  }
  const h=fixture();const result=await h.run(undefined,{softDeadlineMs:1});assert.equal(result.deferred,1);assert.equal(h.calls.refresh.length,0);assert.equal(h.calls.send.length,0);
  assert.equal(h.calls.rpc[0].args.p_limit,10);
  const overflow=fixture();overflow.state.jobs=Array(11).fill(overflow.state.jobs[0]);await assert.rejects(overflow.run,/flight-background-batch/);
});

test('Fresh updates use only activity tokens with a current generation claim, stable APNs timestamp and generic alert',async()=>{
  const h=fixture(),result=await h.run();assert.equal(result.sent,1);assert.equal(result.refreshed,1);
  assert.equal(h.calls.refresh[0][1],owner);assert.equal(h.calls.refresh[0][2],trip);assert.equal(h.calls.refresh[0][3],lease);
  const [token,payload]=h.calls.send[0];assert.equal(token,'PRIVATE_TOKEN_FIXTURE');assert.equal(payload.event,'update');assert.equal(payload.timestampMs,clock);
  assert.equal(payload.provider.status,'Approaching');assert.ok(payload.alert);assert.doesNotMatch(JSON.stringify(payload.alert),/TK|IST|LHR|AeroDataBox|PRIVATE/);
  assert.equal(h.calls.rpc.find(c=>c.name==='claim_flight_native_delivery').args.p_generation,h.state.after.generation);
  assert.equal(h.calls.rpc.at(-1).name,'release_flight_native_refresh');
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|TOKEN|10000000/);
});

test('Terminal and retention-expired envelopes send immediate field-free end without provider requests or restart',async()=>{
  const h=fixture();h.state.before.terminal=true;h.state.before.flight=null;h.state.after.terminal=true;h.state.after.flight=null;h.state.after.expiresAt=null;
  const result=await h.run();assert.equal(h.calls.refresh.length,0);assert.equal(result.ended,1);
  assert.deepEqual(h.calls.send[0][1],{event:'end',collapseId:`fl-${trip}`,timestampMs:clock,departureAtMs:0});
  assert.equal(h.calls.send.some(([,p])=>p.event==='start'),false);
});

test('Old source, revoked native rights, changed owner, quota failure and stale token claims do not send',async()=>{
  for(const kind of ['stale','unknown','rights','owner','quota','claim']) {
    const h=fixture();
    if(kind==='stale') h.state.after.flight.progress.freshUntil=new Date(clock-1).toISOString();
    if(kind==='unknown') h.state.after.flight.progress.sourceUpdatedAt=null;
    if(kind==='rights') h.state.after.flight.nativeDisplayAllowed=false;
    if(kind==='owner') h.state.after.userId='DIFFERENT_OWNER';
    if(kind==='quota') h.state.refreshStatus=429;
    if(kind==='claim') h.state.claim=null;
    await h.run();assert.equal(h.calls.send.length,0,kind);assert.equal(h.calls.rpc.at(-1).name,'release_flight_native_refresh');
  }
});

test('A late device removal, expired status or unavailable final check releases the claim without sending',async()=>{
  for(const kind of ['device','expired','unavailable','deadline']) {
    const h=fixture();
    if(kind==='device') h.state.recheck=()=>({...h.state.after,tokens:[{id:'OTHER_DEVICE'}]});
    if(kind==='unavailable') h.state.recheck=()=>{throw new Error('temporary read failure');};
    if(kind==='expired') h.state.after.flight.progress.freshUntil=new Date(clock+1000).toISOString();
    const result=await h.run(undefined,{clock:()=>clock+(h.state.read>=3?(kind==='deadline'?34000:1500):0)});
    assert.equal(h.calls.send.length,0,kind);
    assert.equal(result[kind==='unavailable'?'failed':kind==='deadline'?'deferred':'skipped'],1,kind);
    const settled=h.calls.rpc.find(c=>c.name==='settle_flight_native_delivery');
    assert.equal(settled.args.p_sent,false);
    assert.equal(settled.args.p_disable,false);
    assert.equal(h.calls.rpc.at(-1).name,'release_flight_native_refresh');
  }
});

test('No alert is emitted for unchanged status/time, and permanent APNs failure disables only its claimed token',async()=>{
  const h=fixture();h.state.after.flight.progress.status=h.state.before.flight.progress.status;h.state.transport={ok:false,shouldDisableToken:true};
  const result=await h.run();assert.equal(result.failed,1);assert.equal(h.calls.send[0][1].alert,undefined);
  const settle=h.calls.rpc.find(c=>c.name==='settle_flight_native_delivery');assert.equal(settle.args.p_token_id,'TOKEN_ID');assert.equal(settle.args.p_sent,false);assert.equal(settle.args.p_disable,true);
});

const routeCode=ts.transpileModule(readFileSync(new URL('../app/api/cron/refresh-flight-data/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function route(overrides={}) {
  const values={...env,...overrides},calls={db:0,worker:0};const output={exports:{}};
  const imports={ 'node:crypto':require('node:crypto'),'@/lib/flight-lookup-access':{flightLookupSettings:()=>flightLookupSettings(values),flightBackgroundAvailable:s=>flightBackgroundAvailable(s,values)},
    '@/lib/supabaseAdmin':{getSupabaseAdmin:()=>{calls.db++;return {};}},'@/lib/flight-refresh-cron':{runFlightRefreshCron:async()=>{calls.worker++;return {sent:0};}},'@/lib/push/apns':{sendApnsLiveActivity:()=>{throw new Error('No live push');}}};
  vm.runInNewContext(`(function(require,module,exports){${routeCode}\n})`,{Response,URL,Buffer,process:{env:values}})(n=>imports[n],output,output.exports);
  return {api:output.exports,calls};
}

test('Gate and time changes are combined without sensitive values, stale or duplicate observations stay silent',async()=>{
  for (const kind of ['gate','time','both','repeat','old','invalid','future','removed']) {
    const h=fixture(),a=h.state.before.flight.progress,b=h.state.after.flight.progress;
    a.phase=b.phase='upcoming';a.status=b.status='Boarding';
    a.departureGate='A12';b.departureGate=kind==='time'?'A12':'B33';
    if(kind==='removed') delete b.departureGate;
    if(kind==='time'||kind==='both') b.departure={revisedAt:new Date(clock+600000).toISOString(),revisedKind:'estimated'};
    if(kind==='repeat') b.sourceUpdatedAt=a.sourceUpdatedAt;
    if(kind==='old') b.sourceUpdatedAt=new Date(clock-120000).toISOString();
    if(kind==='invalid') b.sourceUpdatedAt='invalid';
    if(kind==='future') b.sourceUpdatedAt=new Date(clock+60000).toISOString();
    await h.run();
    const alert=h.calls.send[0]?.[1].alert;
    if(['old','invalid','future'].includes(kind)) assert.equal(h.calls.send.length,0);
    if(['gate','time','both'].includes(kind)) {
      assert.equal(alert.body.includes('kapısı'),kind!=='time');
      assert.equal(alert.body.includes('saati'),kind!=='gate');
      assert.doesNotMatch(JSON.stringify(alert),/A12|B33|2026/);
    } else assert.equal(alert,undefined);
  }
});
test('Cron authenticates header only and requires explicit background, commercial, native and APNs configuration',async()=>{
  for(const [url,authorization] of [['https://app.example/api/cron/refresh-flight-data',''],['https://app.example/api/cron/refresh-flight-data?secret=NONFUNCTIONAL_CRON','Bearer NONFUNCTIONAL_CRON'],['https://app.example/api/cron/refresh-flight-data','Bearer wrong']]) {
    const h=route();assert.equal((await h.api.GET(new Request(url,{headers:{authorization}}))).status,401);assert.equal(h.calls.db,0);assert.equal(h.calls.worker,0);
  }
  for(const value of [{FLIGHT_LOOKUP_BACKGROUND_ENABLED:undefined},{FLIGHT_LOOKUP_MODE:'trial',FLIGHT_LOOKUP_TRIAL_USER_IDS:owner},{FLIGHT_LOOKUP_NATIVE_DISPLAY_ALLOWED:'false'},{APNS_KEY_ID:undefined}]) {
    const h=route(value);assert.equal((await h.api.GET(new Request('https://app.example/api/cron/refresh-flight-data',{headers:{Authorization:'Bearer NONFUNCTIONAL_CRON'}}))).status,503);assert.equal(h.calls.db,0);
  }
  const h=route();const response=await h.api.GET(new Request('https://app.example/api/cron/refresh-flight-data',{headers:{Authorization:'Bearer NONFUNCTIONAL_CRON'}}));assert.equal(response.status,200);assert.deepEqual(await response.json(),{success:true,sent:0});
});

test('No billable worker starts with ambiguous APNs routing or unusable signing inputs',async()=>{
  const request=()=>new Request('https://app.example/api/cron/refresh-flight-data',{headers:{Authorization:'Bearer NONFUNCTIONAL_CRON'}});
  for(const override of [
    {APNS_ENVIRONMENT:undefined},{APNS_ENVIRONMENT:'prodution'},
    {APNS_ENVIRONMENT:'sandbox',VERCEL_ENV:'production'},{APNS_ENVIRONMENT:'sandbox',NODE_ENV:'production'},
    {APNS_TEAM_ID:'  '},{APNS_KEY_ID:'invalid id'},{APNS_PRIVATE_KEY:'BROKEN'},{APNS_PRIVATE_KEY:fixtureKey('secp384r1')},
  ]) {
    const h=route(override);
    assert.equal((await h.api.GET(request())).status,503);
    assert.deepEqual(h.calls,{db:0,worker:0});
  }
  for (const override of [
    {APNS_ENVIRONMENT:' Production ',APNS_PRIVATE_KEY:env.APNS_PRIVATE_KEY.replace(/\n/g,'\\n')},
    {APNS_ENVIRONMENT:'sandbox',NODE_ENV:'development'},
  ]) {
    const h=route(override);
    assert.equal((await h.api.GET(request())).status,200);
    assert.equal(h.calls.worker,1);
  }
});

test('Flight scheduler preview preserves unrelated jobs, never writes and rejects duplicate or conflicting cadences',t=>{
  const root=mkdtempSync(join(tmpdir(),'flight-schedule-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'scripts'));
  const script=join(root,'scripts','prepare-flight-alert-schedule.mjs'),file=join(root,'vercel.json');
  copyFileSync(new URL('../scripts/prepare-flight-alert-schedule.mjs',import.meta.url),script);
  const other={path:'/api/cron/purge-flight-data',schedule:'45 3 * * *'};
  const flight={path:'/api/cron/refresh-flight-data',schedule:'*/15 * * * *'};
  const preview=extra=>{
    const original=JSON.stringify({crons:[other,...extra],region:'fixture'});
    writeFileSync(file,original);
    const result=spawnSync(process.execPath,[script],{encoding:'utf8'});
    assert.equal(readFileSync(file,'utf8'),original);
    return result;
  };
  for(const jobs of [[],[flight]]) {
    const result=preview(jobs);
    assert.equal(result.status,0);
    assert.deepEqual(JSON.parse(result.stdout),{crons:[other,flight],region:'fixture'});
  }
  for(const jobs of [[flight,flight],[{...flight,schedule:'* * * * *'}]]) {
    const result=preview(jobs);
    assert.notEqual(result.status,0);
    assert.equal(result.stdout,'');
  }
});
