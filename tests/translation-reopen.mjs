import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const languages = [['tr', 'Türkçe'], ['en', 'English']];
const card = { source: 'tr', target: 'en', text: 'Otobüs nereden kalkıyor?', translation: 'Where does the bus leave from?' };
const compile = file => new vm.Script('(function(require, exports) {' + ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText + '\n})');
const library = compile('mobile/src/lib/savedTranslations.ts');
const screen = compile('mobile/src/components/TravelTranslation.tsx');

function fixture() {
  const gates = [];
  let device = null;
  const storage = {};
  const imports = {
    './offlineTranslation': { TRANSLATION_LANGUAGES: languages },
    './androidDeviceStorage': {
      usesAndroidDeviceStorage: () => true,
      readAndroidDeviceValue: () => device,
      writeAndroidDeviceValue: async (key, value) => {
        assert.equal(key, 'translations');
        await new Promise((resolve, reject) => gates.push({ resolve, reject }));
        device = value;
      },
    },
  };
  library.runInNewContext({ Blob, crypto: { randomUUID } })(name => imports[name], storage);
  return {
    storage,
    async release(fail = false) {
      await new Promise(setImmediate);
      const gate = gates.shift();
      assert.ok(gate, 'an Android write should be waiting for confirmation');
      if (fail) gate.reject(new Error('unavailable'));
      else gate.resolve();
      await new Promise(setImmediate);
    },
  };
}

// Render the real tool around a delayed native write. Only the saved list
// should change, with no new write, editor reset or old success notice.
function openTool(storage) {
  const slots = [];
  let index = 0, closed = false, lateUpdates = 0;
  const react = {
    useState(initial) {
      const i = index++;
      slots[i] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slots[i].value, next => {
        if (closed) lateUpdates++;
        slots[i].value = typeof next === 'function' ? next(slots[i].value) : next;
      }];
    },
    useRef: current => slots[index++] ??= { current },
    useEffect(run, deps) {
      const i = index++, prev = slots[i];
      if (!prev || deps.some((value, n) => value !== prev.deps[n])) {
        prev?.cleanup?.();
        slots[i] = { deps, cleanup: run() };
      }
    },
  };
  const jsx = (type, props) => ({ type, props });
  const imports = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '../lib/i18n': { useI18n: () => ({ locale: 'tr', copy: tr => tr }) },
    '../lib/savedTranslations': storage,
    '../lib/offlineTranslation': { TRANSLATION_LANGUAGES: languages, translationLanguageOptions: () => languages },
    '../lib/capacitor': { isIOSNative: () => false },
  };
  const api = {};
  screen.runInNewContext({})(name => imports[name] ?? {}, api);
  function nodes(node) {
    return node?.props ? [node, ...[node.props.children].flat(Infinity).flatMap(nodes)] : [];
  }
  function render() {
    index = 0;
    const view = nodes(api.TravelTranslation({ onPhrases() {} }));
    return {
      count: view.filter(el => el.type === 'article').length,
      editor: view.find(el => el.type?.name === 'TranslationEditor').props,
      notice: view.find(el => el.props.className === 'ta-translation-notice'),
    };
  }
  render();
  return { render, close() { closed = true; slots.forEach(slot => slot.cleanup?.()); }, lateUpdates: () => lateUpdates };
}

test('Reopening during a save or delete reconciles only committed cards and preserves a fresh draft', async () => {
  const { storage, release } = fixture();
  const saving = storage.saveTranslation(card);
  const left = openTool(storage);
  left.close();
  const reopened = openTool(storage);
  assert.equal(reopened.render().count, 0);
  reopened.render().editor.onTextChange('Başka bir soru');
  await release();
  const [saved] = await saving;
  assert.equal(left.lateUpdates(), 0);
  assert.equal(reopened.render().count, 1);
  assert.equal(reopened.render().editor.text, 'Başka bir soru');
  assert.equal(reopened.render().notice, undefined);
  reopened.close();
  const deleting = storage.deleteSavedTranslation(saved.id);
  const next = openTool(storage);
  assert.equal(next.render().count, 1);
  await release();
  await deleting;
  assert.equal(next.render().count, 0);
  assert.equal(storage.pendingTranslationChanges(), null);
  next.close();
});

test('A failed write cannot hide a later pending write or produce a false success on reopen', async () => {
  const { storage, release } = fixture();
  const first = assert.rejects(storage.saveTranslation(card), /unavailable/);
  const second = storage.saveTranslation({ ...card, text: 'Durak nerede?', translation: 'Where is the stop?' });
  const pending = storage.pendingTranslationChanges();
  const reopened = openTool(storage);
  await release(true);
  await first;
  assert.equal(storage.pendingTranslationChanges(), pending);
  assert.equal(reopened.render().count, 0);
  await release();
  await second;
  assert.equal(await pending, undefined);
  assert.equal(reopened.render().count, 1);
  assert.equal(reopened.render().notice, undefined);
  assert.equal(storage.readSavedTranslations()[0].text, 'Durak nerede?');
  reopened.close();
});
