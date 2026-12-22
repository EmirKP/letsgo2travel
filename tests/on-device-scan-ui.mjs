import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://scan.invalid';
const languages = [
  ['tr', 'Video seç', 'Kontrol et', 'Aktarmak istediğin uçuşu seç', 'Başka uçuş seç'],
  ['en', 'Choose video', 'Check', 'Choose the flight to import', 'Choose another flight'],
  ['ro', 'Alege un videoclip', 'Verifică', 'Alege zborul de importat', 'Alege alt zbor'],
  ['sq', 'Zgjidh video', 'Kontrollo', 'Zgjidh fluturimin për importim', 'Zgjidh një fluturim tjetër'],
];

test('Local OCR review in a mobile browser with simulated iOS and Android pickers', async t => {
  const {outputFiles} = await build({
    bundle: true, write: false, jsx: 'automatic', outdir: 'out',
    define: {__L2T_CONFIG__: JSON.stringify({apiBaseUrl: origin})},
    stdin: {resolveDir: resolve('mobile'), loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { I18nProvider, useI18n } from './src/lib/i18n';
      import { ImportFields } from './src/components/SocialPlaceImport';
      import { CockpitTicketImport } from './src/components/CockpitTicketImport';
      import './src/App.css';
      import './src/shared-shell.css';
      import './src/screens/cockpit-journey.css';
      import './src/components/map-journey-planner.css';
      import './src/components/social-place-import.css';
      window.ticket = [];
      window.places = [];
      window.pickCount = 0;
      window.platform = 'ios';
      window.Capacitor = {
        isNativePlatform: () => true, getPlatform: () => window.platform,
        Plugins: { TicketImport: {
          pickVideoPlaces: async () => {
            window.pickCount++;
            if (window.error) throw { code: window.error };
            return window.video;
          },
          pickAndRead: async input => {
            window.source = input.source;
            return { text: 'Flight: PC438\\nFrom\\nSAW\\nTo\\nOTP\\nDeparture: 2027-03-18 19:40\\nPNR: SECRET',
              uncertainLines: [0, 4, 6] };
          }
        }}
      };
      const app = createRoot(document.getElementById('root'));
      function Example() {
        const {locale} = useI18n();
        return <div className="app-shell shared-shell editorial-app">
          <div className="mj-workspace"><section className="mj-social-import">
            <ImportFields locale={locale} center={{latitude:41,longitude:29}} openMap={false}
              localPlaces={()=>[]} onPick={place=>window.places.push(place)}/>
          </section></div>
          <CockpitTicketImport onConfirm={value=>{window.ticket.push(value);}}/>
        </div>;
      }
      window.draw = () => app.render(<I18nProvider><Example/></I18nProvider>);
      window.draw();
    `},
  });

  const browser = await engines[process.env.IMPORT_BROWSER || 'chromium'].launch();
  t.after(()=>browser.close());
  for (const [locale, choose, check, heading, change] of languages) await t.test(locale + ' · choose, edit and confirm with no external traffic', async () => {
    const page = await browser.newPage({viewport:{width:335,height:750}, locale, reducedMotion:'reduce'});
    page.setDefaultTimeout(5000);
    try {
      const issues = [], searches = [];
      page.on('pageerror',e=>issues.push(e.message));
      await page.route('**/*',async route => {
        if (route.request().url() === origin + '/') return route.fulfill({
          contentType:'text/html', body:'<!doctype html><meta charset=utf-8><div id="root"></div>',
        });
        if (route.request().url().startsWith(origin + '/api/maps/search?')) {
          searches.push(Object.fromEntries(new URL(route.request().url()).searchParams));
          return route.fulfill({json:{data:[]}});
        }
        issues.push('Unexpected network request'); return route.abort();
      });
      await page.goto(origin);
      await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text +
        '*{box-sizing:border-box} body{margin:0;font:16px sans-serif;--gold:#ffdc24} button{font:inherit}'});
      await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
      const group = page.locator('.video-place-reader');
      const pick = group.getByRole('button', {name: choose, exact:true});
      const name = page.locator('.mj-social-import input');
      const caption = page.locator('.mj-social-import textarea');
      await caption.fill('https://instagram.com/reel/demo/ 📍 Topkapı Sarayı');
      assert.equal(await name.inputValue(),'Topkapı Sarayı');
      await group.locator('summary').press('Enter');
      assert.equal(await page.evaluate(()=>window.pickCount),0);
      await page.evaluate(()=>{window.video={cancelled:true};});
      await pick.click();
      assert.deepEqual(await page.evaluate(()=>window.places),[]);
      await page.evaluate(()=>{window.error='video_limit';});
      await pick.click();
      await group.getByText(/150 MB/).waitFor();
      // Simulate native visual IDs without OCR. An unknown ID, a repeated
      // suggestion and unrelated fields must not be rendered or submitted.
      const eiffel = {tr:'Eyfel Kulesi, Paris', en:'Eiffel Tower, Paris', sq:'Kulla Eifel, Paris', ro:'Turnul Eiffel, Paris'}[locale];
      await page.evaluate(()=>{window.error='';window.video={labels:[],landmarkIDs:['eiffel','private-id','eiffel','ayasofya'],raw:'EMAIL_SECRET'};});
      await pick.click();
      const visual=group.locator('.video-match');
      await visual.filter({hasText:eiffel}).waitFor();
      assert.equal(await visual.count(),2);
      assert.doesNotMatch(await group.innerText(),/EMAIL_SECRET|private-id/);
      assert.equal(await name.inputValue(),'Topkapı Sarayı');
      assert.equal(searches.length,0);
      assert.ok(await group.evaluate(el=>el.scrollWidth<=el.clientWidth));
      await page.locator('html').evaluate(el=>el.classList.add('dark'));
      assert.ok(await group.evaluate(el=>el.scrollWidth<=el.clientWidth));
      if (process.env.TICKET_EVIDENCE) await page.screenshot({animations:'disabled',
        path:resolve(process.env.TICKET_EVIDENCE,(process.env.IMPORT_BROWSER||'chromium')+'-landmarks-'+locale+'.png')});
      await page.locator('html').evaluate(el=>el.classList.remove('dark'));
      await visual.filter({hasText:eiffel}).press('Enter');
      assert.equal(await name.inputValue(),eiffel);
      assert.equal(searches.length,0);
      assert.deepEqual(await page.evaluate(()=>window.places),[]);
      await page.locator('.mj-social-import form > .secondary-wide').click();
      assert.equal(await name.inputValue(),'Topkapı Sarayı');
      await group.locator('summary').click();
      await page.evaluate(()=>{window.video={cancelled:true,landmarkIDs:['eiffel']};});
      await pick.click();
      assert.equal(await visual.count(),0);
      await page.evaluate(()=>{window.video={labels:['📍 Eiffel Tower'],landmarkIDs:['eiffel','pantheon','colosseum']};});
      await pick.click();
      await group.getByRole('button',{name:'Eiffel Tower',exact:true}).waitFor();
      assert.equal(await visual.count(),2);
      assert.equal(await visual.filter({hasText:eiffel}).count(),0);
      await page.evaluate(()=>{window.error='';window.video={labels:[
        '📍 Galata Kulesi', 'galata kulesi', 'Location: British Museum', 'Konum: +90 555 123 4567',
        '📍 @private', '📍 https://secret.invalid', '📍 A 📍 B', 'DM me', null, 10, 'a'.repeat(120),
      ]};});
      await pick.click();
      await group.getByRole('button',{name:'British Museum'}).waitFor();
      assert.equal(await group.locator('button').count(),3);
      assert.equal(await name.inputValue(),'Topkapı Sarayı');
      assert.deepEqual(await page.evaluate(()=>window.places),[]);
      assert.ok(await group.evaluate(el=>el.scrollWidth <= el.clientWidth));
      await group.getByRole('button',{name:'Galata Kulesi'}).press('Enter');
      assert.equal(await name.inputValue(),'Galata Kulesi');
      assert.deepEqual(await page.evaluate(()=>window.places),[]);
      await page.locator('.mj-social-import form > .secondary-wide').click();
      assert.equal(await name.inputValue(),'Topkapı Sarayı');
      await caption.fill('');
      await group.locator('summary').click();
      await pick.click();
      await group.getByRole('button',{name:'British Museum'}).click();
      await name.fill('British Museum, London');
      assert.equal(searches.length,0);
      await page.locator('.mj-social-import button[type=submit]').click();
      await page.waitForFunction(()=>!document.querySelector('button[type=submit]').disabled);
      assert.equal(searches.length,1);
      assert.match(JSON.stringify(searches[0]),/British Museum, London/);
      assert.doesNotMatch(JSON.stringify(searches[0]),/private|secret|Galata|Topkapı|instagram|video/i);
      assert.deepEqual(await page.evaluate(()=>window.places),[]);
      await page.locator('.cockpit-ticket-open').click();
      const sheet = page.locator('.cockpit-ticket-import');
      await sheet.locator('button.primary-wide').click();
      await sheet.locator('label').filter({hasText:'PNR'}).waitFor();
      assert.equal(await page.evaluate(()=>window.source),'photos');
      assert.match(await sheet.locator('label').filter({hasText:'PNR'}).innerText(),new RegExp(check));
      assert.doesNotMatch(await sheet.innerText(),/SECRET|PC438/);
      assert.deepEqual(await page.evaluate(()=>window.ticket),[]);
      await sheet.locator('input[maxlength="8"]').fill('TK106');
      await sheet.locator('button.primary-wide').click();
      await sheet.waitFor({state:'hidden'});
      assert.deepEqual(await page.evaluate(()=>window.ticket),[{flightNumber:'TK106',originIata:'SAW',destinationIata:'',
        departureDate:'2027-03-18',departureTime:'19:40',arrivalDate:'',arrivalTime:'',flightPnr:''}]);
      assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/SECRET|SAW|British Museum|Galata|PC438/);
      await page.locator('.cockpit-ticket-open').click();
      await sheet.locator('textarea').fill('PNR: PRIVATE\nFlight: TK1985\nIST → LHR\nDeparture: 2027-07-13 9:30 PM\nFlight: TK1986\nLHR → IST\nDeparture: 2027-07-20 11:10 AM\nArrival: 2027-07-20 5:20 PM');
      await sheet.locator('button.secondary-wide').last().click();
      await sheet.getByText(heading, {exact:true}).waitFor();
      assert.equal(await sheet.locator('.ticket-leg-choice').count(),2);
      assert.doesNotMatch(await sheet.innerText(),/PRIVATE/);
      assert.equal(await sheet.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      if (process.env.TICKET_EVIDENCE) await page.screenshot({animations:'disabled',
        path:resolve(process.env.TICKET_EVIDENCE,(process.env.IMPORT_BROWSER||'chromium')+'-'+locale+'.png')});
      await sheet.getByRole('button',{name:/TK1985/}).press('Enter');
      await sheet.locator('input[maxlength="8"]').fill('PC321');
      await sheet.getByRole('button',{name:change,exact:true}).click();
      await sheet.getByRole('button',{name:/TK1986/}).click();
      assert.equal(await page.evaluate(()=>window.ticket.length),1);
      await sheet.locator('button.primary-wide').click();
      await sheet.waitFor({state:'hidden'});
      assert.deepEqual(await page.evaluate(()=>window.ticket[1]),{flightNumber:'TK1986',originIata:'LHR',destinationIata:'IST',
        departureDate:'2027-07-20',departureTime:'11:10',arrivalDate:'2027-07-20',arrivalTime:'17:20',flightPnr:'PRIVATE'});
      assert.equal(searches.length,1);
      assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/PRIVATE|TK198|LHR|PC321/);
      await page.evaluate(()=>{
        window.platform='android';
        window.video={labels:['Location: British Museum','Location: British Museum','Konum: Galata Kulesi','@private'],landmarkIDs:['eiffel']};
        window.draw();
      });
      await group.locator('summary').click();
      await pick.click();
      await group.getByRole('button',{name:'Galata Kulesi'}).waitFor();
      assert.equal(await group.locator('button').count(),3);
      await group.getByRole('button',{name:'British Museum'}).click();
      assert.equal(await name.inputValue(),'British Museum');
      assert.equal(searches.length,1,'Android review must not trigger a search');
      assert.deepEqual(await page.evaluate(()=>window.places),[]);
      await page.evaluate(()=>{delete window.Capacitor.Plugins.TicketImport.pickVideoPlaces;window.draw();});
      await group.waitFor({state:'detached'});
      assert.deepEqual(issues,[]);
    } finally {await page.close();}
  });
});
