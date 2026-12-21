import assert from 'node:assert/strict';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createClient } from '@supabase/supabase-js';

// Only test doubles can be imported by these handlers. No provider or network access.
function load(path, imports = {}, context = {}) {
  const mod = { exports: {} };
  const js = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext('(function(require,module,exports){' + js + '\n})', { URL, ...context })(name => {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  }, mod, mod.exports);
  return mod.exports;
}

const origin = 'https://client.invalid';
const owner = randomUUID(), id = randomUUID(), previewId = randomUUID();
const contract = load('lib/push/update-contract.ts');
const auth = load('lib/push/device-auth.ts');
const target = { platform: 'ios', version: '1.4.10' };
const send = { ...target, action: 'send', previewId, confirm: true };
function request(body, options = {}) {
  return new Request(origin + '/?deviceId=' + id, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', origin, Authorization: 'Bearer demo', ...options },
    body: JSON.stringify(body),
  });
}

function phone() {
  const queries = [];
  const db = createClient('https://database.invalid', 'local-only', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input);
      const patch = init.body && JSON.parse(init.body);
      queries.push({ url, patch });
      const consent = patch?.update_consent_version ?? null;
      return Response.json([{ enabled: true, update_consent_at: consent ? 'today' : null,
        update_consent_version: consent, device_token: 'private', id }]);
    } },
  });
  db.auth.getUser = async token => ({ data: { user: token === 'demo' ? { id: owner } : null } });
  const imports = {
    'next/server': { NextResponse: Response }, '@/lib/supabaseAdmin': { getSupabaseAdmin: () => db },
    '@/lib/push/device-auth': auth, '@/lib/push/update-contract': contract, '@/lib/push': {},
  };
  return { queries, route: load('app/api/push-devices/updates/route.ts', imports),
    register: load('app/api/push-devices/route.ts', imports).POST };
}

test('Device preference requires auth and a literal, versioned opt-in, never device registration alone', async () => {
  const { queries, route, register } = phone();
  const yes = { enabled: true, deviceId: id, language: 'tr', appVersion: '1.4.4', consentVersion: 1 };
  assert.equal((await route.GET(request(undefined, { Authorization: '' }))).status, 401);
  assert.equal((await route.PATCH(request(yes, { Authorization: 'Bearer expired' }))).status, 401);
  for (const patch of [{ enabled: 'true' }, { consentVersion: 0 }, { language: 'xx' },
    { deviceId: 'bad' }, { appVersion: '1.04.4' }]) {
    assert.equal((await route.PATCH(request({ ...yes, ...patch }))).status, 400);
  }
  assert.equal(queries.length, 0);
  await register(request({ ...yes, platform: 'ios', token: 'fake-push-device-token', update_consent_version: 1 }));
  assert.deepEqual(Object.keys(queries[0].patch).filter(k => k.includes('consent')), []);
  assert.equal(queries[0].patch.app_version, '1.4.4');
});

test('Consent reads/writes scope by verified owner and device. Revocation also works with no client metadata', async () => {
  const { route, queries } = phone();
  const get = await route.GET(request());
  assert.match(get.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(await get.json(), { enabled: false });
  const response = await route.PATCH(request({ deviceId: id, enabled: true, language: 'ro',
    consentVersion: 1, appVersion: '1.4.4', user_id: randomUUID() }));
  assert.deepEqual(await response.json(), { enabled: true });
  assert.deepEqual(queries[1].patch, { update_consent_version: 1, app_version: '1.4.4', app_language: 'ro' });
  assert.equal(queries[1].url.searchParams.get('enabled'), 'eq.true');
  assert.deepEqual(await (await route.PATCH(request({ deviceId: id, enabled: false }))).json(), { enabled: false });
  assert.deepEqual(queries[2].patch, { update_consent_version: null });
  for (const { url } of queries) {
    assert.equal(url.searchParams.get('user_id'), 'eq.' + owner);
    assert.equal(url.searchParams.get('id'), 'eq.' + id);
    assert.ok(!url.searchParams.get('select').includes('token'));
  }
});

function admin({ role = 'super_admin', subject = owner, configured = true, recipients = [], invalid = false,
  enabled = false, schedules = [], allowed = () => true, current = null, authorize = async () => true } = {}) {
  const calls = [], sent = [];
  const env = { CRON_SECRET: 'mock-only', UPDATE_SCHEDULING_ENABLED: String(enabled) };
  const summary = { accepted: 0, failed: 0, pending: 0, remaining: recipients.length };
  const db = { rpc(name, args = {}) {
    calls.push([name, JSON.parse(JSON.stringify(args))]);
    if (name === 'preview_app_update') return { data: previewId };
    if (name === 'app_update_counts') return { single: () => ({ data: summary }) };
    if (name === 'schedule_app_update') return invalid ? {error:{code:'P0001'}} : {data:previewId};
    if (name === 'cancel_app_update') return {data:!invalid};
    if (name === 'due_app_update') return {maybeSingle: () => ({ data:current })};
    if (name === 'finish_scheduled_app_update') return {};
    if (name === 'claim_app_update' || name === 'claim_scheduled_app_update') {
      if (invalid || !allowed()) return { error: { code: 'P0001' } };
      summary.pending = recipients.length;
      summary.remaining = 0;
      return { data: recipients };
    }
    if (name === 'finish_app_update') {
      summary.accepted = args.p_accepted.length;
      summary.failed = args.p_failed.length;
      summary.pending -= summary.accepted + summary.failed;
      return {};
    }
    throw Error('Unexpected operation');
  }, from(table) {
    assert.equal(table,'push_update_schedules');
    return { select() {return this}, in() {return this}, order:() => ({data:schedules}) };
  } };
  const transport = platform => async (token, message) => {
    sent.push({ token, platform, message: JSON.parse(JSON.stringify(message)) });
    if (token === 'offline') throw Error('Device error must not be exposed');
    return token === 'expired' ? { ok: false, reason: 'apns_Unregistered' } : { ok: true };
  };
  const delivery = load('lib/push/update-delivery.ts', {
    './update-contract': contract, './index': { isPushConfigured: () => ({ apns: true, fcm: true }) },
    './apns': { apnsEnvironment: () => configured ? 'production' : 'sandbox', sendApnsNotification: transport('ios') },
    './fcm': { prepareFcmSender: async () => ({ok:await authorize(),send:transport('android')}) },
  }, {process:{env}});
  const post = load('app/api/admin/update-notifications/route.ts', {
    'next/server': { NextResponse: Response }, 'node:crypto': { createHash },
    '@/lib/supabaseAdmin': { getSupabaseAdmin: () => db },
    '@/lib/admin-auth': { adminPrincipalFromRequest: (_, roles) => roles.includes(role) ? { subject } : null },
    '@/lib/push/update-contract': contract, '@/lib/push/update-delivery': delivery,
  }).POST;
  const cron = load('app/api/cron/send-update-notifications/route.ts', {
    'node:crypto': { timingSafeEqual },
    '@/lib/supabaseAdmin': { getSupabaseAdmin: () => db },
    '@/lib/push/update-contract': contract, '@/lib/push/update-delivery': delivery,
  }, { process:{env}, Response, Buffer });
  return { calls, sent, post, cron };
}

test('Admin cannot broadcast without same origin, super admin role, selected store, valid version and confirmation', async () => {
  const { calls, post } = admin();
  assert.equal((await admin({ role: 'admin' }).post(request(send))).status, 403);
  assert.equal((await post(request(send, { origin: 'https://cross.invalid' }))).status, 403);
  for (const patch of [{ confirm: 1 }, { previewId: '' }, { platform: 'all' }, { version: '1.4.10 beta' }]) {
    assert.equal((await post(request({ ...send, ...patch }))).status, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal((await admin({ invalid: true }).post(request(send))).status, 409);
  const unavailable = admin({ configured: false });
  assert.equal((await unavailable.post(request(send))).status, 503);
  assert.equal(unavailable.calls.length, 0);
});

test('Preview never sends. Only claimed devices receive localized fixed text. No private data leaves the admin endpoint', async () => {
  const recipients = ['ok', 'expired', 'offline'].map((device_token, i) =>
    ({ device_token, device_id: randomUUID(), language: ['ro', 'tr', 'en'][i] }));
  const { calls, post, sent } = admin({ recipients });
  const preview = await (await post(request({ ...target, action: 'preview' }))).json();
  assert.equal(preview.remaining, 3);
  assert.equal(sent.length, 0);
  assert.deepEqual(calls.map(c => c[0]), ['preview_app_update', 'app_update_counts']);
  const result = await (await post(request({ ...send, title: 'override', url: origin }))).json();
  assert.equal(sent.length, 3);
  assert.equal(result.accepted, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.pending, 1);
  assert.equal(result.remaining, 0);
  assert.deepEqual(sent[0].message, { ...preview.messages.ro, data: { screen: 'app-update', version: target.version } });
  assert.equal(sent[0].platform, 'ios');
  assert.equal(calls[0][1].p_actor, calls[2][1].p_actor);
  assert.deepEqual(calls[3][1].p_expired, [recipients[1].device_id]);
  assert.doesNotMatch(JSON.stringify(result), /device_id|device_token|expired|offline|private/);
});

test('Only Android uses FCM. An ambiguous whole batch failure stops the admin loop', async () => {
  const { post, sent } = admin({ recipients: [{ device_id: id, language: 'sq', device_token: 'offline' }] });
  const result = await post(request({ ...send, platform: 'android' }));
  assert.equal(result.status, 502);
  assert.equal(sent[0].platform, 'android');
  assert.doesNotMatch(await result.text(), /Device error|offline/);
});

const sendAt = new Date(Date.now() + 30 * 60000).toISOString();
const schedule = {...send, action:'schedule', sendAt};
const cancel = {...target, action:'cancel', scheduleId:previewId};
const job = {...target, id:previewId, sendAt, state:'queued'};
const tick = (secret = 'mock-only', query = '') => new Request(origin + '/api/cron/send-update-notifications' + query, {
  headers: { Authorization:'Bearer ' + secret },
});

test('Schedule creation requires a named administrator, explicit confirmation, a fresh preview and a future UTC time', async () => {
  assert.equal((await admin().post(request(schedule))).status,403);
  assert.equal((await admin({enabled:true,subject:null}).post(request(schedule))).status,403);
  assert.equal((await admin({enabled:true,role:'admin'}).post(request(schedule))).status,403);
  assert.equal((await admin({enabled:true,invalid:true}).post(request(schedule))).status,409);
  const { calls, post, sent } = admin({enabled:true});
  for (const patch of [{sendAt:undefined},{sendAt:'2024-01-01T00:00:00.000Z'}, {sendAt:'2051-01-01T00:00:00.000Z'},
    {sendAt:'invalid'}, {sendAt:sendAt.slice(0,-1)}, {confirm:'true'}, {previewId:''}, {action:'send'}]) {
    assert.equal((await post(request({...schedule,...patch}))).status,400);
  }
  assert.equal(calls.length,0);
  assert.deepEqual(await (await post(request(schedule))).json(),job);
  assert.equal(sent.length,0);
  assert.equal(calls[0][0],'schedule_app_update');
  assert.equal(calls[0][1].p_admin_id,owner);
  assert.equal(calls[0][1].p_send_at,sendAt);
  assert.equal(calls[0][1].p_preview_id,previewId);
});

test('Preview exposes a queued job without private information. Cancelling stays available with the scheduler off', async () => {
  const { calls, post, sent } = admin({enabled:true,schedules:[job]});
  const preview = await (await post(request({...target,action:'preview'}))).json();
  assert.equal(preview.canSchedule,true);
  assert.deepEqual(preview.schedules,[job]);
  assert.doesNotMatch(JSON.stringify(preview),/device_token|admin_id|actor/);
  assert.equal((await post(request(schedule))).status,409);
  assert.equal((await post(request(send))).status,409);
  assert.equal(sent.length,0);
  assert.equal(calls.length,2);
  assert.equal((await admin({role:'admin'}).post(request(cancel))).status,403);
  assert.equal((await admin({invalid:true}).post(request(cancel))).status,409);
  assert.deepEqual(await (await admin({configured:false}).post(request(cancel))).json(),{cancelled:previewId});
});

test('No scheduler activity without the feature flag, bearer and closed request shape', async () => {
  const {calls,cron} = admin({enabled:true,current:job});
  assert.equal((await cron.HEAD()).status,405);
  assert.equal((await cron.GET(tick('bogus'))).status,401);
  assert.equal((await cron.GET(tick('mock-only','?version=1.4.10'))).status,401);
  assert.equal(calls.length,0);
  const disabled = admin({current:job});
  assert.equal((await disabled.cron.GET(tick())).status,503);
  assert.equal(disabled.calls.length,0);
  assert.deepEqual(await (await admin({enabled:true}).cron.GET(tick())).json(),{code:'idle'});
});

test('Consent is claimed after Android authorization, including cancellation while the transport is warming up', async () => {
  const current = {...job,platform:'android'};
  const recipients = [{device_token:'ok',device_id:id,language:'en'}];
  const waiting = Promise.withResolvers();
  const started = Promise.withResolvers();
  let allowed = true;
  const control = admin({enabled:true,current,recipients,allowed:() => allowed,authorize:() => {
    started.resolve(); return waiting.promise;
  }});
  const pending = control.cron.GET(tick());
  await started.promise;
  assert.deepEqual(control.calls.map(([name])=>name),['due_app_update']);
  allowed = false;
  waiting.resolve(true);
  assert.deepEqual(await (await pending).json(),{code:'skipped'});
  assert.equal(control.sent.length,0);
  const unavailable = admin({enabled:true,current,recipients,authorize:async () => false});
  assert.equal((await unavailable.cron.GET(tick())).status,502);
  assert.deepEqual(unavailable.calls.map(([name])=>name),['due_app_update','finish_scheduled_app_update']);
  assert.equal(unavailable.calls[1][1].p_state,'unavailable');
  assert.equal(unavailable.sent.length,0);
});

test('A scheduled send uses the shared delivery receipts, ten per tick, stopping on provider failure', async () => {
  for (const [count,token,state] of [[0,'ok','done'],[1,'ok','done'],[10,'ok','queued'],[3,'offline','failed']]) {
    let prepared = 0;
    const recipients = Array.from({length:count}, () => ({device_token:token,device_id:randomUUID(),language:'ro'}));
    const {cron,calls,sent} = admin({enabled:true,current:{...job,platform:'android'},recipients,
      authorize:async () => {prepared++;return true;}});
    const result = await cron.GET(tick());
    assert.equal(result.status,state === 'failed' ? 502 : 200);
    assert.equal(prepared,1);
    assert.equal(sent.length,count);
    assert.equal(calls[1][0],'claim_scheduled_app_update');
    assert.equal(calls[1][1].p_id,previewId);
    if (count) {
      assert.equal(calls[2][0],'finish_app_update');
      assert.deepEqual(sent[0].message,{...contract.updateMessages(target.version).ro,data:{screen:'app-update',version:target.version}});
    }
    assert.deepEqual(calls.at(-1),['finish_scheduled_app_update',{p_id:previewId,p_state:state}]);
    assert.doesNotMatch(await result.text(),/device_token|admin_id|actor|offline/);
  }
});

test('One prepared Android transport handles a whole batch and preserves individual push behavior', async () => {
  const account = { project_id:'fake', client_email:'test@example.invalid', private_key:'mock-only' };
  const operations = [];
  const crypto = { createSign: () => ({update: () => ({sign: () => Buffer.from('mock')})}) };
  const fcm = load('lib/push/fcm.ts', {'node:crypto':{default:crypto}}, {
    process:{env:{ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(account) }},
    AbortSignal, Buffer, URLSearchParams,
    fetch: async (url,init) => {
      const { hostname } = new URL(url);
      operations.push(hostname);
      if (hostname === 'oauth2.googleapis.com') return Response.json({access_token:'fake-token',expires_in:3600});
      assert.equal(hostname,'fcm.googleapis.com');
      assert.equal(init.headers.Authorization,'Bearer fake-token');
      const {token} = JSON.parse(init.body).message;
      if (token === 'retired') return Response.json({error:{details:[{errorCode:'UNREGISTERED'}]}},{status:404});
      return Response.json({});
    },
  });
  const sender = await fcm.prepareFcmSender();
  assert.equal(sender.ok,true);
  const message = contract.updateMessages(target.version).tr;
  const results = await Promise.all(Array.from({length:10},(_,i)=>sender.send('fake-'+i,message)));
  assert.ok(results.every(result => result.ok && !result.shouldDisableToken));
  const retired = await fcm.sendFcmNotification('retired',message);
  assert.equal(retired.reason,'fcm_UNREGISTERED');
  assert.equal(retired.shouldDisableToken,true);
  assert.deepEqual(operations,['oauth2.googleapis.com',...Array(11).fill('fcm.googleapis.com')]);
});
