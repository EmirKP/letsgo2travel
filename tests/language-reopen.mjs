import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync('mobile/src/components/LanguagePicker.tsx', 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

// Keep the real dialog event handlers. Hold the language provider's reply until
// after the user dismisses the picker or chooses again.
function picker() {
  const requests = [];
  const i18n = {
    locale: 'tr',
    copy: (tr, en) => i18n.locale === 'tr' ? tr : en,
    setLocale(lang) { return new Promise(resolve => requests.push({ lang, resolve })); },
  };
  const jsx = (type, props) => ({ type, props });
  const exports = {}, refs = [];
  let open = false, cursor = 0;
  const imports = {
    react: {
      useState: () => [open, value => { open = value; }],
      useRef: value => refs[cursor++] ??= { current: value },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '../lib/i18n': { useI18n: () => i18n },
    './Sheet': { Sheet: 'Sheet' },
    './Icon': { Icon: 'Icon' },
    '../data/flagAssets': {},
    './language-picker.css': {},
  };
  vm.runInNewContext(code, { exports, require: id => imports[id] });
  const render = () => { cursor = 0; return exports.LanguagePicker().props.children; };
  const sheet = () => render().find(node => node.type === 'Sheet').props;
  const choose = lang => {
    const options = [sheet().children].flat().find(node => node?.props.role === 'group');
    return options.props.children.find(node => node.props.lang === lang).props.onClick();
  };
  return { i18n, requests, choose, sheet, show: () => render()[0].props.onClick() };
}

test('a completed language choice does not dismiss a new picker opened while waiting', async () => {
  const p = picker();
  p.show();
  const first = p.choose('ro');
  p.sheet().onClose();
  assert.equal(p.sheet().open, false);
  p.show();
  p.i18n.locale = 'ro';
  p.requests[0].resolve(true);
  await first;
  assert.equal(p.sheet().open, true);
  const second = p.choose('en');
  p.requests[1].resolve(true);
  await second;
  assert.equal(p.sheet().open, false);
});

test('loading and failure remain in the non-scrolling header with an accessible close button', async () => {
  const p = picker();
  p.show();
  const first = p.choose('sq');
  p.i18n.pendingLocale = 'sq';
  const header = () => p.sheet().renderHeader(p.sheet().onClose).props.children;
  assert.equal(header()[0].props.role, 'status');
  p.requests[0].resolve(false);
  await first;
  p.i18n.pendingLocale = null;
  p.i18n.failedLocale = 'sq';
  assert.equal(p.sheet().open, true);
  const [error, close] = header();
  assert.equal(error.props.role, 'alert');
  assert.ok(error.props.children.includes('Dil yüklenemedi'));
  assert.equal(close.props['aria-label'], 'Kapat');
  close.props.onClick();
  assert.equal(p.sheet().open, false);
});
