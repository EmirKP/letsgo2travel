import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

// The database and tokens exist only in this process. No push provider is used.
const db = new PGlite();
const migration = name => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const owner = randomUUID(), other = randomUUID();
const actor = 'a'.repeat(64), version = '1.4.10';
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const preview = async (target = version) => (await rows(
  'select public.preview_app_update($1,$2,$3) as id', [actor, 'ios', target]))[0].id;
const claim = (id, by = actor, platform = 'ios', target = version) =>
  rows('select * from public.claim_app_update($1,$2,$3,$4)', [id, by, platform, target]);
const counts = async id => (await rows('select * from public.app_update_counts($1)', [id]))[0];

before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create table public.profiles(id uuid primary key, role text not null);
    grant select on public.profiles to service_role;
    grant usage on schema public to anon, authenticated, service_role;`);
  await db.query('insert into auth.users values ($1), ($2)', [owner, other]);
  await db.query("insert into public.profiles values ($1,'super_admin'), ($2,'user')", [owner, other]);
  // Use the production device table, indexes and privileges without installing the unrelated price-alert queue.
  const base = migration('20260902000000_price_alert_push_devices');
  const devices = base.match(/create table if not exists public\.push_devices[\s\S]*?grant all on table public\.push_devices to service_role;/i);
  assert.ok(devices, 'Missing push_devices section of the base migration');
  await db.exec(devices[0]);
  await db.query("insert into public.push_devices(user_id, platform, device_token) values ($1, 'ios', $2)", [owner, randomUUID()]);
  await db.exec(migration('20261217210000_update_notifications'));
  await db.exec(migration('20261221203000_schedule_update_notifications'));
  assert.deepEqual(await rows('select enabled, update_consent_at, update_consent_version, app_version, app_language from public.push_devices'),
    [{ enabled: true, update_consent_at: null, update_consent_version: null, app_version: null, app_language: null }]);
});

beforeEach(async () => {
  await db.exec(`reset role; truncate public.push_devices, public.push_update_previews, public.push_update_schedules cascade;
    update public.profiles set role='super_admin' where role='demoted'; set role service_role`);
});
after(() => db.close());

const optIn = id => db.query(`update public.push_devices set update_consent_at=clock_timestamp(),
  update_consent_version=1 where id=$1`, [id]);
const optOut = id => db.query(`update public.push_devices set update_consent_at=null,
  update_consent_version=null where id=$1`, [id]);

async function device({ platform = 'ios', installed = '1.4.9', language = 'tr', consent = true } = {}) {
  const [record] = await rows(`insert into public.push_devices(user_id,platform,device_token,app_version,app_language)
    values ($1,$2,$3,$4,$5) returning id as device_id, device_token, app_language as language`,
    [owner, platform, randomUUID(), installed, language]);
  if (consent) await optIn(record.device_id);
  return record;
}

test('Only the service role can preview, count, claim or access the underlying records', async () => {
  await device();
  const id = await preview();
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`reset role; set role ${role}`);
    for (const operation of [() => preview(), () => counts(id), () => claim(id),
      () => schedule(id), () => due(), () => cancel(id), () => dispatch(id), () => settle(id)]) {
      await assert.rejects(operation, { code: '42501' });
    }
    await assert.rejects(() => rows('select * from public.pending_app_updates'), { code: '42501' });
    await assert.rejects(() => rows("select public.finish_app_update('1.4.10','{}','{}','{}')"), { code: '42501' });
    for (const table of ['push_devices', 'push_update_previews', 'push_update_targets', 'push_update_deliveries',
      'push_update_schedules', 'push_update_schedule_targets']) {
      await assert.rejects(() => rows(`select * from public.${table}`), { code: '42501' });
      await assert.rejects(() => db.query(`delete from public.${table}`), { code: '42501' });
    }
  }
  await db.exec('reset role; set role service_role');
  await assert.rejects(() => db.query('update public.push_update_previews set created_at=now() where id=$1', [id]),
    { code: '42501' });
  assert.equal((await counts(id)).remaining, 1);
  assert.equal((await claim(id)).length, 1);
});

test('Only canonical release versions and supported languages can be used', async () => {
  for (const invalid of ['1.4', '1.04.10', '1.4.10-beta', '1.4.10.0', '1.4.123456']) {
    await assert.rejects(() => preview(invalid), { code: '23514' });
    await assert.rejects(() => device({ installed: invalid }), { code: '23514' });
  }
  await assert.rejects(() => device({ language: 'zz' }), { code: '23514' });
});

test('Registration cannot grant permission or transfer it to a new token', async () => {
  const [registration] = await rows(`insert into public.push_devices
    (user_id, platform, device_token, app_version, app_language, update_consent_version, update_consent_at)
    values ($1,'ios',$2,'1.4.3','tr',1,now()) returning id, update_consent_at, update_consent_version`,
    [owner, randomUUID()]);
  assert.equal(registration.update_consent_at, null);
  assert.equal(registration.update_consent_version, null);
  await optIn(registration.id);
  const id = await preview();
  assert.equal((await counts(id)).remaining, 1);
  await db.query('update public.push_devices set device_token=$2 where id=$1', [registration.id, randomUUID()]);
  assert.deepEqual(await claim(id), []);
  assert.equal((await counts(await preview())).remaining, 0);
});

test('Only opted-in older devices on the target platform qualify, comparing version components numerically', async () => {
  const eligible = [await device({ language: 'sq' }), await device({ installed: '1.3.99', language: 'ro' })];
  await device({ consent: false });
  await device({ platform: 'android' });
  for (const installed of [version, '1.4.11', '1.10.0', '2.0.0']) await device({ installed });
  const id = await preview();
  assert.deepEqual(await counts(id), { accepted: 0, failed: 0, pending: 0, remaining: 2 });
  assert.deepEqual(new Set(await claim(id)), new Set(eligible));
});

test('A preview cannot gain recipients or reuse revoked consent, even after opting in again', async () => {
  const keep = await device({ language: 'en' });
  const { device_id: revoke } = await device();
  const { device_id: renew } = await device();
  const { device_id: late } = await device({ consent: false });
  const { device_id: updated } = await device();
  const id = await preview();
  assert.equal((await counts(id)).remaining, 4);
  await optOut(revoke);
  await optOut(renew);
  await optIn(renew);
  await optIn(late);
  await device();
  await db.query('update public.push_devices set app_version=$2 where id=$1', [updated, version]);
  assert.equal((await counts(id)).remaining, 1);
  assert.deepEqual(await claim(id), [keep]);
  assert.equal((await counts(await preview())).remaining, 3);
});

test('Disabling and transferring a device clear consent without removing the device', async () => {
  const { device_id: disabled } = await device();
  const { device_id: transferred } = await device();
  const id = await preview();
  await db.query('update public.push_devices set enabled=false where id=$1', [disabled]);
  await db.query('update public.push_devices set enabled=true where id=$1', [disabled]);
  await db.query('update public.push_devices set user_id=$2 where id=$1', [transferred, other]);
  const cleared = { update_consent_at: null, update_consent_version: null };
  assert.deepEqual(await rows('select update_consent_at, update_consent_version from public.push_devices'), [cleared, cleared]);
  assert.deepEqual(await claim(id), []);
  assert.equal((await counts(await preview())).remaining, 0);
});

test('Claims are bound to the actor, platform, version and expiration of their preview', async () => {
  const expected = await device();
  const id = await preview();
  const expired = await preview();
  await db.exec('reset role');
  await db.query("update public.push_update_previews set created_at=now()-interval '16 minutes' where id=$1", [expired]);
  await db.exec('set role service_role');
  for (const args of [[id, 'b'.repeat(64)], [id, actor, 'android'], [id, actor, 'ios', '1.4.11'], [expired]]) {
    await assert.rejects(() => claim(...args), { code: 'P0001', message: 'invalid_preview' });
  }
  assert.deepEqual(await claim(id), [expected]);
});

test('Claims cap batches at ten and never repeat pending, accepted or failed sends across previews', async () => {
  const expected = [];
  for (let i = 0; i < 12; i++) expected.push(await device());
  const id = await preview(), duplicate = await preview();
  const first = await claim(id);
  assert.equal(first.length, 10);
  assert.deepEqual(await counts(id), { accepted: 0, failed: 0, pending: 10, remaining: 2 });
  await db.query(`update public.push_update_deliveries set status='accepted' where device_id=$1 and version=$2`,
    [first[0].device_id, version]);
  await db.query(`update public.push_update_deliveries set status='failed' where device_id=$1 and version=$2`,
    [first[1].device_id, version]);
  assert.deepEqual(await counts(id), { accepted: 1, failed: 1, pending: 8, remaining: 2 });
  const second = await claim(duplicate);
  assert.equal(second.length, 2);
  assert.deepEqual(new Set([...first, ...second]), new Set(expected));
  assert.deepEqual(await claim(id), []);
  assert.deepEqual(await claim(duplicate), []);
  assert.deepEqual(await claim(await preview()), []);
  assert.deepEqual(await counts(duplicate), { accepted: 1, failed: 1, pending: 10, remaining: 0 });
  assert.deepEqual(await counts(await preview('1.4.11')), { accepted: 0, failed: 0, pending: 0, remaining: 12 });
});

test('Provider receipts only retire expired devices that still have the original consent', async () => {
  const [{device_id: accepted}, {device_id: expired}, {device_id: transferred}, {device_id: unknown}] =
    await Promise.all([device(), device(), device(), device()]);
  const id = await preview();
  assert.equal((await claim(id)).length, 4);
  await db.query('update public.push_devices set user_id=$2 where id=$1', [transferred, other]);
  await optIn(transferred);
  const finish = (ok, fail, stale) => rows('select public.finish_app_update($1,$2,$3,$4)',
    [version, ok, fail, stale]);
  await finish([accepted], [expired, transferred], [expired, transferred]);
  await finish([], [accepted], [accepted]); // a late response cannot reverse an accepted receipt
  assert.deepEqual(await counts(id), { accepted: 1, failed: 2, pending: 1, remaining: 0 });
  assert.deepEqual(await rows('select id from public.push_devices where not enabled'), [{ id: expired }]);
  const active = await rows('select id from public.push_devices where update_consent_version = 1');
  assert.deepEqual(new Set(active.map(row => row.id)), new Set([accepted, transferred, unknown]));
});

const schedule = (id, by = owner, interval = '1 hour', hash = actor) => rows(
  "select public.schedule_app_update($1,$2,$3,'ios',$4,now()+$5::interval) as id", [id, hash, by, version, interval]);
const due = () => rows('select * from public.due_app_update()');
const cancel = id => rows("select public.cancel_app_update($1,'ios',$2) as ok", [id, version]);
const dispatch = id => rows("select * from public.claim_scheduled_app_update($1,'ios',$2)", [id, version]);
const settle = (id, state = 'queued') => rows('select public.finish_scheduled_app_update($1,$2)', [id, state]);
const state = async id => (await rows('select state from public.push_update_schedules where id=$1', [id]))[0]?.state;
async function elapse(id, age = '1 minute') {
  await db.exec('reset role');
  await db.query('update public.push_update_schedules set send_at=now()-$2::interval where id=$1', [id, age]);
  await db.exec('set role service_role');
}

test('Only a valid preview can be scheduled once by its administrator, for the next seven days', async () => {
  await device();
  const id = await preview();
  for (const args of [[id,other], [id,owner,'-1 minute'], [id,owner,'8 days'], [id,owner,'1 hour','wrong']]) {
    await assert.rejects(() => schedule(...args), { code:'P0001' });
  }
  assert.deepEqual(await schedule(id), [{ id }]);
  await assert.rejects(() => schedule(id), { code:'P0001' });
  await assert.rejects(() => claim(id), { code:'P0001' });
  const second = await preview();
  await assert.rejects(() => schedule(second), { code:'23505' });
  assert.deepEqual(await due(), []);
  await assert.rejects(() => dispatch(id), { code:'P0001' });
  assert.deepEqual(await cancel(id), [{ok:true}]);
  assert.deepEqual(await schedule(second), [{id:second}]);
});

test('At delivery only the original unchanged consents survive. Language uses the latest registration', async () => {
  const [keep, revoked, renewed, transferred, updated, removed] = await Promise.all(Array.from({length:6}, () => device()));
  const id = await preview();
  await schedule(id);
  await device();
  await optOut(revoked.device_id);
  await optOut(renewed.device_id);
  await optIn(renewed.device_id);
  await db.query('update public.push_devices set user_id=$2 where id=$1',[transferred.device_id,other]);
  await optIn(transferred.device_id);
  await db.query('update public.push_devices set app_version=$2 where id=$1',[updated.device_id,version]);
  await db.query("update public.push_devices set app_language='ro' where id=$1",[keep.device_id]);
  await db.query('delete from public.push_devices where id=$1',[removed.device_id]);
  await elapse(id);
  assert.deepEqual(await due(), [{id,platform:'ios',version}]);
  assert.deepEqual(await dispatch(id), [{...keep,language:'ro'}]);
  await settle(id,'done');
  assert.equal(await state(id), 'done');
  assert.deepEqual(await rows('select * from public.push_update_schedule_targets'), []);
  assert.deepEqual(await due(), []);
});

test('A cancellation after cron selection or a demoted admin prevents delivery', async () => {
  await device();
  for (const mode of ['cancel','demote']) {
    const id = await preview();
    await schedule(id);
    await elapse(id);
    assert.equal((await due())[0].id,id);
    if (mode === 'cancel') {
      assert.deepEqual(await cancel(id),[{ok:true}]);
      await assert.rejects(() => dispatch(id), {code:'P0001'});
    } else {
      await db.exec("reset role; update public.profiles set role='demoted' where role='super_admin'; set role service_role");
      assert.deepEqual(await dispatch(id), []);
    }
    assert.equal(await state(id),'cancelled');
    assert.deepEqual(await rows('select * from public.push_update_deliveries'), []);
  }
});

test('Competing workers and manual previews share one ledger. Cancellation wins over late callbacks', async () => {
  for (let i=0; i<23; i++) await device();
  const id = await preview();
  await schedule(id);
  await elapse(id);
  const runs = await Promise.allSettled([dispatch(id),dispatch(id)]);
  const succeeded = runs.filter(r => r.status === 'fulfilled');
  assert.equal(succeeded.length,1);
  assert.equal(succeeded[0].value.length,10);
  assert.equal(runs.find(r => r.status === 'rejected').reason.code,'P0001');
  assert.deepEqual(await due(),[]);
  await settle(id);
  const manually = await claim(await preview());
  const second = await dispatch(id);
  assert.equal(second.length,3);
  assert.equal(new Set([...succeeded[0].value,...manually,...second].map(row => row.device_id)).size,23);
  await cancel(id);
  await settle(id);
  assert.equal(await state(id),'cancelled');
  assert.deepEqual(await due(),[]);
  assert.deepEqual(await claim(await preview()),[]);
});

test('Expired jobs, provider failures and abandoned batches do not restart', async () => {
  for (let i=0;i<21;i++) await device();
  for (const mode of ['late','provider','abandoned']) {
    const id = await preview();
    await schedule(id);
    await elapse(id, mode === 'late' ? '61 minutes' : '1 minute');
    if (mode === 'late') {
      await assert.rejects(() => dispatch(id), {code:'P0001'});
    } else {
      assert.equal((await dispatch(id)).length,10);
      if (mode === 'provider') await settle(id,'failed');
      else await db.exec("reset role; update public.push_update_schedules set started_at=now()-interval '3 minutes'; set role service_role");
    }
    assert.deepEqual(await due(),[]);
    assert.equal(await state(id), mode === 'provider' ? 'failed' : 'expired');
    assert.deepEqual(await rows('select * from public.push_update_schedule_targets'),[]);
  }
});
