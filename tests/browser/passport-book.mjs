// The passport, country seals, journal store and dialog are the actual mobile
// components. Only in-memory fixture accounts and bundled assets are available.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const browsers = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://passport.invalid';
const {outputFiles} = await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin})},
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {I18nProvider} from './src/lib/i18n';
    import {PassportEntry} from './src/components/PassportEntry';
    import {visitKey} from './src/lib/guestPassportKeys';
    import {readJournal} from './src/lib/travelJournal';
    import {readJourneyStamps} from './src/lib/journeyStamps';
    import {cardTotals,explorerCollection} from './src/lib/explorerCollection';
    import './src/index.css';
    import './src/App.css';
    import './src/fonts.css';
    import './src/editorial.css';
    import './src/merged-functional.css';
    import './src/unified.css';
    import './src/reference-theme.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/interaction-motion.css';
    import './src/components/explorer-highlights.css';
    const root=createRoot(document.getElementById('root'));
    const first=[{code:'TUR',date:'2026-11-11'},{code:'BEL',date:'2026-09-08'}];
    const second=[{code:'TUR',date:'2026-11-11'}];
    const many=['TUR','ROU','FRA','DEU','PRT','GBR','ALB'].map(code=>({code,date:'2026-09-08'}));
    for(const [id,items] of [['alpha',first],['beta',second],['gamma',many]]) {
      if(!localStorage.getItem(visitKey(id))) localStorage.setItem(visitKey(id),JSON.stringify(items));
    }
    const cities=['San Cristóbal de La Laguna','Istanbul','New York','Roma'];
    localStorage.setItem('l2t:city-stamps:v1:alpha',JSON.stringify(cities.map(city=>({city,key:city.toLowerCase(),date:'2026-11-10'}))));
    Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition(_,reject){reject({code:1})}}});
    window.journal=id=>readJournal(id).entries;
    window.show=(ownerId='alpha',proofDate='2026-12-12')=>{
      const seals=ownerId==='alpha' && proofDate?[{code:'BEL',date:proofDate}]:[];
      const codes=ownerId==='alpha'?['GBR','PSE','FRA','DEU','ARE','BIH']:[];
      const local=JSON.parse(localStorage.getItem(visitKey(ownerId))||'[]');
      const collection=explorerCollection(codes,[],seals,local,readJourneyStamps(ownerId));
      const card={collection,totals:cardTotals(collection,0,0,seals.length),handle:'demo',level:'Explorer'};
      root.render(<I18nProvider><div className="app-shell editorial-app shared-shell view-profile">
        <PassportEntry ownerId={ownerId} codes={codes} collectedCodes={collection.codes} approved={[]}
          card={card} verification={{seals}} edit={()=>{}}/>
      </div></I18nProvider>);
    };
    window.show();
  `},
});

async function open(browser, locale='en', width=320, theme='dark') {
  const page=await browser.newPage({locale, viewport:{width,height:780}, reducedMotion:'reduce', serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4200);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin && url.pathname==='/')return route.fulfill({
      contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    if(url.origin===origin && /^\/flags\/[a-z]{2}\.svg$/.test(url.pathname))return route.fulfill({path:resolve('mobile/public',url.pathname.slice(1))});
    errors.push('unexpected request '+url.pathname);
    return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(({locale,theme})=>{
    localStorage.setItem('l2t-language-v1',locale);
    document.documentElement.dataset.theme=theme;
  },{locale,theme});
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  await page.locator('.dp-entry-link').click();
  await page.locator('.dp-cover').click();
  const stamp=code=>page.locator('button.dp-gps').filter({has:page.locator('.dp-mark b',{hasText:code})});
  const note=page.locator('.dp-stamp-actions textarea');
  const toggle=page.locator('.dp-stamp-actions [aria-expanded]');
  const submit=page.locator('.dp-stamp-actions button[type=submit]');
  await stamp('TUR').waitFor();
  return {page,stamp,note,toggle,submit,errors};
}

for(const engine of ['chromium','webkit'])test(engine+' · stamp pages, source and private notes',async t=>{
  const browser=await browsers[engine].launch();
  t.after(()=>browser.close());
  await t.test('pushing past the end keeps the current stamp selected',async()=>{
    const {page,stamp,note,toggle,errors}=await open(browser);
    await page.evaluate(()=>window.show('beta'));
    await page.locator('.dp-cover').click();
    await stamp('TUR').click();
    await toggle.click();await note.fill('In progress');
    await page.locator('.dp-book').press('ArrowRight');
    assert.equal(await stamp('TUR').getAttribute('aria-pressed'),'true');
    await page.locator('.dp-book').evaluate(book=>{
      const finger=clientX=>({clientX,clientY:80});
      book.dispatchEvent(Object.assign(new Event('touchstart',{bubbles:true}),{touches:[finger(200)]}));
      book.dispatchEvent(Object.assign(new Event('touchend',{bubbles:true}),{touches:[],changedTouches:[finger(55)]}));
    });
    assert.equal(await stamp('TUR').getAttribute('aria-pressed'),'true');
    assert.equal(await note.inputValue(),'In progress');
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await t.test('denied location keeps the current stamp and private text',async()=>{
    const {page,stamp,note,toggle,errors}=await open(browser);
    await stamp('TUR').click();await toggle.click();await note.fill('Unsaved');
    await page.getByRole('button',{name:'Stamp my location'}).click();
    await page.getByText('Check location access and try again.').waitFor();
    assert.equal(await stamp('TUR').getAttribute('aria-pressed'),'true');
    assert.equal(await note.inputValue(),'Unsaved');
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await t.test('confirming removal stays on the same page and returns focus to the book',async()=>{
    const {page,stamp,errors}=await open(browser);
    await page.evaluate(()=>window.show('gamma'));
    await page.locator('.dp-cover').click();
    const picker=page.locator('.dp-page-picker select');
    await picker.selectOption('2');
    await stamp('PRT').press('Enter');
    await page.getByRole('button',{name:'Delete device stamp'}).press('Enter');
    const cancel=page.locator('.dp-award').getByRole('button',{name:'Cancel'});
    assert.equal(await cancel.evaluate(el=>document.activeElement===el),true);
    await page.keyboard.press('Enter');
    assert.equal(await stamp('PRT').count(),1);
    assert.equal(await page.locator('.dp-remove').evaluate(el=>document.activeElement===el),true);
    await page.getByRole('button',{name:'Delete device stamp'}).press('Enter');
    await page.getByRole('button',{name:'Confirm removal'}).press('Enter');
    assert.equal(await picker.inputValue(),'2');
    assert.equal(await page.locator('.dp-book').evaluate(el=>document.activeElement===el),true);
    assert.equal(await stamp('PRT').count(),0);
    assert.equal(await stamp('GBR').count(),1);
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await t.test('same-day device and verified copies keep independent drafts and keyboard focus',async()=>{
    const {page,stamp,note,toggle,errors}=await open(browser);
    await page.evaluate(()=>window.show('alpha','2026-09-08'));
    await stamp('BEL').press('Enter');await toggle.press('Enter');await note.fill('Verified');
    await page.getByRole('button',{name:'View device stamp'}).press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.closest('.dp-award')!==null),true);
    await toggle.press('Enter');assert.equal(await note.inputValue(),'');
    await note.fill('On device');
    await page.getByRole('button',{name:'View verified stamp'}).press('Enter');
    assert.equal(await note.inputValue(),'Verified');
    await page.getByRole('button',{name:'View device stamp'}).press('Enter');
    assert.equal(await note.inputValue(),'On device');
    await page.keyboard.press('Escape');await page.locator('.dp-entry-link').click();
    await page.locator('.dp-cover').click();await stamp('BEL').click();await toggle.click();
    assert.equal(await note.inputValue(),'');
    assert.deepEqual(await page.evaluate(()=>window.journal('alpha')),[]);
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await t.test('switching to the device copy uses its source and date on both faces',async()=>{
    const {page,stamp,errors}=await open(browser);
    await stamp('BEL').click();
    await page.getByRole('button',{name:'View device stamp'}).click();
    assert.equal(await page.locator('.dp-award time').getAttribute('datetime'),'2026-09-08');
    assert.equal(await stamp('BEL').locator('time').getAttribute('datetime'),'2026-09-08');
    assert.equal(await stamp('BEL').locator('small').textContent(),'Location stamp');
    await page.locator('.dp-award > button').last().click();
    assert.equal(await stamp('BEL').locator('time').getAttribute('datetime'),'2026-12-12');
    assert.equal(await stamp('BEL').locator('small').textContent(),'Location verified');
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await t.test('turning pages preserves a failed note only in this open book and for its stamp',async()=>{
    const {page,stamp,note,toggle,submit,errors}=await open(browser);
    const draft='View over the Bosphorus';
    await stamp('TUR').click();await toggle.click();await note.fill(draft);
    await page.evaluate(()=>{
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v) {
        if(k.includes('travel-journal'))throw Error('Storage blocked');
        return original.call(this,k,v);
      };
      window.unlock=()=>Storage.prototype.setItem=original;
    });
    await submit.click();await page.getByText(/Could not save/).waitFor();
    await page.evaluate(()=>window.unlock());
    await page.locator('.dp-page-picker select').selectOption('2');
    await page.locator('.dp-page-picker select').selectOption('1');
    await stamp('BEL').click();await toggle.click();
    assert.equal(await note.inputValue(),'');
    await stamp('TUR').click();
    if(!await note.count())await toggle.click();
    assert.equal(await note.inputValue(),draft);
    assert.ok(!await page.evaluate(value=>JSON.stringify(localStorage).includes(value),draft));
    await submit.click();await page.getByText('Saved to your journal.').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.journal('alpha').map(r=>[r.countryCode,r.entryDate,r.note])),[['TUR','2026-11-11',draft]]);
    await toggle.click();
    assert.equal(await note.inputValue(),'');
    await note.fill('Private draft');
    await page.evaluate(()=>window.show('beta'));
    await page.locator('.dp-cover').click();await stamp('TUR').click();await toggle.click();
    assert.equal(await note.inputValue(),'');
    assert.deepEqual(await page.evaluate(()=>window.journal('beta')),[]);
    assert.deepEqual(errors,[]);
    await page.close();
  });
  await t.test('keyboard note entry and exit keep focus inside the stamp controls',async()=>{
    const {page,stamp,note,toggle,submit,errors}=await open(browser);
    await stamp('TUR').press('Enter');await toggle.press('Enter');
    assert.equal(await note.evaluate(el=>document.activeElement===el),true);
    await note.fill('A private memory');
    await submit.press('Enter');
    await page.getByText('Saved to your journal.').waitFor();
    assert.equal(await toggle.evaluate(el=>document.activeElement===el),true);
    await page.locator('.dp-award > button').last().press('Enter');
    assert.equal(await stamp('TUR').evaluate(el=>document.activeElement===el),true);
    assert.deepEqual(errors,[]);
    await page.close();
  });
});
