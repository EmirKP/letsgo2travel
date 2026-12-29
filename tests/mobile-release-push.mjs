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
function phone({ platform = 'ios', permission = 'granted', registered = deviceId, shortRegistration = false } = {}) {
  const storage = new Map([['l2t_push_device_id', registered]]);
  const listeners = new Map(), calls = [], responses = [], retries = new Map();
  let prompts = 0, registrations = 0, unregistrations = 0;
  const window = {
    setTimeout: (fn,ms) => {
      // Model the native deadline without waiting 20 s. A simulated failed
      // detach is retried explicitly by these tests, never on a real timer.
      if(ms===5000){const key=Symbol();retries.set(key,fn);return key;}
      return setTimeout(fn,shortRegistration && ms===20000 ? 25 : ms);
    }, clearTimeout: timer=>{if(!retries.delete(timer))clearTimeout(timer);},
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
          unregister: async () => { unregistrations++; },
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
    native: window.Capacitor.Plugins.PushNotifications, local: window.localStorage, retries,
    get unregistrations() { return unregistrations; },
    get prompts() { return prompts; }, get registrations() { return registrations; },
  };
}

const owner = '22222222-bbbb-4bbb-8bbb-000000000002';
const rotated = '33333333-cccc-4ccc-8ccc-000000000003';
const otherOwner = '44444444-dddd-4ddd-8ddd-000000000004';
const tick = () => new Promise(resolve => setImmediate(resolve));
const detached = {success:true,disabled:1};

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

test('native registration cannot block the queue if the bridge never resolves', async () => {
  for (const withEvent of [true,false]) {
    const h=phone({shortRegistration:true});
    h.native.register=()=>{
      if(withEvent)h.listeners.get('registration')({value:'simulated'});
      return new Promise(()=>{});
    };
    if (withEvent) h.responses.push({ success:true,deviceId });
    const synced=h.push.syncPushAfterLogin(()=>session);
    let timer;
    try {
      const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve('stuck'),180);});
      assert.equal(await Promise.race([synced,deadline]),withEvent);
    } finally { clearTimeout(timer); }
    assert.equal(h.listeners.size,0);
    h.responses.push(detached);
    assert.equal(await h.push.disablePush(()=>session,owner),true);
    assert.equal(h.unregistrations,1);
  }
});

test('concurrent foreground and login replay the same registration just once',async()=>{
  const h=phone();
  h.responses.push({success:true,deviceId});
  const results=await Promise.all(Array.from({length:8},()=>h.push.syncPushAfterLogin(()=>session)));
  assert.equal(h.calls.length,1);
  assert.ok(results.every(Boolean));
  assert.equal(h.prompts,0);
  h.responses.push({success:true,deviceId});
  assert.equal(await h.push.syncPushAfterLogin(()=>session),true);
  assert.equal(h.calls.length,2);
});

test('a queued action whose session ended cannot request permission or register a device',async()=>{
  for(const explicit of [true,false]){
    const h=phone({permission:explicit?'prompt':'granted'});
    let login=session;
    const work=explicit?h.push.enablePushForUser(()=>login):h.push.syncPushAfterLogin(()=>login);
    login='';
    const result=await work;
    assert.equal(explicit?result.ok:result,false);
    assert.equal(h.prompts+h.registrations+h.calls.length,0);
  }
});

test('ending a session during a permission prompt prevents the subsequent registration',async()=>{
  const h=phone({permission:'prompt'});
  let login=session;
  h.native.requestPermissions=async()=>{login='';return {receive:'granted'};};
  const result=await h.push.enablePushForUser(()=>login);
  assert.equal(result.reason,'no_session');
  assert.equal(h.registrations+h.calls.length,0);
});

test('a delayed native registration is never granted after explicit disable',async()=>{
  const h=phone();
  const permission=Promise.withResolvers();
  h.native.checkPermissions=()=>permission.promise;
  const enable=h.push.enablePushForUser(()=>session);
  await tick();
  const stop=h.push.disablePush(()=>session,owner);
  h.responses.push(detached);
  permission.resolve({receive:'granted'});
  assert.equal((await enable).ok,false);
  assert.equal(await stop,true);
  assert.deepEqual(h.calls.map(c=>c.method),['DELETE']);
  assert.equal(h.push.isPushEnabledForDevice(),false);
});

test('logout and explicit disable retire both current-device IDs if a POST rotates the registration',async()=>{
  for(const logout of [true,false]){
    const h=phone();
    const held=Promise.withResolvers();
    h.responses.push(held.promise,detached,detached);
    const sync=h.push.syncPushAfterLogin(()=>session);
    await tick();
    assert.equal(h.calls[0].method,'POST');
    const seen=[];
    const off=h.push.subscribePushDevice(()=>seen.push(h.push.currentPushDeviceId()));
    const stop=logout?h.push.detachPushForLogout(()=>session,owner):h.push.disablePush(()=>session,owner);
    held.resolve({success:true,deviceId:rotated});
    await sync;
    assert.equal(await stop,true);
    assert.deepEqual(h.calls.slice(1).map(c=>c.data.id).sort(),[deviceId,rotated]);
    assert.ok(h.calls.slice(1).every(c=>c.method==='DELETE'&&!c.data.all));
    assert.ok(seen.every(id=>id===null));
    off();
    assert.equal(h.push.currentPushDeviceId(),null);
    assert.equal(h.push.isPushEnabledForDevice(),logout);
    assert.equal(h.push.hasPendingPushDetach(),false);
  }
});

test('failed retirements survive restart, stay scoped, and retries do not touch a new owner',async()=>{
  const h=phone();
  const held=Promise.withResolvers();
  h.responses.push(held.promise,{success:false},{});
  const sync=h.push.syncPushAfterLogin(()=>session);
  await tick();
  const stop=h.push.detachPushForLogout(()=>session,owner);
  held.resolve({success:true,deviceId:rotated});
  await sync;
  assert.equal(await stop,false);
  assert.equal(h.unregistrations,1);
  const resumed=phone({registered:null});
  for (const [key,value] of h.storage) resumed.storage.set(key,value);
  assert.ok(!JSON.stringify([...h.storage]).includes(session));
  assert.ok(!JSON.stringify([...h.storage]).includes('test-push-token'));
  assert.equal(resumed.push.hasPendingPushDetach(),true);
  assert.equal(await resumed.push.retryPendingPushDetach(()=>'other',otherOwner),false);
  assert.equal(resumed.calls.length,0);
  resumed.responses.push({success:true,deviceId:rotated},detached);
  assert.equal(await resumed.push.syncPushAfterLogin(()=>'other'),true);
  assert.equal(await resumed.push.retryPendingPushDetach(()=>session,owner),true);
  assert.deepEqual(resumed.calls.map(c=>c.method),['POST','DELETE']);
  assert.deepEqual(resumed.calls[1].data,{id:deviceId});
  assert.equal(resumed.calls[1].headers.Authorization,'Bearer '+session);
  assert.equal(resumed.push.currentPushDeviceId(),rotated);
  assert.equal(resumed.push.hasPendingPushDetach(),false);
});

test('malformed registration results cannot replace an existing device or silently grant push',async()=>{
  for(const response of [{success:false,deviceId:rotated},{success:true,deviceId:'not-a-device'}]){
    const h=phone();
    h.responses.push(response,response);
    assert.equal(await h.push.syncPushAfterLogin(()=>session),false);
    assert.equal((await h.push.enablePushForUser(()=>session)).ok,false);
    assert.equal(h.push.currentPushDeviceId(),deviceId);
    assert.equal(h.push.hasInMemoryPushToken(),false);
  }
});

test('a storage write failure still allows withdrawal on the just registered device',async()=>{
  const h=phone({registered:null});
  h.local.setItem=()=>{throw Error('storage full');};
  h.responses.push({success:true,deviceId:rotated},{enabled:false},detached);
  assert.equal((await h.push.enablePushForUser(()=>session)).ok,true);
  assert.equal(h.push.currentPushDeviceId(),rotated);
  assert.equal(h.push.isPushEnabledForDevice(),true);
  assert.equal(await h.push.requestUpdateConsent(rotated,session,signal,{enabled:false,language:'en'}),false);
  assert.equal(await h.push.disablePush(()=>session,owner),true);
  assert.deepEqual(h.calls[2].data,{id:rotated});
  assert.equal(h.push.currentPushDeviceId(),null);
  assert.equal(h.push.isPushEnabledForDevice(),false);
});

test('two owners whose detaches fail each get a scoped retry without sharing credentials',async()=>{
  const h=phone();
  h.responses.push({success:false},{success:true,deviceId:rotated},{success:false},detached,detached);
  assert.equal(await h.push.detachPushForLogout(()=>session,owner),false);
  assert.equal(await h.push.syncPushAfterLogin(()=>'other'),true);
  assert.equal(await h.push.detachPushForLogout(()=>'other',otherOwner),false);
  assert.equal(h.retries.size,2);
  for (const run of h.retries.values())run();
  await tick();
  assert.deepEqual(h.calls.slice(3).map(c=>[c.headers.Authorization,c.method,c.data.id]),[
    ['Bearer '+session,'DELETE',deviceId],['Bearer other','DELETE',rotated],
  ]);
  assert.equal(h.push.hasPendingPushDetach(),false);
});

test('successful re-registration of the same ID cancels all old retries for it',async()=>{
  const h=phone();
  h.responses.push({success:false},{success:true,deviceId});
  await h.push.detachPushForLogout(()=>session,owner);
  assert.equal(h.retries.size,1);
  const late=[...h.retries.values()][0];
  await h.push.syncPushAfterLogin(()=>'other');
  assert.equal(h.retries.size,0);
  late();await tick();
  assert.equal(h.calls.length,2);
  assert.equal(h.push.currentPushDeviceId(),deviceId);
  assert.equal(h.push.hasPendingPushDetach(),false);
});

test('disabling with a full store retries saving the preference once removal frees space',async()=>{
  const h=phone();
  h.storage.set('l2t_push_preference_v1','enabled');
  h.local.setItem=(k,v)=>{
    if(h.storage.has('l2t_push_device_id'))throw Error('quota');
    h.storage.set(k,v);
  };
  h.responses.push(detached);
  assert.equal(await h.push.disablePush(()=>session,owner),true);
  assert.equal(h.storage.get('l2t_push_preference_v1'),'disabled');
  assert.equal(h.storage.has('l2t_push_pending_detach_v1'),false);
});

test('a notification preference response arriving after logout is discarded',async()=>{
  const h=phone();
  const reply=Promise.withResolvers();
  h.responses.push(reply.promise,detached);
  const read=h.push.requestUpdateConsent(deviceId,session,signal);
  await tick();
  const close=h.push.detachPushForLogout(()=>session,owner);
  reply.resolve({enabled:true});
  await assert.rejects(read);
  assert.equal(await close,true);
  assert.equal(h.push.currentPushDeviceId(),null);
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
