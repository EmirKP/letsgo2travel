import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true, moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const { beforeDay, suggestedTasks, travelIntent, prepCalendar, exportPrepCalendar } = require('../mobile/src/lib/travelPrep.ts');

test('Passport list tolerates malformed advisory batches even when React defers updates', async () => {
  const {outputText} = ts.transpileModule(readFileSync('mobile/src/lib/countryIntelligence.ts','utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const valid = {code:'FR',level:'regional'};
  for (const reply of [[], null, {data:null}, {data:[null,{...valid,reports:[null]},valid]}]) {
    const hooks = {}, updates = [];
    new Function('exports','require',outputText)(hooks, id => id === 'react' ? {
      useState:initial=>[initial,value=>updates.push(value)],
      useEffect:callback=>callback(),
    } : { requestJson:async()=>reply });
    hooks.useAdvisories(['FR']);
    await new Promise(resolve=>setImmediate(resolve));
    const state = updates.reduce((previous,update)=>typeof update==='function'?update(previous):update, null);
    assert.deepEqual(state.rows,Array.isArray(reply?.data)?[valid]:[]);
  }
});

test('Visa suggestions are bounded by user-selected travel and actual calendar dates', () => {
  assert.equal(beforeDay('2028-03-01',1),'2028-02-29');
  assert.equal(beforeDay('2027-03-01',1),'2027-02-28');
  assert.equal(beforeDay('2027-02-29',1),'');
  assert.equal(beforeDay('2027-03-01',-2),'');
  assert.deepEqual(suggestedTasks('2027-01-01','2027-01-02'),[]);
  assert.deepEqual(suggestedTasks('','2027-01-02'),[]);
  const short=suggestedTasks('2027-03-31','2027-03-28');
  assert.deepEqual(short.map(x=>x.date),['2027-03-28','2027-03-30','2027-03-31']);
  const long=suggestedTasks('2027-01-20','2026-12-01');
  assert.deepEqual(long.map(x=>x.date),['2026-12-21','2027-01-06','2027-01-17']);
});

test('Calendar shares only localized dated tasks and reminder instructions, including across year changes', () => {
  const tasks=[...suggestedTasks('2027-01-20','2026-12-01'),
    {kind:'renew',date:'2026-12-15',passport:'private-document',name:'Person',location:'Paris',expiry:'2027-03-15'}];
  const now=new Date('2026-12-01T13:26:01.234Z');
  for (const language of ['tr','en','sq','ro']) {
    const ics=prepCalendar(tasks,language,now);
    assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
    assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
    assert.equal(ics.match(/BEGIN:VEVENT/g).length,4);
    assert.equal(ics.match(/BEGIN:VALARM/g).length,4);
    assert.equal(ics.match(/END:VALARM/g).length,4);
    assert.equal(ics.match(/CLASS:PRIVATE/g).length,4);
    assert.equal(ics.match(/DTSTAMP:20261201T132601Z/g).length,4);
    assert.equal(ics.match(/TRIGGER:PT9H/g).length,4);
    assert.equal(new Set(ics.match(/^UID:[^\r]+/gm)).size,4);
    assert.ok(ics.includes('DTSTART;VALUE=DATE:20261215'));
    assert.ok(ics.includes('DTSTART;VALUE=DATE:20270117'));
    assert.ok(ics.split('\r\n').every(row=>Buffer.byteLength(row)<=75));
    assert.doesNotMatch(ics,/private-document|Person|Paris|20270315|2027-03-15|:\/\//);
  }
  assert.throws(()=>prepCalendar([],'tr'));
  assert.throws(()=>prepCalendar([tasks[0],tasks[0]],'tr'));
  assert.throws(()=>prepCalendar([{kind:'renew',date:'2026-12-01\r\nURL:x'}],'en'));
  assert.throws(()=>prepCalendar([{kind:'notify',date:'2026-12-01'}],'sq'));
});

test('An appointment moves preparation only, without disclosing its date to the calendar', () => {
  const tasks=suggestedTasks('2027-06-30','2027-04-01','2027-05-12');
  assert.deepEqual(tasks.map(x=>x.date),['2027-04-12','2027-04-28','2027-06-27']);
  assert.doesNotMatch(prepCalendar(tasks,'en'),/20270512/);
  for (const invalid of ['2027-07-01','2027-03-31','2027-04-31']) assert.deepEqual(suggestedTasks('2027-06-30','2027-04-01',invalid),[]);
});

test('Optional accommodation, funding and return details replace only supplied facts in all languages',()=>{
  for(const language of ['tr','en','sq','ro']){
    const text=travelIntent('Paris','Museum visit','2027-03-01','2027-03-04',language,{stay:'Test hotel',funding:'Personal savings',returnPlan:'Train home'});
    assert.match(text,/Test hotel[\s\S]+Personal savings[\s\S]+Train home/);
    assert.equal(text.match(/\[/g).length,1);
    const partial=travelIntent('Paris','Museum visit','2027-03-01','2027-03-04',language,{stay:'Test hotel',funding:'    '});
    assert.equal(partial.match(/\[/g).length,3);
  }
});

test('Editable letter uses only explicitly entered travel data with placeholders for facts not supplied', () => {
  for (const language of ['tr','en','sq','ro']) {
    const text=travelIntent('Paris','Museum visit','2027-03-01','2027-03-04',language);
    assert.match(text,/Paris/);
    assert.match(text,/Museum visit/);
    assert.equal(text.match(/2027/g).length,2);
    assert.equal(text.match(/\[/g).length,4);
    assert.equal(travelIntent('Paris','','2027-03-01','2027-03-04',language),'');
    assert.equal(travelIntent('Paris','Museum visit','2027-03-06','2027-03-04',language),'');
  }
});

test('Native bridge accepts a task-only private calendar, handles cancellation and missing support honestly', async()=>{
  const win=globalThis.window;
  const events=[];
  const tasks=[{kind:'renew',date:'2027-03-01'}];
  try {
    globalThis.window={Capacitor:{isNativePlatform:()=>true,Plugins:{JourneyMovie:{shareCalendar:async x=>{
      events.push(x);return {completed:false};
    }}}}};
    assert.equal(await exportPrepCalendar(tasks,'en'),false);
    assert.deepEqual(Object.keys(events[0]),['calendar']);
    assert.match(events[0].calendar,/SUMMARY:Plan passport renewal/);
    globalThis.window.Capacitor.Plugins={};
    await assert.rejects(exportPrepCalendar(tasks,'en'),/unavailable/);
    for (const file of ['ios/App/App/MainViewController.swift','android/app/src/main/java/tr/com/letsgo2travel/app/JourneyMoviePlugin.java']) {
      const source=readFileSync(file,'utf8');
      assert.match(source,/shareCalendar/);
      assert.match(source,/BEGIN:VCALENDAR/);
      assert.match(source,/\.?ics"/);
      assert.match(source,/8192/);
    }
  } finally {globalThis.window=win;}
});
