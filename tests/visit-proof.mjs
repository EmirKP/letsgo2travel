import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
import ts from 'typescript';
import * as geo from 'd3-geo';

const read=f=>readFileSync(f,'utf8');
const require=createRequire(import.meta.url);
const load=(path,stubs)=>{
  const exports={};
  const source=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('exports','require',source)(exports,id=>{assert.ok(id in stubs,id);return stubs[id]});
  return exports;
};
const mod=load('lib/visit-proof.ts',{
  '../mobile/src/lib/visitCoasts':load('mobile/src/lib/visitCoasts.ts',{
    'd3-geo':geo,'../data/visitCoasts.json':{default:require('../mobile/src/data/visitCoasts.json')}
  }),
  'd3-geo':geo,
  './countries/isoSource':{ISO_COUNTRIES:require('../lib/countries/iso3166.json')},
  '../mobile/src/data/locationCountries.json':{default:require('../mobile/src/data/locationCountries.json')}
});
const token='310ed032-1753-4bc5-a726-037b41e748ab';
const owner='49e76167-d1c0-4e36-8894-9285d1b82208', guest='09b4688c-2312-4891-8534-45e112b728aa';
const now=Date.now();
const visit={action:'verify',code:'BEL',latCell:5085,lonCell:435,accuracy:22,offset:-60,measured:now,challenge:token};

test('Coastal verification checks rounded land cells without overriding network, offshore, or accuracy rules',async()=>{
  for(const [latCell,lonCell,code,network] of [[4101,2898,'TUR','TR'],[4104,2899,'TUR','TR'],[2520,5527,'ARE','AE'],[2524,5530,'ARE','AE']]){
    const fix={...visit,latCell,lonCell,code};
    assert.equal((await mod.visitCommand(fix,network,now))?.p_code,code,String(latCell));
    assert.equal(await mod.visitCommand(fix,'BE',now),null);
    assert.equal(await mod.visitCommand({...fix,code:'BEL'},'BE',now),null);
    assert.equal(await mod.visitCommand({...fix,accuracy:650},network,now),null);
  }
  for(const [latCell,lonCell] of [[4102,2900],[4104,2902],[4098,2898],[2520,5518]]){
    const [code,network]=latCell>4000?['TUR','TR']:['ARE','AE'];
    assert.equal(await mod.visitCommand({...visit,code,latCell,lonCell},network,now),null);
  }
});
test('Only a fresh inland cell matching the network and ISO country reaches the database',async()=>{
  const command=await mod.visitCommand(visit,'BE',now);
  assert.deepEqual(command,{p_action:'verify',p_code:'BEL',p_token:token,p_measured:now,p_offset:-60});
  for(const change of [{measured:now-31000},{measured:now+3500},{accuracy:0},{latCell:5085.1},{offset:750},
    {accuracy:610},{challenge:'abc'},{latCell:0,lonCell:0},{code:'TUR'},{user:guest},{country:'BE'},{visible:true}])
    assert.equal(await mod.visitCommand({...visit,...change},'BE',now),null);
  for (const network of ['TR',null,'']) assert.equal(await mod.visitCommand(visit,network,now),null);
  assert.equal(await mod.visitCommand({action:'remove',code:'BEL',user_id:guest},'BE'),null);
  assert.equal(await mod.visitCommand({action:'badge',code:'BEL',visible:1},null),null);
  assert.equal(await mod.visitCommand({action:'socialBadge',code:'BEL',visible:'true'},null),null);
  assert.equal(await mod.visitCommand({action:'socialBadge',code:'BEL',visible:true,user_id:guest},null),null);
  assert.deepEqual(await mod.visitCommand({action:'socialBadge',code:'BEL',visible:true},null),{p_action:'socialBadge',p_code:'BEL',p_visible:true});
  assert.deepEqual(await mod.visitCommand({action:'remove',code:'BEL'},'DE'),{p_action:'remove',p_code:'BEL'});
});

test('Authenticated route binds account itself and never forwards, logs or returns position fields',async()=>{
  let captured;
  const handler=load('app/api/visit-proofs/route.ts',{
    '@/lib/visit-proof':mod,
    '@/lib/authenticated-user':{requireAuthenticatedUser:async req=>req.headers.has('authorization')
      ? {ok:true,user:{id:owner},supabase:{rpc:async (_,args)=>{captured=args;return {data:{data:[]}}}}}
      : {ok:false,response:new Response(null,{status:401})}},
  });
  assert.equal((await handler.GET(new Request('https://local.test'))).status,401);
  const post=body=>handler.POST(new Request('https://local.test',{method:'POST',body:JSON.stringify(body),
    headers:{Authorization:'Bearer fixture','content-type':'application/json','x-vercel-ip-country':'BE'}}));
  assert.equal((await post({...visit,p_user:guest})).status,422);
  assert.equal(captured,undefined);
  const response=await post({...visit,measured:Date.now()});
  assert.equal(response.status,200);
  assert.equal(captured.p_user,owner);
  assert.doesNotMatch(JSON.stringify(captured),/latCell|lonCell|accuracy/);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await response.json(),{data:[]});
});

test('Account challenges, opt-in badges, revocation, RLS and deduplicated league in temporary PostgreSQL',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
    create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create table profiles(id uuid primary key,username text,opt_in_leaderboard boolean);
    create table leaderboard_blocks(user_id uuid);
    create table travel_verifications(user_id uuid,country_code text,status text,verification_method text);
    insert into auth.users values ('${owner}'),('${guest}');
    insert into profiles values ('${owner}','Test',true),('${guest}','Hidden',false);
    insert into travel_verifications values ('${owner}','BE','approved','document'),('${owner}','IT','approved','location');`);
    await db.exec(read('supabase/migrations/20261221090000_verified_country_visits.sql'));
    const q=async (s,args=[])=> (await db.query(s,args)).rows;
    const rpc=async (id,action,code=null,nonce=null,visible=null)=>(await q(
      'select visit_proof($1,$2,$3,$4,(extract(epoch from now())*1000)::bigint,0,$5) as r',[id,action,code,nonce,visible]))[0].r;
    const challenge=async id=>(await rpc(id,'start')).challenge;
    const score=async()=> (await q(`select points::int as p from get_verified_explorer_scores('{"BE":"BEL","BEL":"BEL","DEU":"DEU","FR":"FRA","ITA":"ITA"}')`)).map(r=>r.p);
    const first=await challenge(owner);
    await assert.rejects(rpc(guest,'verify','BEL',first),/expired/);
    await assert.rejects(challenge(owner),/too_many/);
    const saved=await rpc(owner,'verify','BEL',first);
    assert.equal(saved.created,true);
    assert.equal(saved.data[0].visible,false);
    assert.deepEqual(Object.keys(saved.data[0]).sort(),['code','date','visible']);
    await assert.rejects(rpc(owner,'verify','BEL',first),/expired/);
    assert.deepEqual(await score(),[10]);
    assert.deepEqual((await rpc(guest,'list')).data,[]);
    assert.equal((await rpc(owner,'badge','BEL',null,true)).data[0].visible,true);
    await db.exec(read('supabase/migrations/20261221113000_community_visit_visibility.sql'));
    assert.equal((await rpc(owner,'list')).data[0].socialVisible,false);
    await assert.rejects(rpc(guest,'socialBadge','BEL',null,true),/invalid/);
    await assert.rejects(rpc(owner,'socialBadge','DEU',null,true),/invalid/);
    assert.equal((await rpc(owner,'socialBadge','BEL',null,true)).data[0].socialVisible,true);
    assert.equal((await rpc(owner,'badge','BEL',null,false)).data[0].socialVisible,true);
    assert.equal((await rpc(owner,'socialBadge','BEL',null,false)).data[0].socialVisible,false);
    assert.deepEqual((await rpc(guest,'remove','BEL')).data,[]);
    await db.exec("update visit_challenges set issued_at=now()-interval '5 seconds'");
    assert.equal((await rpc(owner,'verify','BEL',await challenge(owner))).created,false);
    await db.exec("update visit_challenges set issued_at=now()-interval '5 seconds'");
    const next=await challenge(owner);
    await assert.rejects(rpc(owner,'verify','DEU',next),/too_many/);
    await db.exec("update visit_challenges set last_success=now()-interval '20 minutes'");
    // Ignore this response as if the connection dropped after COMMIT. A
    // fresh session must find one German stamp and exactly one 10-point gain.
    await rpc(owner,'verify','DEU',next);
    assert.deepEqual((await rpc(owner,'list')).data.map(row=>row.code).sort(),['BEL','DEU']);
    await assert.rejects(rpc(owner,'verify','DEU',next),/expired/);
    await db.exec("update visit_challenges set issued_at=now()-interval '5 seconds'");
    const retry=await rpc(owner,'verify','DEU',await challenge(owner));
    assert.equal(retry.created,false);
    assert.equal(retry.data.filter(row=>row.code==='DEU').length,1);
    assert.deepEqual(await score(),[20]);
    await db.exec(`set role authenticated;set test.uid='${guest}';`);
    assert.deepEqual(await q('select country_code from verified_visits'),[]);
    await assert.rejects(q('select * from visit_challenges'),/permission denied/);
    await assert.rejects(rpc(owner,'list'),/permission denied/);
    await assert.rejects(q('delete from verified_visits'),/permission denied/);
    await db.exec('reset role');
    await rpc(owner,'remove','DEU');
    assert.deepEqual(await score(),[10]);
    await rpc(owner,'remove','BEL');
    assert.deepEqual((await rpc(owner,'list')).data,[]);
    assert.deepEqual(await score(),[10]);
  }finally{await db.close()}
});
