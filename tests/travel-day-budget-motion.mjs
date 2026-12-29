import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});

const compile = path => ts.transpileModule(readFileSync(path, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const code = compile('mobile/src/components/TravelDayBudget.tsx');
const travelDay = {};
vm.runInNewContext(compile('mobile/src/lib/travelDay.ts'), { exports: travelDay, require: () => ({}) });

function mount({ saved, preview, budget, city, trip } = {}) {
  const props = { view: { local: { date: '2027-03-02' }, budget, city, trip }, preview, owner: 'test-owner', scope: 'trip:demo' };
  const slots = [], effects = [], writes = [], exports = {}, document = {};
  const i18n = { copy: (_tr, en) => en, locale: 'en', dateLocale: 'en-US' };
  const calls = { formats: 0, blocked: false, reads: 0, active: 0, focus: [] };
  const body = { scrollTop: 0, getBoundingClientRect: () => ({ top: 20, bottom: 200, height: 180 }) };
  let cursor, tree, resize;
  function memo(fn, deps) {
    const i = cursor++;
    if (!slots[i] || deps.some((x,j) => !Object.is(x, slots[i].deps[j]))) slots[i] = { value: fn(), deps };
    return slots[i].value;
  }
  const react = {
    useId: () => 'amount-error', useMemo: memo,
    useRef: current => slots[cursor++] ??= { current },
    useLayoutEffect(fn, deps) {
      const i = cursor, prev = slots[i];
      memo(() => effects.push(() => { prev?.cleanup?.(); slots[i].cleanup = fn(); }), deps);
    },
    useState(initial) {
      const slot = slots[cursor++] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
  };
  const pocket = {
    ...require('../mobile/src/lib/dayPocket.ts'),
    dayPocket() { calls.reads++; return saved; },
    saveDayPocket(owner, scope, day, next, expected) {
      if (expected && !pocket.samePocket(expected.previous, saved)) return false;
      writes.push([owner, scope, day, next && { ...next }]);
      if (calls.blocked) return false;
      saved = next;
      return true;
    },
  };
  const jsx = (type, props) => ({ type, props });
  const all = x => Array.isArray(x) ? x.flatMap(all) : x?.props ? [x, ...all(x.props.children)] : [];
  const modules = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    './Sheet': { Sheet: 'Sheet' }, './Icon': { Icon: 'Icon' },
    '../lib/dayPocket': pocket, '../lib/i18n': { useI18n: () => i18n }, '../lib/travelDay': travelDay,
    '../../../lib/travel-assistant/money': require('../lib/travel-assistant/money.ts'),
    '../data/dayCurrencies': require('../mobile/src/data/dayCurrencies.ts'),
    '../data/countryIso': require('../mobile/src/data/countryIso.ts'),
  };
  class ResizeObserver {
    constructor(fn) { resize = fn; }
    observe(target) { assert.equal(target, body); calls.active++; }
    disconnect() { calls.active--; }
  }
  class HTMLElement {
    constructor(name, y, height) { Object.assign(this, { name, y, height }); }
    closest(selector) { return selector === '.sheet-body' ? body : null; }
    getBoundingClientRect() { const top = this.y - body.scrollTop; return { top, bottom: top + this.height }; }
    focus() { calls.focus.push(this.name); document.activeElement = this; }
    matches() { return this.name !== 'alert'; }
    hasAttribute(attr) { return !!find('input', p => p[attr]) && this === invalid(); }
  }
  class NumberFormat extends Intl.NumberFormat {
    constructor(...args) { super(...args); calls.formats++; }
  }
  vm.runInNewContext(code, { exports, require: name => modules[name] || {}, document, HTMLElement, ResizeObserver, Intl: { NumberFormat } });
  const find = (type, test = () => true) => tree.find(n => n.type === type && test(n.props))?.props;
  const input = i => tree.filter(n => n.type === 'input')[i]?.props;
  const alert = () => find('p', p => p.role === 'alert');
  const fields = [new HTMLElement('limit', 230, 44), new HTMLElement('spent', 320, 44)];
  const invalid = () => fields.find((_, i) => input(i)?.['aria-invalid']);
  function render() {
    cursor = 0;
    tree = all(exports.TravelDayBudget(props));
    const form = find('form');
    if (form?.ref) form.ref.current = { closest: () => body, contains: node => fields.includes(node), querySelector: invalid };
    if (alert()?.ref) alert().ref.current = new HTMLElement('alert', (invalid()?.y ?? 400) + 48, 36);
    effects.splice(0).forEach(fn => fn());
  }
  render();
  return { calls, writes, body, find, input, alert, i18n, render, fields,
    elsewhere(next) { saved = next; },
    overwrite() { find('button', p => p.className === 'td-reset').onClick(); render(); },
    useLatest() { find('button', p => p.className?.includes('td-use-latest')).onClick(); render(); },
    resize: () => resize?.(),
    open() { find('button', p => p['aria-haspopup'] === 'dialog').onClick(); render(); },
    reset() { find('button', p => p.className === 'td-reset').onClick(); render(); },
    change(i, value) { input(i).onChange({ target: { value } }); render(); },
    save() { find('form').onSubmit({ preventDefault() {} }); render(); },
  };
}

test('Personal day budgets offer the destination currency even without a live exchange rate',()=>{
  for(const [countryCode,expected] of [['MD','MDL'],['IN','INR'],['CN','CNY'],['ID','IDR'],['NO','NOK'],['CH','CHF'],['GB','GBP'],['MX','MXN'],['VN','VND'],['MA','MAD']]){
    const h=mount({city:{countryCode}});
    h.open();
    assert.equal(h.find('select').value,expected);
    assert.ok(h.find('option',option=>option.children===expected));
    h.change(0,'123,40');h.save();
    assert.equal(h.writes.at(-1)[3].currency,expected);
  }
  const byTrip=mount({trip:{destinationCode:'MDA'}});
  byTrip.open();assert.equal(byTrip.find('select').value,'MDL');
  const multiple=mount({city:{countryCode:'PA'}});
  multiple.open();
  assert.equal(multiple.find('select').value,'PAB');
  assert.ok(multiple.find('option',item=>item.children==='USD'));
  const saved={currency:'USD',limit:12300,spent:250};
  for(const args of [{saved},{budget:{...saved,kind:'estimate'}}]){
    const f=mount({city:{countryCode:'MD'},...args});
    f.open();assert.equal(f.find('select').value,'USD');
  }
});

test('A changed personal budget needs a fresh decision even if a second edit arrives during confirmation',()=>{
  const saved={currency:'EUR',limit:12800,spent:1567};
  const f=mount({saved});
  f.open();f.change(1,'89,43');
  f.elsewhere({...saved,spent:2350});
  f.save();
  assert.equal(f.calls.focus.at(-1),'alert');
  assert.equal(f.input(1).value,'89,43');
  assert.equal(f.find('button',p=>p.type==='submit'),undefined);
  f.save();
  assert.equal(f.writes.length,0);
  f.elsewhere({...saved,spent:5299});
  f.overwrite();
  assert.equal(f.writes.length,0);
  assert.equal(f.input(1).value,'89,43');
  f.overwrite();
  assert.deepEqual(f.writes,[['test-owner','trip:demo','2027-03-02',{...saved,spent:8943}]]);
  f.open();
  f.elsewhere({...saved,currency:'RON'});
  f.reset();
  assert.equal(f.writes.length,1);
  f.useLatest();
  assert.equal(f.find('select').value,'RON');
  assert.equal(f.input(1).value,'15.67');
  f.elsewhere(undefined);
  f.save();
  assert.match(f.alert().children,/reset in another/);
  f.useLatest();
  assert.equal(f.input(0).value,'');
  assert.equal(f.find('button',p=>p.className==='td-reset'),undefined);
  assert.equal(f.writes.length,1);
});

test('The keyboard and repeat validation reveal the field and associated message only inside the budget sheet', () => {
  const f = mount();
  f.open();
  f.fields[1].focus();
  f.resize();
  assert.ok(f.fields[1].getBoundingClientRect().bottom <= 200);
  f.change(0, '150,75'); f.change(1, 'x');
  for (let i = 0; i < 2; i++) {
    f.body.scrollTop = 0;
    f.save();
    assert.equal(f.calls.focus.at(-1), 'spent');
    assert.equal(f.input(1)['aria-invalid'], true);
    assert.equal(f.input(1)['aria-describedby'], f.alert().id);
    assert.ok(f.alert().ref.current.getBoundingClientRect().bottom <= 200);
  }
  assert.equal(f.writes.length, 0);
  f.change(1, '20,40');
  assert.equal(f.alert(), undefined);
  for (const value of ['0', '', '3.456']) {
    f.change(0, value); f.save();
    assert.equal(f.calls.focus.at(-1), 'limit');
    assert.equal(f.input(0)['aria-invalid'], true);
    assert.equal(f.input(1)['aria-invalid'], undefined);
  }
  assert.equal(f.writes.length, 0);
  f.change(0, '150,75'); f.save();
  assert.deepEqual(f.writes, [['test-owner', 'trip:demo', '2027-03-02', { currency: 'EUR', limit: 15075, spent: 2040 }]]);
  assert.equal(f.calls.active, 0);
});

test('Failed writes leave the draft intact and focus a storage error. Only success triggers balance feedback', () => {
  const f = mount({ saved: { currency: 'TRY', limit: 1700, spent: 700 } });
  f.open(); f.change(1, '22.22'); f.calls.blocked = true; f.save();
  assert.equal(f.input(1).value, '22.22');
  assert.match(f.alert().children, /storage/);
  assert.equal(f.calls.focus.at(-1), 'alert');
  assert.equal(f.find('strong')['data-updated'], undefined);
  f.calls.blocked = false; f.save();
  assert.equal(f.find('strong')['data-updated'], true);
  assert.equal(f.find('strong').className, 'td-over');
  f.open(); f.change(0, 'x'); f.reset();
  assert.equal(f.writes.at(-1)[3], undefined);
  assert.equal(f.find('strong').children, 'Set budget');
  assert.equal(f.calls.active, 0);
});

test('Draft typing avoids repeated currency formatting. Locale changes refresh labels and rehearsals stay local', () => {
  const f = mount({ preview: { currency: 'USD', limit: 1300, spent: 700 },
    budget: { kind: 'group', currency: 'EUR', limit: 4500, spent: 1110 } });
  f.open();
  const before = f.calls.formats;
  let value = '';
  for (const ch of '999999999,99') f.change(1, value += ch);
  assert.equal(f.calls.formats, before);
  assert.equal(f.find('strong').children, '$6');
  f.i18n.dateLocale = 'ro-RO'; f.i18n.locale = 'ro'; f.render();
  assert.ok(f.calls.formats > before);
  assert.equal(f.find('Sheet').title, 'Buget zilnic');
  f.save();
  assert.equal(f.find('strong').className, 'td-over');
  f.open(); f.reset();
  assert.equal(f.find('progress').value, 1110);
  assert.equal(f.calls.reads + f.writes.length, 0);
});

test('Day pocket warns at 80 percent without early rounding or false alarms for estimates',()=>{
  for (const [spent, expected] of [[7999,undefined],[8000,'80% spent'],[9999,'99% spent'],[10000,'Limit reached'],[10001,undefined]]) {
    const h=mount({saved:{currency:'TRY',limit:10000,spent}});
    assert.equal(h.find('small',p=>p.className==='td-budget-near')?.children,expected);
    assert.equal(h.writes.length,0);
  }
  const h=mount({budget:{kind:'estimate',currency:'EUR',limit:10000,spent:9000}});
  assert.ok(!h.find('small',p=>p.className==='td-budget-near'));
});
