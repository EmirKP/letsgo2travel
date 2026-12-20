import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';

const [owner, editor, viewer, outsider, tripId] = Array.from({ length: 5 }, () => randomUUID());
const stop = { id: randomUUID(), day: '2026-12-22', title: 'Topkapı Sarayı' };
const create = { tripId, action: 'create', revision: 0, stops: [] };
const replace = { tripId, action: 'replace', revision: 1, stops: [stop] };

test('Opt-in itinerary API and SQL on an isolated Postgres instance', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create function auth.role() returns text language sql stable as $$ select current_setting('test.auth_role',true) $$;
    create table auth.users(id uuid primary key);
    create table public.trips(id uuid primary key,user_id uuid references auth.users(id),start_date date not null,end_date date not null,created_at timestamptz default now());`);
  await db.exec(readFileSync('supabase/migrations/20260905000100_trip_collaboration.sql','utf8').replace('create extension if not exists pgcrypto;',''));
  await db.query('insert into auth.users values ($1),($2),($3),($4)', [owner, editor, viewer, outsider]);
  await db.query("insert into trips(id,user_id,start_date,end_date) values ($1,$2,'2026-12-21','2026-12-23')", [tripId, owner]);
  await db.query("insert into trip_members(trip_id,user_id,role,added_by) values ($1,$2,'editor',$4),($1,$3,'viewer',$4)", [tripId, editor, viewer, owner]);
  const migration = readFileSync('supabase/migrations/20261220090000_shared_trip_itinerary.sql', 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  const rpc = async (name, p) => {
    assert.equal(name, 'shared_trip_itinerary');
    try {
      const result = await db.query('select shared_trip_itinerary($1,$2,$3,$4,$5) as route',
        [p.p_trip_id, p.p_user_id, p.p_action, p.p_revision, JSON.stringify(p.p_stops)]);
      return { data: result.rows[0].route };
    } catch (error) { return { error }; }
  };
  const env = {}, exports = {};
  const requireAuthenticatedUser = async req => {
    const id = req.headers.get('authorization');
    return id ? {ok:true, user:{id}, supabase:{rpc}} : {ok:false, response:new Response(null,{status:401})};
  };
  const source = ts.transpileModule(readFileSync('app/api/trip-collaboration/itinerary/route.ts','utf8'), {
    compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  vm.runInNewContext(source, {URL, Response, TextEncoder, process:{env}, exports, require: () => ({requireAuthenticatedUser})});
  const request = (id, body) => exports[body ? 'POST' : 'GET'](new Request('https://fixture.invalid/?tripId='+tripId, {
    method:body ? 'POST' : 'GET', body:JSON.stringify(body), headers:id ? {authorization:id} : {},
  }));
  assert.equal((await request(owner)).status,404);
  env.L2T_SHARED_ITINERARY = '1';
  assert.equal((await request(null)).status,401);
  await assert.rejects(db.query("select shared_trip_itinerary($1,$2,'read',0,'[]')",[tripId,owner]),/service role required/);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select shared_trip_itinerary($1,$2,'read',0,'[]')",[tripId,owner]),/permission denied/);
  await assert.rejects(db.query('select * from shared_trip_itineraries'),/permission denied/);
  await db.exec("reset role; select set_config('test.auth_role','service_role',false); set role service_role");
  assert.equal((await request(outsider)).status,403);
  const blank = await request(viewer);
  assert.match(blank.headers.get('cache-control'),/no-store/);
  assert.deepEqual((await blank.json()).data,{revision:0,stops:[],role:'viewer'});
  assert.equal((await request(editor,create)).status,403);
  assert.equal((await request(viewer,{...create,userId:owner})).status,400);
  assert.equal((await request(owner,{...create,stops:[stop]})).status,400);
  assert.equal((await request(editor,replace)).status,409);
  assert.equal((await request(owner,create)).status,200);
  assert.equal((await request(owner,create)).status,409);
  assert.equal((await request(viewer,replace)).status,403);
  for (const stops of [[stop,stop], [{...stop,day:'2026-12-31'}], [{...stop,day:'2026-02-30'}],
    [{...stop,title:'   '}], [{...stop,privateData:true}], [null], Array(81).fill(stop), [{...stop,title:'x'.repeat(65536)}]]) {
    assert.equal((await request(editor,{...replace,stops})).status,400);
  }
  const results = await Promise.all([request(owner,replace),request(editor,{...replace,stops:[{...stop,title:'Paris'}]})]);
  assert.deepEqual(results.map(r => r.status).sort(),[200,409]);
  const saved = (await results.find(r=>r.ok).json()).data;
  assert.equal(saved.revision,2);
  assert.deepEqual((await (await request(viewer)).json()).data.stops,saved.stops);
  await db.exec('reset role');
  await db.query("delete from trip_members where user_id=$1",[editor]);
  assert.equal((await request(editor)).status,403);
  assert.equal((await request(editor,{...replace,revision:2})).status,403);
  await db.query("delete from trips where id=$1",[tripId]);
  assert.equal((await db.query('select * from shared_trip_itineraries')).rows.length,0);
});
