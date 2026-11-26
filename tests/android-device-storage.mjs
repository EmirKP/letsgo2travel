import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const legacyKeys = {
  locale: "l2t-language-v1",
  onboarding: "l2t.mobile.onboarding.v2",
  translations: "l2t:saved-translations:v1",
  releaseSeen: "l2t.mobile.release-seen",
};
const plain = value => JSON.parse(JSON.stringify(value));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture({ native = true, platform = "android", durable = new Map(), legacy = {}, beforeLoad, beforeWrite, brokenMirror = false } = {}) {
  const web = new Map(Object.entries(legacy));
  const reads = [], mirrors = [], loads = [], writes = [], pluginNames = [];
  const localStorage = {
    getItem(key) { reads.push(key); return web.get(key) ?? null; },
    setItem(key, value) {
      if (brokenMirror) throw new Error("WebView storage unavailable");
      mirrors.push([key, value]); web.set(key, value);
    },
    removeItem(key) { web.delete(key); },
  };
  const bridge = {
    async load(input) {
      loads.push(plain(input));
      if (beforeLoad) await beforeLoad(input, loads.length);
      // Native contract: migrate only absent keys, then return all four keys.
      for (const key of Object.keys(legacyKeys)) {
        if (!durable.has(key) && Object.hasOwn(input.legacy, key)) durable.set(key, input.legacy[key]);
      }
      return Object.fromEntries(Object.keys(legacyKeys).map(key => [key, durable.get(key) ?? null]));
    },
    async write(input) {
      writes.push(plain(input));
      if (beforeWrite) await beforeWrite(input, writes.length);
      durable.set(input.key, input.value);
    },
  };
  const events = [];
  const context = vm.createContext({
    localStorage, Blob, Date, crypto: { randomUUID },
    window: { localStorage, dispatchEvent: event => { events.push(event.type); }, setTimeout },
    CustomEvent: class { constructor(type) { this.type = type; } },
  });
  const cache = new Map();
  function load(name) {
    if (cache.has(name)) return cache.get(name).exports;
    const file = `mobile/src/lib/${name}.ts`;
    const output = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const moduleRecord = { exports: {} };
    cache.set(name, moduleRecord);
    const imports = {
      "./capacitor": {
        isNativePlatform: () => native,
        nativePlatform: () => platform,
        plugin: name => { pluginNames.push(name); return name === "AndroidDeviceStorage" ? bridge : undefined; },
      },
      "./offlineTranslation": { TRANSLATION_LANGUAGES: [["tr", "Türkçe"], ["en", "English"], ["sq", "Shqip"]] },
      "./id": { createId: randomUUID },
      "./accountCollections": {},
      "./routeOutbox": {},
      "./liveActivityGeneration": {},
      "./guestData": {},
    };
    vm.runInContext(`(function(require,module,exports){${output}\n})`, context, { filename: file })(
      request => Object.hasOwn(imports, request) ? imports[request] : load(request.replace(/^\.\//, "")),
      moduleRecord, moduleRecord.exports,
    );
    return moduleRecord.exports;
  }
  return { api: load("androidDeviceStorage"), load, web, durable, reads, mirrors, loads, writes, pluginNames, bridge, events };
}

test("Android migrates only the four allowed legacy values and coalesces startup loading", async () => {
  const started = deferred(), release = deferred();
  const f = fixture({
    legacy: { [legacyKeys.locale]: "sq", [legacyKeys.onboarding]: "done", [legacyKeys.translations]: "[]", [legacyKeys.releaseSeen]: "1.4.2-27", "unrelated:private": "never-send" },
    beforeLoad: async () => { started.resolve(); await release.promise; },
  });
  const first = f.api.initializeAndroidDeviceStorage();
  const second = f.api.initializeAndroidDeviceStorage();
  assert.equal(first, second);
  await started.promise;
  assert.deepEqual(f.loads, [{ legacy: { locale: "sq", onboarding: "done", translations: "[]", releaseSeen: "1.4.2-27" } }]);
  assert.deepEqual([...f.reads].sort(), Object.values(legacyKeys).sort());
  assert.throws(() => f.api.readAndroidDeviceValue("translations"), /unavailable/);
  release.resolve();
  await first;
  for (const [key, value] of Object.entries({ locale: "sq", onboarding: "done", translations: "[]", releaseSeen: "1.4.2-27" })) {
    assert.equal(f.api.readAndroidDeviceValue(key), value);
    assert.equal(f.durable.get(key), value);
  }
  assert.equal(f.web.get("unrelated:private"), "never-send");
  assert.equal(f.mirrors.length, 0);
  await f.api.initializeAndroidDeviceStorage();
  assert.equal(f.loads.length, 1);
  assert.deepEqual(f.pluginNames, ["AndroidDeviceStorage"]);
});

test("Native values override stale WebView data and survive a fresh JS context with empty WebView storage", async () => {
  const durable = new Map([["locale", "en"], ["onboarding", "complete"], ["translations", "[]"], ["releaseSeen", "1.4.2-27"]]);
  const first = fixture({ durable, legacy: { [legacyKeys.locale]: "tr", [legacyKeys.onboarding]: "old", [legacyKeys.translations]: '[{"stale":true}]', [legacyKeys.releaseSeen]: "1.4.1-26" } });
  await first.api.initializeAndroidDeviceStorage();
  assert.equal(first.api.readAndroidDeviceValue("locale"), "en");
  assert.equal(first.api.readAndroidDeviceValue("translations"), "[]", "an intentional empty native array must not revive deleted cards");
  assert.equal(first.api.readAndroidDeviceValue("releaseSeen"), "1.4.2-27");
  const restarted = fixture({ durable });
  await restarted.api.initializeAndroidDeviceStorage();
  assert.deepEqual(restarted.loads, [{ legacy: {} }]);
  assert.equal(restarted.api.readAndroidDeviceValue("locale"), "en");
  assert.equal(restarted.api.readAndroidDeviceValue("onboarding"), "complete");
  assert.equal(restarted.api.readAndroidDeviceValue("translations"), "[]");
  assert.equal(restarted.api.readAndroidDeviceValue("releaseSeen"), "1.4.2-27");
  assert.equal(restarted.web.size, 0);
});

test("A write resolves and updates its snapshot/mirror only after durable native commit", async () => {
  const started = deferred(), release = deferred();
  const f = fixture({ durable: new Map([["locale", "tr"]]), legacy: { [legacyKeys.locale]: "tr" }, beforeWrite: async () => { started.resolve(); await release.promise; } });
  await f.api.initializeAndroidDeviceStorage();
  let completed = false;
  const saving = f.api.writeAndroidDeviceValue("locale", "sq").then(() => { completed = true; });
  await started.promise;
  assert.equal(completed, false);
  assert.equal(f.api.readAndroidDeviceValue("locale"), "tr");
  assert.equal(f.durable.get("locale"), "tr");
  assert.equal(f.web.get(legacyKeys.locale), "tr");
  assert.equal(f.mirrors.length, 0);
  release.resolve();
  await saving;
  assert.equal(completed, true);
  assert.equal(f.api.readAndroidDeviceValue("locale"), "sq");
  assert.equal(f.durable.get("locale"), "sq");
  assert.deepEqual(f.mirrors, [[legacyKeys.locale, "sq"]]);
});

test("Native write failure preserves prior values and does not poison the next queued write", async () => {
  const f = fixture({ durable: new Map([["locale", "tr"]]), legacy: { [legacyKeys.locale]: "tr" }, beforeWrite: async (_, count) => { if (count === 1) throw new Error("commit failed"); } });
  await f.api.initializeAndroidDeviceStorage();
  const failed = f.api.writeAndroidDeviceValue("locale", "en");
  const rejected = assert.rejects(failed, /commit failed/);
  await rejected;
  assert.equal(f.api.readAndroidDeviceValue("locale"), "tr");
  assert.equal(f.web.get(legacyKeys.locale), "tr");
  await f.api.writeAndroidDeviceValue("locale", "sq");
  assert.equal(f.durable.get("locale"), "sq");
  assert.equal(f.api.readAndroidDeviceValue("locale"), "sq");
  assert.deepEqual(f.mirrors, [[legacyKeys.locale, "sq"]]);
});

test("A failed WebView mirror does not undo an already committed native write", async () => {
  const f = fixture({ brokenMirror: true });
  await f.api.writeAndroidDeviceValue("onboarding", "complete");
  assert.equal(f.api.readAndroidDeviceValue("onboarding"), "complete");
  assert.equal(f.durable.get("onboarding"), "complete");
  assert.equal(f.web.size, 0);
});

test("Failed native load remains unavailable and can be retried without restarting the app", async () => {
  const f = fixture({ legacy: { [legacyKeys.locale]: "sq", [legacyKeys.translations]: "[]" }, beforeLoad: async (_, count) => { if (count === 1) throw new Error("load failed"); } });
  await assert.rejects(f.api.initializeAndroidDeviceStorage(), /load failed/);
  assert.throws(() => f.api.readAndroidDeviceValue("translations"), /unavailable/);
  assert.equal(f.api.readAndroidDeviceValue("locale"), "sq");
  assert.equal(f.durable.size, 0);
  await f.api.initializeAndroidDeviceStorage();
  assert.equal(f.loads.length, 2);
  assert.equal(f.api.readAndroidDeviceValue("translations"), "[]");
});

test("Missing/incomplete native snapshots are rejected and a later valid load recovers", async () => {
  const f = fixture();
  const load = f.bridge.load;
  for (const result of [null, {}, { locale: "tr", onboarding: null, translations: 42, releaseSeen: null }, { locale: "tr", onboarding: null, translations: "[]" }]) {
    f.bridge.load = async () => result;
    await assert.rejects(f.api.initializeAndroidDeviceStorage(), /unavailable/);
    assert.throws(() => f.api.readAndroidDeviceValue("translations"), /unavailable/);
  }
  f.bridge.load = load;
  await f.api.initializeAndroidDeviceStorage();
  assert.equal(f.api.readAndroidDeviceValue("translations"), null);
});

test("Web and iOS initialization skip the Android bridge and leave local data untouched", async () => {
  for (const options of [{ native: false, platform: "web" }, { native: true, platform: "ios" }]) {
    const f = fixture({ ...options, legacy: { [legacyKeys.locale]: "tr", [legacyKeys.translations]: "[]" } });
    assert.equal(f.api.usesAndroidDeviceStorage(), false);
    await f.api.initializeAndroidDeviceStorage();
    assert.equal(f.loads.length, 0);
    assert.equal(f.pluginNames.length, 0);
    assert.equal(f.reads.length, 0);
    assert.equal(f.mirrors.length, 0);
    assert.equal(f.web.get(legacyKeys.translations), "[]");
  }
});

test("Oversized legacy translations never cross the bridge and cannot replace a native empty reset", async () => {
  const oversized = "ş".repeat(250_001);
  const absent = fixture({ legacy: { [legacyKeys.translations]: oversized } });
  await absent.api.initializeAndroidDeviceStorage();
  assert.deepEqual(absent.loads, [{ legacy: {} }]);
  assert.equal(absent.api.readAndroidDeviceValue("translations"), oversized, "retain the corruption/reset path without migrating oversized input");
  const cleared = fixture({ durable: new Map([["translations", "[]"]]), legacy: { [legacyKeys.translations]: oversized } });
  await cleared.api.initializeAndroidDeviceStorage();
  assert.equal(cleared.api.readAndroidDeviceValue("translations"), "[]");
});

const card = (text, translation) => ({ source: "tr", target: "en", text, translation });

test("Concurrent translation saves wait for native commits and preserve both logical edits", async () => {
  const started = deferred(), release = deferred();
  const f = fixture({ beforeWrite: async (_, count) => { if (count === 1) { started.resolve(); await release.promise; } } });
  await f.api.initializeAndroidDeviceStorage();
  const translations = f.load("savedTranslations");
  const first = translations.saveTranslation(card("Merhaba", "Hello"));
  const second = translations.saveTranslation(card("Teşekkürler", "Thank you"));
  let firstDone = false, secondDone = false;
  void first.then(() => { firstDone = true; });
  void second.then(() => { secondDone = true; });
  await started.promise;
  assert.equal(firstDone, false);
  assert.equal(secondDone, false);
  assert.equal(f.writes.length, 1, "second read-modify-write must wait for the first logical save");
  assert.deepEqual(plain(translations.readSavedTranslationState()), { items: [], error: null });
  release.resolve();
  const [savedFirst, savedSecond] = await Promise.all([first, second]);
  assert.equal(savedFirst.length, 1);
  assert.deepEqual(plain(savedSecond.map(item => item.text)), ["Teşekkürler", "Merhaba"]);
  assert.equal(savedSecond[1].id, savedFirst[0].id);
  assert.deepEqual(JSON.parse(f.durable.get("translations")), plain(savedSecond));
  assert.equal(f.web.get(legacyKeys.translations), f.durable.get("translations"));
  assert.equal(f.writes.length, 2);
});

test("Save-reset-save ordering leaves only the post-reset translation", async () => {
  const f = fixture();
  await f.api.initializeAndroidDeviceStorage();
  const translations = f.load("savedTranslations");
  const savingOld = translations.saveTranslation(card("Eski", "Old"));
  const resetting = translations.resetSavedTranslations();
  const savingNew = translations.saveTranslation(card("Yeni", "New"));
  await Promise.all([savingOld, resetting, savingNew]);
  assert.deepEqual(f.writes.map(write => JSON.parse(write.value).length), [1, 0, 1]);
  assert.deepEqual(plain(translations.readSavedTranslations().map(item => item.text)), ["Yeni"]);
  assert.deepEqual(JSON.parse(f.durable.get("translations")).map(item => item.translation), ["New"]);
});

test("Reset persists native [] and stale WebView cards never return after restart", async () => {
  const f = fixture();
  await f.api.initializeAndroidDeviceStorage();
  const translations = f.load("savedTranslations");
  await translations.saveTranslation(card("Merhaba", "Hello"));
  const stale = f.web.get(legacyKeys.translations);
  await translations.resetSavedTranslations();
  assert.equal(f.durable.get("translations"), "[]");
  assert.equal(f.web.get(legacyKeys.translations), "[]");
  const restarted = fixture({ durable: f.durable, legacy: { [legacyKeys.translations]: stale } });
  await restarted.api.initializeAndroidDeviceStorage();
  assert.deepEqual(plain(restarted.load("savedTranslations").readSavedTranslationState()), { items: [], error: null });
  assert.equal(restarted.durable.get("translations"), "[]");
});

test("Deleting a translation keeps it visible until the durable deletion commits", async () => {
  const started = deferred(), release = deferred();
  const f = fixture({ beforeWrite: async (_, count) => { if (count === 2) { started.resolve(); await release.promise; } } });
  await f.api.initializeAndroidDeviceStorage();
  const translations = f.load("savedTranslations");
  const [saved] = await translations.saveTranslation(card("Merhaba", "Hello"));
  const deleting = translations.deleteSavedTranslation(saved.id);
  await started.promise;
  assert.equal(translations.readSavedTranslations()[0].id, saved.id);
  assert.equal(JSON.parse(f.durable.get("translations"))[0].id, saved.id);
  release.resolve();
  assert.deepEqual(plain(await deleting), []);
  assert.equal(f.durable.get("translations"), "[]");
  const restarted = fixture({ durable: f.durable });
  await restarted.api.initializeAndroidDeviceStorage();
  assert.deepEqual(plain(restarted.load("savedTranslations").readSavedTranslations()), []);
});

test("A failed translation commit does not report a saved card or block the next edit", async () => {
  const f = fixture({ beforeWrite: async (_, count) => { if (count === 1) throw new Error("native disk failure"); } });
  await f.api.initializeAndroidDeviceStorage();
  const translations = f.load("savedTranslations");
  const failed = translations.saveTranslation(card("Kaybolmamalı", "Must not falsely succeed"));
  const rejected = assert.rejects(failed, /native disk failure/);
  const next = translations.saveTranslation(card("Yeni", "New"));
  await rejected;
  const saved = await next;
  assert.deepEqual(plain(saved.map(item => item.text)), ["Yeni"]);
  assert.deepEqual(JSON.parse(f.durable.get("translations")), plain(saved));
  assert.equal(f.mirrors.length, 1, "failed card must never enter the mirror");
});

test("Web/iOS async translation mutations retain their local storage behavior without native calls", async () => {
  for (const options of [{ native: false, platform: "web" }, { native: true, platform: "ios" }]) {
    const f = fixture(options);
    const translations = f.load("savedTranslations");
    const [saved] = await translations.saveTranslation(card("Merhaba", "Hello"));
    assert.equal(JSON.parse(f.web.get(legacyKeys.translations))[0].id, saved.id);
    await translations.deleteSavedTranslation(saved.id);
    assert.deepEqual(plain(translations.readSavedTranslations()), []);
    await translations.resetSavedTranslations();
    assert.equal(f.web.has(legacyKeys.translations), false);
    assert.equal(f.pluginNames.length, 0);
    assert.equal(f.durable.size, 0);
  }
});

test("Legacy release acknowledgement suppresses only the same release after native migration and restart", async () => {
  const f = fixture({ legacy: { [legacyKeys.releaseSeen]: "1.4.2-27" } });
  await f.api.initializeAndroidDeviceStorage();
  const storage = f.load("storage");
  assert.equal(storage.hasSeenRelease("1.4.2-27"), true);
  assert.equal(storage.hasSeenRelease("1.4.2-28"), false);
  assert.equal(storage.hasSeenRelease("1.4.3-27"), false);
  const restarted = fixture({ durable: f.durable });
  await restarted.api.initializeAndroidDeviceStorage();
  const restartedStorage = restarted.load("storage");
  assert.equal(restartedStorage.hasSeenRelease("1.4.2-27"), true, "empty WebView storage must not replay acknowledged notes");
  assert.equal(restartedStorage.hasSeenRelease("1.4.2-28"), false, "a different native build is still a new release");
  assert.equal(restarted.web.size, 0);
});

test("Release acknowledgement waits for native commit before suppressing the new release", async () => {
  const started = deferred(), release = deferred();
  const f = fixture({ durable: new Map([["releaseSeen", "1.4.2-27"]]), beforeWrite: async () => { started.resolve(); await release.promise; } });
  await f.api.initializeAndroidDeviceStorage();
  const storage = f.load("storage");
  let completed = false;
  const marking = storage.markReleaseSeen("1.4.2-28").then(() => { completed = true; });
  await started.promise;
  assert.equal(completed, false);
  assert.equal(storage.hasSeenRelease("1.4.2-28"), false);
  assert.equal(f.api.readAndroidDeviceValue("releaseSeen"), "1.4.2-27");
  release.resolve();
  await marking;
  assert.equal(storage.hasSeenRelease("1.4.2-28"), true);
  assert.equal(storage.hasSeenRelease("1.4.2-27"), false);
  assert.deepEqual(f.writes, [{ key: "releaseSeen", value: "1.4.2-28" }]);
  assert.equal(f.web.get(legacyKeys.releaseSeen), "1.4.2-28");
});

test("Failed release acknowledgement retains the old marker and a later retry commits", async () => {
  const f = fixture({ durable: new Map([["releaseSeen", "1.4.2-27"]]), beforeWrite: async (_, count) => { if (count === 1) throw new Error("release commit failed"); } });
  await f.api.initializeAndroidDeviceStorage();
  const storage = f.load("storage");
  await assert.rejects(storage.markReleaseSeen("1.4.2-28"), /release commit failed/);
  assert.equal(storage.hasSeenRelease("1.4.2-27"), true);
  assert.equal(storage.hasSeenRelease("1.4.2-28"), false);
  assert.equal(f.durable.get("releaseSeen"), "1.4.2-27");
  assert.equal(f.mirrors.length, 0);
  await storage.markReleaseSeen("1.4.2-28");
  assert.equal(storage.hasSeenRelease("1.4.2-28"), true);
  assert.equal(f.durable.get("releaseSeen"), "1.4.2-28");
});

test("Web/iOS release acknowledgement still uses local storage without the Android bridge", async () => {
  for (const options of [{ native: false, platform: "web" }, { native: true, platform: "ios" }]) {
    const f = fixture(options);
    const storage = f.load("storage");
    assert.equal(storage.hasSeenRelease("1.4.2-27"), false);
    await storage.markReleaseSeen("1.4.2-27");
    assert.equal(storage.hasSeenRelease("1.4.2-27"), true);
    assert.equal(storage.hasSeenRelease("1.4.2-28"), false);
    assert.equal(f.web.get(legacyKeys.releaseSeen), "1.4.2-27");
    assert.equal(f.pluginNames.length, 0);
  }
});
