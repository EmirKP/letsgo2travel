import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(
  readFileSync(new URL('../mobile/src/components/ReleaseNotesSheet.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } },
).outputText;

const jsx = (type, props) => ({ type, props });
const nodes = value => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
const text = value => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');

function render(locale, rehearsal = false) {
  const exports = {};
  let preview = false, dismissed = 0;
  const imports = {
    react: {
      useId: () => 'release-title',
      useState: () => [preview, value => { preview = value; }],
      lazy: () => 'Trial',
      Suspense: 'Suspense',
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '../lib/i18n': { useI18n: () => ({ locale, copy: (tr, en, sq) => ({ tr, en, sq })[locale] }) },
    '../lib/config': { config: { appVersion: '1.0.0', buildNumber: '9' } },
    './release-notes.css': {},
    './Sheet': { Sheet: 'Sheet' },
    './Icon': { Icon: 'Icon' },
  };
  vm.runInNewContext(source, { exports, require: id => imports[id], __TRIP_REHEARSAL__: rehearsal });
  return {
    tree: () => exports.ReleaseNotesSheet({ open: true, onClose: () => dismissed++ }),
    dismissed: () => dismissed,
  };
}

test('All release notes form a named keyboard reading area separate from the acknowledgement', () => {
  for (const [locale, label] of Object.entries({ tr: 'Yenilikleri gördüm', en: 'Got it', ro: 'Am înțeles', sq: 'E kuptova' })) {
    const view = render(locale);
    const sheet = view.tree();
    assert.equal(sheet.type, 'Sheet');
    const region = nodes(sheet).find(n => n.type === 'section' && n.props.tabIndex === 0);
    assert.ok(region, locale);
    const heading = nodes(region).find(n => n.type === 'h3');
    assert.ok(heading.props.id);
    assert.equal(region.props['aria-labelledby'], heading.props.id);
    const updates = nodes(region).filter(n => n.props.role === 'listitem');
    assert.equal(updates.length, 3);
    assert.ok(updates.every(item => text(item).trim().length > 50));
    const buttons = nodes(sheet).filter(n => n.type === 'button');
    assert.equal(buttons.length, 1, 'normal releases never load the rehearsal');
    assert.equal(text(buttons[0]).trim(), label);
    assert.ok(!nodes(region).includes(buttons[0]), 'scrolling the notes must not carry the action off screen');
    assert.equal(buttons[0].props.onClick, sheet.props.onClose);
    buttons[0].props.onClick();
    assert.equal(view.dismissed(), 1);
  }
});

test('Closing a rehearsal returns to the notes without acknowledging the release', () => {
  const view = render('en', true);
  nodes(view.tree()).find(n => n.props['aria-haspopup'] === 'dialog').props.onClick();
  nodes(view.tree()).find(n => n.type === 'Trial').props.onClose();
  assert.ok(!nodes(view.tree()).some(n => n.type === 'Trial'));
  assert.equal(view.dismissed(), 0);
  view.tree().props.onClose();
  assert.equal(view.dismissed(), 1);
});
