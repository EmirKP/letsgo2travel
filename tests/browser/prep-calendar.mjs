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
    import './src/index.css';
    import './src/dark-theme.css';
    import TravelPrep from './src/components/TravelPrep';
    const trip = {owner:'fixture-owner',trip:'fixture-trip',title:'Private destination'};
    window.calls = [];
    window.Capacitor = {
      getPlatform:()=>'ios',isNativePlatform:()=>true,Plugins:{
        JourneyMovie:{shareCalendar:async ({calendar})=>{window.ics=calendar; return {completed:true}}},
        PrepCalendar:{
          choose:async()=>{
            if (window.denied) throw Error('calendar_denied');
            return {calendars:[{title:window.untitled?'':'Local',id:'home'}]};
          },
          task:async request=>{
            window.calls.push(request);
            if (window.hold) await new Promise(resolve=>{window.release=()=>{window.hold=false; resolve()};});
            const {action,date,expected} = request;
            if (action==='read' && window.missing) return {unavailable:true};
            if (action==='create' && window.interrupted) throw Error('reply-lost');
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
    const root = createRoot(document.getElementById('root'));
    window.showOwner = owner=>root.render(
      <I18nProvider><TravelPrep key={JSON.stringify([owner,trip.trip])} trip={{...trip,owner}} travelDate="2031-11-17"/></I18nProvider>);
    window.showOwner(trip.owner);
  `},
});

for (const [engine, timezoneId] of [['webkit','Pacific/Kiritimati'],['chromium','America/Los_Angeles']]) {
  async function setup(t) {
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
    await page.evaluate(()=>document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
    await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
    await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
    await page.locator('.tp-group summary').first().click();
    await page.locator('.tp-group summary').last().click();
    const panel = page.locator('.tp-sync');
    const tap = name=>panel.getByRole('button',{name}).click();
    const input = page.locator('.tp-group input[type=date]').first();
    return {page,panel,tap,input,errors};
  }

  test(engine+' · '+timezoneId+' · a late calendar reply preserves newer edits', async t=>{
    const {page,panel,tap,input,errors}=await setup(t);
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

  test(engine+' · interrupted add and date edit preserve the old marker until the new date is confirmed', async t=>{
    const {page,panel,tap,input,errors}=await setup(t);
    await input.fill('2031-03-08');
    await tap('Check calendars');
    await panel.locator('select').selectOption('home');
    await page.evaluate(()=>{window.interrupted=true;window.missing=true;});
    await tap('Add · Check entry rules');
    await panel.getByText(/Could not verify sync/).waitFor();
    await input.fill('2031-03-10');
    await tap('Check calendars');
    await panel.getByText(/Event missing/).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.calls.map(r=>r.action)),['create','read']);
    if (engine==='chromium') {
      const contrast=await panel.getByText(/Event missing/).evaluate(el=>{
        const luminance=color=>{
          const [r,g,b]=color.match(/[\d.]+/g).map(x=>+x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4);
          return 0.2126*r + 0.7152*g + 0.0722*b;
        };
        const text=luminance(getComputedStyle(el).color);
        const surface=luminance(getComputedStyle(el.closest('ul')).backgroundColor);
        return (Math.max(text,surface)+0.05)/(Math.min(text,surface)+0.05);
      });
      assert.ok(contrast>=4.5,'Missing-event alert must remain readable on the dark task list');
    }
    const repair=panel.getByRole('button',{name:/Restore on 8 Mar 2031/});
    assert.equal(await repair.count(),1,'A different local day still allows explicit recovery on the original calendar date');
    await repair.click();
    await panel.getByText('Local · 8 Mar 2031').waitFor();
    assert.equal(await input.inputValue(),'2031-03-10');
    assert.equal(await page.evaluate(()=>window.day),'2031-03-08');
    await tap('Use app date');
    await panel.getByText('Up to date').waitFor();
    const calls=await page.evaluate(()=>window.calls);
    assert.deepEqual(calls.map(r=>r.action),['create','read','restore','move']);
    assert.equal(calls[2].date,calls[0].date);
    assert.equal(calls[3].date,'2031-03-10');
    assert.equal(new Set(calls.map(r=>r.key)).size,1);
    assert.deepEqual(errors,[]);
  });

  test(engine+' · an untitled writable calendar is labelled and can recover its own linked event', async t=>{
    const {page,panel,tap,errors}=await setup(t);
    await page.evaluate(()=>window.untitled=true);
    await tap('Check calendars');
    const option=panel.locator('select option[value=home]');
    assert.ok((await option.textContent()).trim(),'A writable but unnamed calendar must have a readable choice');
    await panel.locator('select').selectOption('home');
    await tap('Add · Check entry rules');
    await panel.getByText('Up to date').waitFor();
    await page.evaluate(()=>window.missing=true);
    await tap('Check calendars');
    await panel.getByText(/Event missing/).waitFor();
    await tap('Check again and add if missing');
    await panel.getByText('Up to date').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.calls.map(r=>r.action)),['create','read','restore']);
    assert.deepEqual(errors,[]);
  });

  test(engine+' · keyboard confirmation identifies the task and keeps the safe action focused', async t=>{
    const {page,panel,tap,errors}=await setup(t);
    await tap('Check calendars');
    await panel.locator('select').selectOption('home');
    await tap('Add · Check entry rules');
    await tap('Add · Review application documents');
    await panel.locator('li').nth(1).waitFor();
    const remove = panel.getByRole('button',{name:/Remove from both.*Review application documents/});
    assert.equal(await remove.count(),1,'Destructive actions include their task name for assistive technology');
    await remove.press('Enter');
    const cancel=panel.getByRole('button',{name:/Cancel.*Review application documents/});
    assert.equal(await cancel.evaluate(button=>button===document.activeElement),true);
    assert.equal(await panel.getByRole('button',{name:/Delete both.*Review application documents/}).count(),1);
    await page.keyboard.press('Enter');
    assert.equal(await remove.evaluate(button=>button===document.activeElement),true);
    assert.deepEqual(await page.evaluate(()=>window.calls.map(r=>r.action)),['create','create']);
    assert.deepEqual(errors,[]);
  });

  test(engine+' · a revoked permission clears names and an old owner response never reaches the next account', async t=>{
    const {page,panel,tap,errors}=await setup(t);
    await tap('Check calendars');
    await panel.locator('select').selectOption('home');
    await tap('Add · Check entry rules');
    await panel.getByText('Up to date').waitFor();
    await page.evaluate(()=>{window.denied=true;});
    await tap('Check calendars');
    await panel.getByText(/Could not verify sync/).waitFor();
    assert.equal(await panel.locator('select').count(),0);
    assert.doesNotMatch(await panel.innerText(),/Local|Delete both|Remove from both|Up to date/);
    await page.evaluate(()=>{window.denied=false;window.hold=true;});
    await tap('Check calendars');
    await page.waitForFunction(()=>!!window.release);
    await page.evaluate(()=>window.showOwner('fixture-second'));
    await page.locator('.tp-group summary').last().click();
    await page.evaluate(()=>window.release());
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await panel.locator('li').count(),0);
    assert.equal(await panel.locator('select').count(),0);
    assert.deepEqual(await page.evaluate(()=>window.calls.map(r=>r.action)),['create','read']);
    assert.deepEqual(errors,[]);
  });
}
