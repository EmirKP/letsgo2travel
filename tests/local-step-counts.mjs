import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync('mobile/src/lib/localStepCounts.ts', 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}
}).outputText;
function load(value) {
  const exports = {}, memory = { value, writes:0 };
  const localStorage = {
    getItem: () => memory.value,
    setItem(_, data) { memory.value=data; memory.writes++; },
    removeItem() { memory.value=null; },
  };
  vm.runInNewContext(code, {exports,window: {localStorage:value === 'blocked' ? undefined : localStorage}});
  return { ...exports, memory };
}

test('No opt-in, corrupted records and inaccessible storage do not activate counters', () => {
  for (const raw of [undefined,'blocked','bad','{}','{"enabled":"true","totals":{}}']) {
    const s = load(raw);
    s.countStep('practice',0,'next');
    assert.equal(s.readStepCounts(), null);
    assert.equal(s.memory.writes,0);
  }
});
test('Device totals are fixed to known steps and outcomes and disappear on opt-out', () => {
  const s=load();
  assert.equal(s.setStepCountsEnabled(true),true);
  s.countStep('practice',0,'next'); s.countStep('practice',0,'next');
  s.countStep('planner',1,'retry'); s.countStep('welcome',4,'back');
  const {value,writes}=s.memory;
  s.countStep('identity',0,'next'); s.countStep('__proto__',1,'retry');
  s.countStep('planner',0,'email'); s.countStep('planner',2.4,'back');
  s.countStep('planner',4,'next'); s.countStep('practice',-1,'next');
  assert.equal(s.memory.writes,writes);
  assert.deepEqual(Object.keys(JSON.parse(value)),['enabled','totals']);
  const restored=load(value).readStepCounts();
  assert.equal(restored.practice[0].next,2);
  assert.equal(restored.planner[1].retry,1);
  assert.equal(restored.welcome[4].back,1);
  assert.equal(s.setStepCountsEnabled(false),true);
  assert.equal(s.memory.value,null);
  s.countStep('planner',1,'retry'); assert.equal(s.memory.value,null);
});
test('Storage cleanup excludes untrusted extra fields and caps repeated counts', () => {
  const s=load('{"enabled":true,"totals":{"welcome":[{"next":999999,"retry":"invalid","secret":"secret"}],"extra":"extra"}}');
  s.countStep('welcome',0,'next');
  assert.doesNotMatch(s.memory.value,/secret|invalid|extra/);
  assert.equal(s.readStepCounts().welcome[0].next,999999);
  assert.equal(s.readStepCounts().welcome[0].retry,0);
});
