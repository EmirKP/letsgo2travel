import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://calendar.invalid/';
const { outputFiles } = await build({
  bundle:true, write:false, jsx:'automatic', outdir:'out',
  define:{__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
  stdin:{resolveDir:resolve('mobile'), loader:'tsx', contents:`
    import {createRoot} from 'react-dom/client';
    import {I18nProvider} from './src/lib/i18n';
    import TravelPrep from './src/components/TravelPrep';
    const trip = {owner:'fixture-owner',trip:'fixture-trip',title:'Private destination'};
    window.calls = [];
    window.Capacitor = {
      getPlatform:()=>'ios',isNativePlatform:()=>true,Plugins:{
        JourneyMovie:{shareCalendar:async ({calendar})=>{window.ics=calendar; return {completed:true}}},
        PrepCalendar:{
          choose:async()=>({calendars:[{title:'Local',id:'home'}]}),
          task:async request=>{
            window.calls.push(request);
            if (window.hold) await new Promise(resolve=>{window.release=()=>{window.hold=false; resolve()};});
            const {action,date,expected} = request;
            if (action==='read' && window.missing) return {unavailable:true};
            if (action==='create') window.alarm=false;
            if (action==='restore') { window.missing=false; window.day=date; }
            if (action==='restore'||action==='alarm') window.alarm=true;
            if (action==='move'||action==='remove') {
              if (expected!==window.day) throw Error('calendar_changed');
              if (action==='remove') return {removed:true};
            }
            if (action==='create'||action==='move') window.day=date;
            return {date:window.day,item:'fixture-event',alarm:window.alarm};
          }
        }
      }
    };
    createRoot(document.getElementById('root')).render(
      <I18nProvider><TravelPrep trip={trip} travelDate="2031-11-17"/></I18nProvider>);
  `},
});

for (const [engine, timezoneId] of [['webkit','Pacific/Kiritimati'],['chromium','America/Los_Angeles']]) {
  test(engine+' · '+timezoneId+' · a late calendar reply preserves newer edits', async t=>{
    const browser = await engines[engine].launch();
    t.after(()=>browser.close());
    const page = await browser.newPage({locale:'en', timezoneId, serviceWorkers:'block',
      viewport:{width:375,height:812}, reducedMotion:'reduce',colorScheme:engine==='webkit'?'light':'dark'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.clock.setFixedTime(new Date('2031-01-10T12:00:00Z'));
    await page.route('**/*',route=>route.request().url()===origin
      ? route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id=root></div>'})
      : route.abort());
    await page.goto(origin);
    await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
    await page.locator('.tp-group summary').first().click();
    await page.locator('.tp-group summary').last().click();
    const panel = page.locator('.tp-sync');
    const tap = name=>panel.getByRole('button',{name}).click();
    const input = page.locator('.tp-group input[type=date]').first();
    await tap('Check calendars');
    await panel.locator('select').selectOption('home');
    await tap('Add · Check entry rules');
    await panel.getByText('Up to date').waitFor();
    await input.fill('2031-03-08');
    await page.evaluate(()=>window.day='2031-03-10');
    await tap('Check calendars');
    await panel.getByText('Both changed. Choose a date.').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.calls.map(x=>x.action)),['create','read']);

    async function editDuringReply(choice,newDay) {
      await page.evaluate(()=>{window.hold=true; window.release=null;});
      await tap(choice);
      await page.waitForFunction(()=>!!window.release);
      await input.fill(newDay);
      await page.evaluate(()=>window.release());
      await panel.getByText('Working…').waitFor({state:'detached'});
      assert.equal(await input.inputValue(),newDay,choice+' should preserve the newer draft');
      assert.equal(await page.locator('time[datetime="'+newDay+'"]').count(),1);
    }
    await editDuringReply('Use Calendar date','2031-03-09');
    await panel.getByText('LetsGo2Travel · 9 Mar 2031').waitFor();
    await panel.getByText('Local · 10 Mar 2031').waitFor();
    await page.getByRole('button',{name:'Export calendar'}).click();
    const file = await page.evaluate(()=>window.ics);
    assert.match(file,/DTSTART;VALUE=DATE:20310309\r\n/);
    assert.doesNotMatch(file,/fixture-|Private destination|20310310/);
    await editDuringReply('Use app date','2031-03-11');
    assert.equal(await page.evaluate(()=>window.day),'2031-03-09');
    await tap('Use app date');
    await panel.getByText('Up to date').waitFor();
    assert.equal(await page.evaluate(()=>window.day),'2031-03-11');
    await tap('Remove from both');
    await tap('Cancel');
    assert.equal(await page.evaluate(()=>window.calls.some(x=>x.action==='remove')),false);
    await tap('Remove from both');
    await input.fill('2031-03-13');
    assert.equal(await panel.getByRole('button',{name:'Delete both'}).count(),0,
      'A confirmation for the old date cannot be used after editing it');
    await input.fill('2031-03-11');
    assert.equal(await panel.getByRole('button',{name:'Delete both'}).count(),0);
    await tap('Remove from both');
    await page.locator('.tp-group summary').last().click();
    await page.locator('.tp-group summary').last().click();
    assert.equal(await panel.getByRole('button',{name:'Delete both'}).count(),0,
      'Reopening the calendar panel should not retain a pending delete');
    await tap('Remove from both');
    await editDuringReply('Delete both','2031-03-12');
    assert.equal(await panel.locator('li').count(),0);
    const calls = await page.evaluate(()=>window.calls);
    assert.deepEqual(calls.map(x=>x.action),['create','read','read','move','move','remove']);
    assert.equal(new Set(calls.map(x=>x.key)).size,1);
    assert.doesNotMatch(JSON.stringify(calls),/fixture-owner|fixture-trip|Private destination/);
    await tap('Add · Check entry rules');
    await tap('Add 09:00 alert');
    await panel.getByText('Calendar alert set').waitFor();
    await page.evaluate(()=>window.missing=true);
    await tap('Check calendars');
    await panel.getByText(/Event missing/).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.at(-1).action),'read');
    await tap('Check again and add if missing');
    await panel.getByText('Calendar alert set').waitFor();
    const repair=await page.evaluate(()=>window.calls.slice(-4));
    assert.deepEqual(repair.map(x=>x.action),['create','alarm','read','restore']);
    assert.equal(new Set(repair.map(x=>x.key)).size,1);
    assert.equal(repair[0].date,repair[3].date);
    assert.deepEqual(errors,[]);
  });
}
