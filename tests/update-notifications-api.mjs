import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createClient } from '@supabase/supabase-js';

// Only test doubles can be imported by these handlers. No provider or network access.
function load(path, imports = {}) {
  const mod = { exports: {} };
  const js = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext('(function(require,module,exports){' + js + '\n})', { URL })(name => {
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

function admin({ role = 'super_admin', configured = true, recipients = [], invalid = false } = {}) {
  const calls = [], sent = [];
  const summary = { accepted: 0, failed: 0, pending: 0, remaining: recipients.length };
  const db = { rpc(name, args) {
    calls.push([name, JSON.parse(JSON.stringify(args))]);
    if (name === 'preview_app_update') return { data: previewId };
    if (name === 'app_update_counts') return { single: () => ({ data: summary }) };
    if (name === 'claim_app_update') {
      if (invalid) return { error: { code: 'P0001' } };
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
  } };
  const transport = platform => async (token, message) => {
    sent.push({ token, platform, message: JSON.parse(JSON.stringify(message)) });
    if (token === 'offline') throw Error('Device error must not be exposed');
    return token === 'expired' ? { ok: false, reason: 'apns_Unregistered' } : { ok: true };
  };
  const delivery = load('lib/push/update-delivery.ts', {
    './update-contract': contract, './index': { isPushConfigured: () => ({ apns: true, fcm: true }) },
    './apns': { apnsEnvironment: () => configured ? 'production' : 'sandbox', sendApnsNotification: transport('ios') },
    './fcm': { sendFcmNotification: transport('android') },
  });
  const post = load('app/api/admin/update-notifications/route.ts', {
    'next/server': { NextResponse: Response }, 'node:crypto': { createHash },
    '@/lib/supabaseAdmin': { getSupabaseAdmin: () => db },
    '@/lib/admin-auth': { adminPrincipalFromRequest: (_, roles) => roles.includes(role) ? { subject: owner } : null },
    '@/lib/push/update-contract': contract, '@/lib/push/update-delivery': delivery,
  }).POST;
  return { calls, sent, post };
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
