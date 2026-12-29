// Synthetic manual flight, no auth, no API requests, real editor and CSS.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://editor.invalid';
const evidence = process.env.FLIGHT_EDITOR_EVIDENCE;
const {outputFiles} = await build({
  bundle:true, write:false, outdir:'out', jsx:'automatic', loader:{'.webp':'dataurl','.png':'dataurl','.svg':'dataurl'},
  define:{'process.env.NODE_ENV':'"production"', __L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
  stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {flushSync} from 'react-dom';
    import {I18nProvider} from './src/lib/i18n';
    import './src/index.css';
    import './src/App.css';
    import './src/editorial.css';
    import './src/reference-theme.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/screens/cockpit-journey.css';
    import {CockpitTripEditor} from './src/components/CockpitTripEditor';
    const root=createRoot(document.getElementById('root'));
    let id=0;
    window.openTrip=(overrides={})=>{
      window.saved=[];
      const trip={id:'fixture',userId:'guest',originIata:'JFK',destinationIata:'LAX',destinationCode:'US',
        destinationCountry:'United States',destinationCity:'Los Angeles',startDate:'2026-11-01',endDate:'2026-11-04',
        departureAt:'2026-11-01T05:30:00Z',arrivalAt:'2026-11-01T09:40:00Z',airline:'Example',flightNumber:'EX10',
        flightPnr:'OLD123',status:'active',checklistItems:[],...overrides};
      id++;
      flushSync(()=>root.render(<I18nProvider><CockpitTripEditor key={id} trip={trip}
        busy={!!overrides.busy} onClose={()=>{}} error="" onSave={async (_,value)=>{window.saved.push(value);return false;}}/></I18nProvider>));
    };
    window.openTrip();
  `},
});
const content = name => outputFiles.find(o=>o.path.endsWith(name)).text;
for (const engine of ['chromium','webkit']) test(engine+' · flight editing across time zones', async t=>{
  const browser = await pw[engine].launch({headless:true});
  t.after(()=>browser.close());
  for (const [locale,theme,width] of [['tr','dark',320],['en','light',390],['sq','dark',360],['ro','light',430]]) {
    const page=await browser.newPage({serviceWorkers:'block', viewport:{width,height:720}, isMobile:true, hasTouch:true,
      locale, reducedMotion:'reduce', colorScheme:theme, timezoneId:'Asia/Tokyo'});
    page.setDefaultTimeout(4500);
    const errors=[], requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      if(route.request().url()===origin+'/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width"><div id="root"></div>'});
      requests.push(route.request().resourceType()); return route.abort();
    });
    await page.clock.setFixedTime(new Date('2026-10-10T12:00:00Z'));
    await page.goto(origin);
    await page.evaluate(({locale,theme})=>{
      localStorage.setItem('l2t-language-v1',locale);
      document.documentElement.dataset.theme=theme;
    },{locale,theme});
    await page.addStyleTag({content:content('.css')});
    await page.addScriptTag({content:content('.js')});
    const form=page.locator('.cockpit-edit-form');
    await form.waitFor();
    const field=form.locator('input[maxlength="20"]'), submit=form.locator('[type=submit]');
    const saved=()=>page.evaluate(()=>window.saved);
    const shot=async label=>{
      if(evidence) await page.screenshot({animations:'disabled',path:resolve(evidence,engine+'-'+locale+'-'+label+'.png')});
    };
    const open=async overrides=>{
      await page.evaluate(o=>window.openTrip(o),overrides);
      await form.waitFor();
    };
    const checkWidth=async()=>{
      const extra=await page.locator('.sheet-body').evaluate(el=>el.scrollWidth-el.clientWidth);
      assert.ok(extra<=1,'overflow '+extra);
    };
    await t.test(locale+' · changing only the booking code on incomplete legacy flights',async()=>{
      await open({arrivalAt:null});
      await field.fill('test 12');
      await submit.click();
      await shot('legacy');
      const sent=await saved();
      assert.deepEqual(sent,[{flightPnr:'TEST12',endDate:'2026-11-04'}]);
      await checkWidth();
      await open({destinationIata:'ZZZ'});
      await field.fill('test99');
      await submit.press('Enter');
      assert.deepEqual(await saved(),[{flightPnr:'TEST99',endDate:'2026-11-04'}]);
    });
    await t.test(locale+' · two overlapping DST hours remain separate and retain the exact saved times',async()=>{
      await open();
      const utc=form.locator('select').filter({has:page.locator('option[value$="Z"]')});
      const metrics=await form.evaluate(el=>({
        options:el.querySelectorAll('option').length,height:el.scrollHeight,
        nativeHeights:[...el.querySelectorAll('select,input:not([type=time]):not([type=date])')].map(x=>x.getBoundingClientRect().height),
      }));
      t.diagnostic(JSON.stringify({locale, ...metrics}));
      await shot('start');
      await utc.first().scrollIntoViewIfNeeded();
      await shot('times');
      await checkWidth();
      assert.equal(await utc.count(),2);
      assert.deepEqual(await utc.evaluateAll(els=>els.map(el=>el.value)),['2026-11-01T05:30:00.000Z','2026-11-01T09:40:00.000Z']);
      const names=await utc.evaluateAll(els=>els.map(el=>el.labels[0].firstChild.textContent));
      assert.notEqual(names[0],names[1]);
      assert.ok(metrics.options<25,'Unopened time zones should not render the entire world list twice');
      assert.ok(metrics.nativeHeights.every(h=>h>=44),'Small control');
      await utc.first().selectOption('2026-11-01T06:30:00.000Z');
      await submit.click();
      const [patch]=await saved();
      assert.equal(patch.departureAt,'2026-11-01T06:30:00.000Z');
      assert.equal(patch.arrivalAt,'2026-11-01T09:40:00.000Z');
    });
    await t.test(locale+' · open zones by keyboard, recover a missing zone without moving the instant',async()=>{
      await open();
      const button=form.locator('.cockpit-edit-zones');
      assert.equal(await button.getAttribute('aria-expanded'),'false');
      assert.match(await button.innerText(),/JFK[\s\S]+LAX/);
      await button.press('Enter');
      assert.equal(await button.getAttribute('aria-expanded'),'true');
      const zones=form.locator('select').filter({has:page.locator('option[value="America/Los_Angeles"]')});
      assert.equal(await zones.count(),2);
      await checkWidth();
      await button.press('Space');
      assert.equal(await zones.count(),0);
      await open({destinationIata:'ZZZ'});
      await zones.last().selectOption('America/Los_Angeles');
      await zones.last().scrollIntoViewIfNeeded();
      await shot('zones');
      assert.equal(await form.locator('input[type=time]').last().inputValue(),'01:40');
      await checkWidth();
      await submit.click();
      const [patch]=await saved();
      assert.equal(patch.arrivalAt,'2026-11-01T09:40:00.000Z');
    });
    await t.test(locale+' · a rejected end date cannot silently submit the previously accepted day',async()=>{
      await open();
      const end=form.locator('input[type=date]').last();
      await end.fill('2026-10-30');
      await field.focus();
      assert.equal(await end.getAttribute('aria-invalid'),'true');
      await submit.click();
      assert.deepEqual(await saved(),[]);
      assert.ok(await end.evaluate(input=>document.activeElement===input));
      await end.fill('2026-11-05');
      await submit.click();
      assert.equal((await saved())[0].endDate,'2026-11-05');
    });
    await t.test(locale+' · local airport zones are still available without Intl.supportedValuesOf',async()=>{
      await page.evaluate(()=>Object.defineProperty(Intl,'supportedValuesOf',{value:undefined,configurable:true}));
      await open({destinationIata:'ZZZ'});
      const zone=form.locator('select').filter({has:page.locator('option[value="UTC"]')}).last();
      assert.equal(await zone.locator('option[value="America/Los_Angeles"]').count(),1);
      assert.equal(await zone.locator('option[value="Asia/Tokyo"]').count(),1);
      await zone.selectOption('America/Los_Angeles');
      await submit.click();
      assert.equal((await saved())[0].arrivalAt,'2026-11-01T09:40:00.000Z');
    });
    await t.test(locale+' · saving temporarily locks both airport change buttons',async()=>{
      await open({busy:true});
      const buttons=form.locator('.airport-field-selected');
      assert.equal(await buttons.count(),2);
      for(const button of await buttons.all()) assert.ok(await button.isDisabled());
      await checkWidth();
    });
    await t.test(locale+' · managed flights keep provider times out of the update',async()=>{
      await open({flightLookupManaged:true});
      await field.fill('demo45');
      await submit.click();
      assert.deepEqual(await saved(),[{endDate:'2026-11-04',flightPnr:'DEMO45'}]);
      assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    });
    await page.close();
  }
});
