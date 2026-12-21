import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const deviceId = '11111111-aaaa-4aaa-8aaa-000000000001';
const session = 'test-session';
const signal = new AbortController().signal;

// Exercise the real device queue, JSON client and notification callback without
// contacting a provider, backend or app store.
function phone({ platform = 'ios', permission = 'granted', registered = deviceId } = {}) {
  const storage = new Map([['l2t_push_device_id', registered]]);
  const listeners = new Map(), calls = [], responses = [];
  let prompts = 0, registrations = 0;
  const window = {
    setTimeout, clearTimeout,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    Capacitor: {
      getPlatform: () => platform, isNativePlatform: () => platform !== 'web',
      Plugins: {
        PushNotifications: {
          checkPermissions: async () => ({ receive: permission }),
          requestPermissions: async () => { prompts++; return { receive: 'granted' }; },
          register: async () => { registrations++; listeners.get('registration')({ value: 'test-push-token' }); },
          addListener: async (name, fn) => {
            listeners.set(name, fn);
            return { remove: async () => listeners.delete(name) };
          },
        },
        CapacitorHttp: { request: async args => {
          calls.push(JSON.parse(JSON.stringify(args)));
          if (!responses.length) throw Error('Unexpected request');
          return { status: 200, data: await responses.shift() };
        } },
      },
    },
  };
  const imports = {
    './config': { config: { appVersion: '2.0.5', apiBaseUrl: 'https://example.invalid' } },
    './i18n': { localeFromStorage: () => 'ro' },
    './locale': realLocaleModule('./locale'),
  };
  function load(file) {
    const output = { exports: {} };
    const source = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { window })(
      name => { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; }, output, output.exports,
    );
    return output.exports;
  }
  imports['../../../lib/push/update-contract'] = load('lib/push/update-contract.ts');
  imports['./capacitor'] = load('mobile/src/lib/capacitor.ts');
  imports['./pushSession'] = load('mobile/src/lib/pushSession.ts');
  imports['./api'] = load('mobile/src/lib/api.ts');
  return {
    push: load('mobile/src/lib/push.ts'), calls, responses, storage, listeners,
    get prompts() { return prompts; }, get registrations() { return registrations; },
  };
}

test('silent device registration supplies the app version and language without replaying consent', async () => {
  const h = phone();
  h.responses.push({ success: true, deviceId });
  assert.equal(await h.push.syncPushAfterLogin(() => session), true);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].data, { platform: 'ios', token: 'test-push-token', appVersion: '2.0.5', language: 'ro' });
  assert.equal(h.prompts, 0);
  assert.equal(h.registrations, 1);
  assert.ok(!JSON.stringify([...h.storage]).includes('test-push-token'));
});

test('release opt-in is an explicit, authenticated, device-scoped write with a confirmed boolean', async () => {
  const h = phone();
  h.responses.push({ enabled: false }, { enabled: true });
  assert.equal(await h.push.requestUpdateConsent(deviceId, session, signal), false);
  assert.equal(h.calls[0].method, 'GET');
  assert.equal(h.calls[0].url, 'https://example.invalid/api/push-devices/updates?deviceId=' + deviceId);
  assert.equal(h.calls[0].data, undefined);
  assert.equal(await h.push.requestUpdateConsent(deviceId, session, signal, { enabled: true, language: 'sq' }), true);
  assert.equal(h.calls[1].method, 'PATCH');
  assert.equal(h.calls[1].url, 'https://example.invalid/api/push-devices/updates');
  assert.deepEqual(h.calls[1].data, { deviceId, enabled: true, language: 'sq', consentVersion: 1, appVersion: '2.0.5' });
  assert.ok(h.calls.every(call => call.headers.Authorization === 'Bearer ' + session));
  assert.equal(h.prompts + h.registrations, 0);
  assert.deepEqual([...h.storage], [['l2t_push_device_id', deviceId]]);
});

test('denied OS permission prevents grants without prompting but never prevents withdrawal', async () => {
  const h = phone({ permission: 'denied' });
  await assert.rejects(h.push.requestUpdateConsent(deviceId, session, signal, { enabled: true, language: 'tr' }));
  assert.equal(h.calls.length, 0);
  h.responses.push({ enabled: false });
  assert.equal(await h.push.requestUpdateConsent(deviceId, session, signal, { enabled: false, language: 'tr' }), false);
  assert.equal(h.calls[0].data.enabled, false);
  assert.equal(h.prompts + h.registrations, 0);
});

test('invalid ownership and stale or cancelled operations never send a consent request', async () => {
  const h = phone();
  const grant = { enabled: true, language: 'en' };
  await assert.rejects(h.push.requestUpdateConsent(deviceId, '', signal, grant));
  await assert.rejects(h.push.requestUpdateConsent(deviceId, session, AbortSignal.abort(), grant));
  h.storage.set('l2t_push_preference_v1', 'disabled');
  await assert.rejects(h.push.requestUpdateConsent(deviceId, session, signal, grant));
  h.storage.delete('l2t_push_preference_v1');
  const pending = h.push.requestUpdateConsent(deviceId, session, signal, grant);
  h.storage.set('l2t_push_device_id', 'invalid-id');
  await assert.rejects(pending);
  assert.equal(h.push.currentPushDeviceId(), null);
  assert.equal(h.calls.length, 0);
});

test('malformed or unconfirmed changes fail closed and never auto-retry a write', async () => {
  const h = phone();
  h.responses.push({ enabled: 'false' }, { enabled: false }, { enabled: true });
  await assert.rejects(h.push.requestUpdateConsent(deviceId, session, signal));
  await assert.rejects(h.push.requestUpdateConsent(deviceId, session, signal, { enabled: true, language: 'en' }));
  assert.equal(await h.push.requestUpdateConsent(deviceId, session, signal), true);
  assert.deepEqual(h.calls.map(call => call.method), ['GET', 'PATCH', 'GET']);
});

test('tapping an update opens only the trusted platform listing while price alerts keep their own destination', () => {
  for (const [platform, listing] of [
    ['ios', 'https://apps.apple.com/app/id6798807237'],
    ['android', 'https://play.google.com/store/apps/details?id=tr.com.letsgo2travel.app'],
  ]) {
    const h = phone({ platform }), opened = [];
    const close = h.push.initPushTapListener(() => opened.push('prices'), url => opened.push(url));
    const action = h.listeners.get('pushNotificationActionPerformed');
    const tap = data => action({ notification: { data } });
    tap({ screen: 'app-update', version: '2.0.6', url: 'https://example.invalid/untrusted' });
    tap({ screen: 'app-update', version: 'not-a-version' });
    tap({ screen: 'unknown' });
    tap({ screen: 'price-alerts' });
    tap({});
    close();
    tap({ screen: 'app-update', version: '2.0.6' });
    assert.deepEqual(opened, [listing, 'prices', 'prices']);
  }
});
