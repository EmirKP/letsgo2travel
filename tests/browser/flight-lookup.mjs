import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const engine = process.env.FLIGHT_BROWSER || 'chromium';
const origin = 'https://flight-lookup.invalid';
const fetchedAt = '2026-09-27T14:30:00.000Z';
const airport = (iata, city, countryCode, timeZone) => ({iata, name:city+' Airport', city, countryCode, country:countryCode, timeZone});
const sample = {
  id:'synthetic-overnight', flightNumber:'ABC1234Z', airline:'Example Air', source:'AeroDataBox',
  fetchedAt, expiresAt:'2026-10-01T14:30:00.000Z', receipt:'SYNTHETIC', maySave:true,
  origin:airport('IST', 'İstanbul', 'TR', 'Europe/Istanbul'),
  destination:airport('LHR', 'London', 'GB', 'Europe/London'),
  departureAt:'2026-09-28T19:00:00.000Z', departureDate:'2026-09-28', departureTime:'22:00',
  arrivalAt:'2026-09-28T23:30:00.000Z', arrivalDate:'2026-09-29', arrivalTime:'00:30',
};

test('Flight lookup with an isolated transport and a device far from the departure airport',async t=>{
  const {outputFiles} = await build({
    bundle:true, write:false, outdir:'out', jsx:'automatic',
    define:{__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
    stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {useState} from 'react';
      import {I18nProvider} from './src/lib/i18n';
      import './src/index.css';
      import './src/App.css';
      import './src/reference-theme.css';
      import './src/shared-shell.css';
      import './src/dark-theme.css';
      import {CockpitFlightLookup} from './src/components/CockpitFlightLookup';
      import './src/screens/cockpit-journey.css';
      import './src/screens/travel-flow-polish.css';

      function TestFlight() {
        const [query,setQuery]=useState({flightNumber:'',date:''});
        const [manual,setManual]=useState(false);
        const [selected,setSelected]=useState(false);
        return <div className="editorial-app view-cockpit"><main className="screen cockpit-native-screen">
          <form data-mode="flight" className="form-card cockpit-trip-form" onSubmit={event=>{event.preventDefault();window.submitted++;}}>
            <CockpitFlightLookup {...query} manual={manual} compact={selected} accessToken="fake-session"
              onManual={()=>setManual(true)} onExpand={()=>{setManual(false);setSelected(false);}}
              onQueryChange={(flightNumber,date)=>setQuery({flightNumber,date})}
              onSelect={(flight,mode)=>{window.chosen.push([flight.flightNumber,flight.arrivalDate,mode]);setSelected(true);}}/>
          </form>
        </main></div>;
      }
      createRoot(document.getElementById('root')).render(<I18nProvider><TestFlight/></I18nProvider>);
    `},
  });
  const browser=await pw[engine].launch();
  t.after(()=>browser.close());
  for(const [locale,width,theme,label] of [
    ['tr',320,'dark','Uçuş bilgilerini getir'], ['en',390,'light','Find flight details'],
    ['sq',360,'dark','Gjej të dhënat e fluturimit'], ['ro',320,'light','Găsește detaliile zborului'],
  ]) await t.test(locale+' · '+width+'px · '+theme, async()=>{
    const zone=theme==='dark'?'Pacific/Kiritimati':'America/Los_Angeles';
    const page=await browser.newPage({locale,viewport:{width,height:740},timezoneId:zone,reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(3500);
    const errors=[];
    try{
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        if(route.request().url()===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id="root"></div>'});
        errors.push('Request outside fixture');return route.abort();
      });
      await page.clock.setFixedTime(new Date(fetchedAt));
      await page.goto(origin);
      await page.evaluate(({theme,sample})=>{
        document.documentElement.dataset.theme=theme;
        window.requests=[]; window.pending=[]; window.chosen=[]; window.submitted=0;
        window.fetch=async (url,options)=>{
          if(url!==location.origin+'/api/cockpit/flight-lookup')throw Error('Unexpected request');
          if(!options.method)return {ok:true,json:async()=>({protocol:3,available:true,mode:'commercial'})};
          window.requests.push(JSON.parse(options.body));
          // Deliberately allow late delivery even after the client aborts.
          return new Promise(done=>window.pending.push(()=>done({ok:true,json:async()=>({protocol:3,flights:[sample]})})));
        };
      },{theme,sample});
      await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
      await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
      const number=page.getByPlaceholder('TK1979'), date=page.locator('input[type=date]');
      const action=page.locator('.cockpit-flight-lookup .primary-wide');
      const result=page.locator('.flight-lookup-result');
      const manual=page.locator('.flight-manual-button');
      const requests=()=>page.evaluate(()=>window.requests);
      const reply=()=>page.evaluate(()=>window.pending.shift()());
      const shot=async name=>{
        if(process.env.FLIGHT_EVIDENCE)await page.screenshot({animations:'disabled',
          path:resolve(process.env.FLIGHT_EVIDENCE,engine+'-'+locale+'-'+name+'.png'),fullPage:true});
        assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('form,section,.flight-lookup-result,.cockpit-query-summary,.primary-wide,.form-grid'))
          .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth])),[]);
      };
      await number.waitFor();
      await page.locator('.cockpit-flight-lookup .primary-wide[aria-busy=false]').waitFor();
      assert.equal((await action.innerText()).trim(),label);
      await number.focus();
      await page.keyboard.insertText('abc 1234z');
      assert.equal(await number.inputValue(),sample.flightNumber);
      await number.press('Enter');
      assert.equal(await date.evaluate(el=>document.activeElement===el),true);
      assert.deepEqual(await requests(),[]);
      assert.equal(await date.getAttribute('min'),'2026-09-26');
      assert.equal(await date.getAttribute('max'),'2028-09-26');
      await date.fill(sample.departureDate);
      await number.fill('X');
      await number.press('Enter');
      await page.locator('.flight-lookup-message').waitFor();
      assert.deepEqual(await requests(),[]);
      await number.fill(sample.flightNumber);
      await number.press('Enter');
      assert.deepEqual(await requests(),[{flightNumber:sample.flightNumber,date:sample.departureDate}]);
      await number.fill('TK1979');
      await reply();
      assert.equal(await result.count(),0);
      await number.fill(sample.flightNumber);
      await number.press('Enter');
      await reply();
      await result.waitFor();
      await date.fill('2026-09-25');
      await page.getByRole('alert').waitFor();
      assert.equal(await result.count(),0);
      assert.equal(await action.getAttribute('aria-disabled'),'true');
      await number.press('Enter');
      assert.equal(await date.evaluate(el=>document.activeElement===el),true);
      assert.equal((await requests()).length,2);
      await date.fill('2026-09-29');
      await date.fill(sample.departureDate);
      await number.press('Enter');
      await reply();
      await result.waitFor();
      const clocks=await result.locator('.cockpit-journey-route b').allTextContents();
      // The browser can use either a 12-hour or 24-hour clock (notably sq-AL).
      // Format known local wall times, independently of the source UTC instants.
      const expected=await page.evaluate(locale=>{
        const format=new Intl.DateTimeFormat(({tr:'tr-TR',en:'en-GB',sq:'sq-AL',ro:'ro-RO'})[locale],
          {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
        if(locale==='sq'&&(!Intl.DateTimeFormat.supportedLocalesOf(['sq-AL']).length || !format.resolvedOptions().locale.startsWith('sq'))) {
          return ['28 sht, 22:00','29 sht, 00:30'];
        }
        return ['2026-09-28T22:00:00Z','2026-09-29T00:30:00Z'].map(time=>format.format(new Date(time)));
      },locale);
      assert.deepEqual(clocks,expected);
      await shot('overnight');
      const attribution=await page.locator('.flight-lookup-feedback a').evaluate(link=>{
        const style=getComputedStyle(link);
        return {height:link.getBoundingClientRect().height,ink:style.color,href:link.getAttribute('href')};
      });
      assert.equal(attribution.href,'https://aerodatabox.com/');
      assert.ok(attribution.height>=44,JSON.stringify(attribution));
      assert.equal(attribution.ink,await manual.evaluate(el=>getComputedStyle(el).color));
      assert.equal(await result.evaluate(el=>document.activeElement===el),true);
      await result.press('Enter');
      const change=page.locator('.cockpit-query-summary button');
      await change.waitFor();
      assert.equal(await change.evaluate(el=>document.activeElement===el),true);
      await shot('summary');
      await change.press('Enter');
      await number.waitFor();
      assert.equal(await number.evaluate(el=>document.activeElement===el),true);
      assert.equal(await number.inputValue(),sample.flightNumber);
      await number.press('Enter');
      await manual.click();
      await reply();
      assert.equal(await result.count(),0);
      assert.equal(await action.count(),0);
      assert.equal(await number.inputValue(),sample.flightNumber);
      assert.deepEqual(await page.evaluate(()=>[window.chosen,window.submitted]),[[[sample.flightNumber,sample.arrivalDate,'commercial']],0]);
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  });
});
