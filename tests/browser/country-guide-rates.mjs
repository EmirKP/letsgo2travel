// Exercise the real guide, rates loader, cache and locale switch. All responses are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import postcss from 'postcss';
import { mobileTextScaling } from '../../scripts/mobile-text-scaling.mjs';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://rates.invalid';
const now=Date.parse('2026-10-21T12:00:00Z');
function exchange(base,quote,rate=12.345,date='2026-10-20'){
  return {base,quote,rate,date,fetchedAt:'2026-10-21T10:00:00.000Z',previousRate:null,previousDate:null,changePercent:null,sourceUrl:'https://frankfurter.dev/'};
}
const fixtures={name:'in-memory',setup(builder){
  // Apply the production font-size transformation, including the actual 1.18 scale.
  builder.onLoad({filter:/\.css$/},async({path})=>{
    const result=await postcss([mobileTextScaling()]).process(readFileSync(path,'utf8'),{from:path});
    return {contents:result.css,loader:'css',resolveDir:resolve(path,'..')};
  });
  builder.onResolve({filter:/^(?:\.\.\/lib\/native|\.\/CountryGallery|\.\/mapJourneyClient|\.\.\/\.\.\/\.\.\/lib\/travel-assistant\/guides)$/},args=>({path:args.path,namespace:'fixture'}));
  builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>{
    if(path.endsWith('/guides'))return {contents:`
      export const GUIDE_CARDS=['TR','GB','JP','FR'].flatMap(country=>['water','hours'].map((category,i)=>({
        country,category,verifiedAt:'2026-10-18',sourceUrl:'https://shared.example.invalid/reference',
        title:{tr:'Not '+i,en:'Note '+i,sq:'Shënim '+i},
        text:{tr:'Örnek metin. Ayrıntılı not.',en:'Sample text. '+(i?'A longer synthetic note demonstrates keyboard behavior inside the travel application. '.repeat(4):'More details.'),sq:'Tekst shembull. Më shumë hollësi.'}
      })));
    `};
    if(path.endsWith('/native'))return {contents:'export const openExternal=url=>window.fakeSource(url)'};
    if(path.endsWith('/CountryGallery'))return {contents:'export const CountryGuideGallery=()=>null'};
    return {contents:'export const discoverJourneyPlaces=()=>{throw Error("Unexpected location request")}'};
  });
}};
const {outputFiles}=await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin})},
  plugins:[fixtures],
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {I18nProvider,useI18n} from './src/lib/i18n';
    import './src/index.css';
    import './src/App.css';
    import './src/fonts.css';
    import './src/editorial.css';
    import './src/merged-functional.css';
    import './src/country-intelligence.css';
    import './src/unified.css';
    import './src/journey.css';
    import './src/reference-theme.css';
    import './src/screens/secondary-polish.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/text-size.css';
    import './src/search-fields.css';
    import './src/interaction-motion.css';
    import './src/components/travel-assistant.css';

    import {CountryQuickFacts} from './src/components/CountryQuickFacts';
    function Fixture(){
      const {locale,setLocale}=useI18n();
      const [country,setCountry]=useState(window.startCountry);
      window.changeLocale=setLocale;
      window.changeCountry=setCountry;
      return <div className="app-shell editorial-app shared-shell view-companion" data-country={country} data-language={locale}>
        <main className="app-content"><div className="screen"><div className="travel-assistant">
          <CountryQuickFacts country={country} includeLocalAdvice={false} onOpenMoney={code=>{window.converted=code}}/>
        </div></div></main>
      </div>
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));

async function open(browser,{locale='en',width=320,height=640,theme='dark',country='GB',pair='USD',saved=[],online=true,blocked=false,lookup=exchange}={}){
  const page=await browser.newPage({locale,viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4500);
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin){
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
      if(url.pathname==='/api/travel-assistant/rates'){
        const base=url.searchParams.get('base'),target=url.searchParams.get('quote');
        requests.push(base+':'+target);
        const quote=await lookup(base,target);
        return quote?route.fulfill({json:quote}):route.fulfill({status:503,json:{error:'synthetic outage'}});
      }
      const asset=assets.get(url.pathname);
      if(asset)return route.fulfill({body:Buffer.from(asset.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':'image/webp'});
    }
    errors.push('unexpected '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(({locale,theme,country,pair,saved,online,now,blocked})=>{
    Date.now=()=>now;
    localStorage.setItem('l2t-language-v1',locale);
    localStorage.setItem('l2t-money-pair-v1',JSON.stringify({base:'GBP',quote:pair}));
    localStorage.setItem('l2t:assistant:fx:v1',JSON.stringify(saved));
    if(blocked){
      const write=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(key==='l2t:assistant:fx:v1')throw new DOMException('Full fixture','QuotaExceededError');
        return write.call(this,key,value);
      };
    }
    document.documentElement.dataset.theme=theme;
    window.startCountry=country;
    window.sourceCalls=[];
    window.fakeSource=url=>new Promise(resolve=>{window.sourceCalls.push(url);window.finishSource=resolve});
    window.network=value=>{
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>value});
      window.dispatchEvent(new Event(value?'online':'offline'));
    };
    window.network(online);
    window.visible=value=>{
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>!value});
      document.dispatchEvent(new Event('visibilitychange'));
    };
  },{locale,theme,country,pair,saved,online,now,blocked});
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  const entry=page.locator('.country-fact-currency');
  const rate=entry.locator('.country-guide-rate');
  const articles=page.locator('.country-guide-highlight');
  const sources=articles.locator('.country-guide-highlight-meta button');
  const failures=articles.locator('[role=alert]');
  const retry=failures.locator('button');
  const language=async locale=>{
    assert.ok(await page.evaluate(lang=>window.changeLocale(lang),locale));
    await page.waitForFunction(lang=>document.querySelector('.view-companion').dataset.language===lang,locale);
  };
  const select=async code=>{
    await page.evaluate(c=>window.changeCountry(c),code);
    await page.waitForFunction(c=>document.querySelector('.view-companion').dataset.country===c,code);
  };
  const finish=async()=>{assert.deepEqual(errors,[]);await page.close()};
  await entry.waitFor();
  await page.evaluate(async()=>{await document.fonts.ready});
  return {page,entry,rate,articles,sources,failures,retry,language,select,finish,requests,errors};
}

const nextPaint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
const firstRate=page=>page.waitForFunction(()=>document.querySelector('.country-guide-rate')?.textContent.includes('12.345'));
function deferred(){
  let resolve;
  const promise=new Promise(yes=>{resolve=yes});
  return {resolve,promise};
}

for(const engine of ['chromium','webkit']){
  test(engine+' mobile country guide',async t=>{
    const browser=await playwright[engine].launch();
    t.after(()=>browser.close());

    await t.test('offline reading uses only a fresh saved pair, without a request',async()=>{
      const {page,rate,select,requests,finish}=await open(browser,{
        online:false,saved:[exchange('GBP','USD',42),exchange('TRY','USD',47,'2026-10-01')],lookup:()=>null,
      });
      await rate.filter({hasText:'Saved'}).waitFor();
      assert.match(await rate.textContent(),/1 GBP ≈ 42 USD/);
      await select('TR');
      await rate.filter({hasText:'Rate unavailable'}).waitFor();
      assert.doesNotMatch(await rate.textContent(),/47/);
      // Outwait the initial 350ms debounce: both mounts must remain local.
      await page.waitForTimeout(520);
      assert.deepEqual(requests,[]);
      await finish();
    });

    await t.test('online before the initial timer does not repeat the lookup; losing connectivity relabels the result',async()=>{
      const {page,rate,requests,finish}=await open(browser,{online:false,saved:[exchange('GBP','USD',42)]});
      await rate.filter({hasText:'Saved'}).waitFor();
      await page.evaluate(()=>window.network(true));
      await firstRate(page);
      await page.waitForTimeout(520);
      assert.deepEqual(requests,['GBP:USD']);
      await page.evaluate(()=>window.network(false));
      await nextPaint(page);
      assert.match(await rate.textContent(),/Saved/);
      assert.equal(await rate.locator('time').getAttribute('datetime'),'2026-10-20');
      await finish();
    });

    await t.test('a converter change in another context immediately switches the saved pair without network access',async()=>{
      const saved=[exchange('GBP','USD',8),exchange('GBP','EUR',99)];
      const {page,rate,requests,entry,finish}=await open(browser,{online:false,saved});
      await rate.filter({hasText:'8 USD'}).waitFor();
      await page.evaluate(()=>{
        const key='l2t-money-pair-v1';
        const newValue=JSON.stringify({base:'GBP',quote:'EUR'});
        localStorage.setItem(key,newValue);
        window.dispatchEvent(new StorageEvent('storage',{key,newValue,storageArea:localStorage}));
      });
      await rate.filter({hasText:'99 EUR'}).waitFor();
      await entry.press('Enter');
      await page.locator('.country-fact-detail-heading h4').waitFor();
      await page.keyboard.press('Escape');
      await nextPaint(page);
      assert.equal(await entry.evaluate(el=>document.activeElement===el),true);
      assert.deepEqual(requests,[]);
      await finish();
    });

    await t.test('a full cache cannot downgrade a fresher in-memory rate after disconnection',async()=>{
      const saved=[exchange('GBP','USD',88,'2026-10-19')];
      const {page,rate,requests,finish}=await open(browser,{saved,blocked:true});
      await firstRate(page);
      await page.evaluate(()=>window.network(false));
      await nextPaint(page);
      assert.match(await rate.textContent(),/12.345 USD/);
      assert.match(await rate.textContent(),/Not saved/);
      assert.equal(await rate.locator('time').getAttribute('datetime'),'2026-10-20');
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('l2t:assistant:fx:v1'))),saved);
      assert.deepEqual(requests,['GBP:USD']);
      await finish();
    });

    await t.test('a reconnection during a failing request schedules exactly one recovery',async()=>{
      const pending=deferred();
      let started=0;
      const {page,rate,requests,finish}=await open(browser,{lookup:(base,target)=>++started===1?pending.promise:exchange(base,target)});
      await page.waitForRequest('**/rates?*');
      await page.evaluate(()=>{window.network(false);window.network(true);window.visible(true)});
      pending.resolve(null);
      await firstRate(page);
      assert.doesNotMatch(await rate.textContent(),/Saved|unavailable/);
      assert.deepEqual(requests,['GBP:USD','GBP:USD']);
      await finish();
    });

    await t.test('a changed preference on resume wins over an earlier pending response',async()=>{
      const old=deferred();
      const {page,rate,requests,finish}=await open(browser,{lookup:(base,target)=>target==='USD'?old.promise:exchange(base,target,78)});
      await page.waitForRequest('**/rates?*');
      await page.evaluate(()=>{
        window.visible(false);
        localStorage.setItem('l2t-money-pair-v1',JSON.stringify({base:'GBP',quote:'EUR'}));
        window.visible(true);
      });
      const completed=page.waitForResponse('**/rates?*');
      old.resolve(exchange('GBP','USD',99));
      await (await completed).finished();
      await rate.filter({hasText:'78 EUR'}).waitFor();
      assert.doesNotMatch(await rate.textContent(),/99 USD/);
      assert.deepEqual(requests,['GBP:USD','GBP:EUR']);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('l2t-money-pair-v1')).quote),'EUR');
      await finish();
    });

    await t.test('a completed old country request cannot replace current rates, and a mismatched response cannot replace the cache',async()=>{
      const old=deferred();
      const saved=[exchange('TRY','USD',14)];
      const {page,rate,select,requests,finish}=await open(browser,{saved,lookup:base=>base==='GBP'?old.promise:exchange('EUR','USD',5)});
      await page.waitForRequest('**/rates?*');
      const newer=page.waitForResponse(response=>new URL(response.url()).searchParams.get('base')==='TRY');
      await select('FR');await select('TR');
      await (await newer).finished();
      const older=page.waitForResponse('**/rates?*');
      old.resolve(exchange('GBP','USD',99));
      await (await older).finished();await nextPaint(page);
      assert.match(await rate.textContent(),/1 TRY ≈ 14 USD/);
      assert.match(await rate.textContent(),/Saved/);
      assert.deepEqual(requests,['GBP:USD','TRY:USD']);
      await finish();
    });

    await t.test('two notes with the same source show just one alert and return keyboard focus after retry',async()=>{
      const {page,articles,sources,failures,retry,finish}=await open(browser,{online:false});
      assert.equal(await sources.count(),2);
      await sources.last().press('Enter');
      await page.evaluate(()=>window.finishSource(false));
      await failures.first().waitFor();await nextPaint(page);
      assert.equal(await failures.count(),1);
      assert.equal(await articles.last().getByRole('alert').count(),1);
      assert.equal(await sources.last().evaluate(el=>document.activeElement===el),true);
      const bounds=await retry.boundingBox();
      assert.ok(bounds.width>=44 && bounds.height>=44);
      await retry.press('Enter');
      await page.evaluate(()=>window.finishSource(true));
      await failures.first().waitFor({state:'detached'});await nextPaint(page);
      assert.equal(await sources.last().evaluate(el=>document.activeElement===el),true);
      assert.equal(await page.evaluate(()=>window.sourceCalls.length),2);
      await finish();
    });

    await t.test('large text keeps the target code with its amount on a narrow phone',async()=>{
      const {page,rate,finish}=await open(browser,{locale:'ro',width:320,online:false,saved:[exchange('GBP','USD',12345.6)]});
      await rate.waitFor();
      const normal=await rate.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
      await page.evaluate(()=>{document.documentElement.dataset.textSize='large'});
      await nextPaint(page);
      const wordHeights=await page.locator('.country-fact-plugs .country-fact-label').evaluate(label=>{
        const text=label.firstChild;
        const range=document.createRange();
        return Array.from(text.textContent.matchAll(/\S+/gu),match=>{
          range.setStart(text,match.index);
          range.setEnd(text,match.index+match[0].length);
          return new Set([...range.getClientRects()].map(rect=>Math.round(rect.top))).size;
        });
      });
      assert.ok(wordHeights.length>0 && wordHeights.every(lines=>lines===1),'each Romanian label word fits its line');
      const metrics=await rate.evaluate(el=>{
        const amount=el.querySelector('bdi');
        const reader=document.createTreeWalker(amount,NodeFilter.SHOW_TEXT);
        const range=document.createRange();
        const top=[];
        while(reader.nextNode()){
          const text=reader.currentNode;
          // Check each digit and code glyph, even when they share a text node.
          for(let i=0;i<text.length;i++)if(/[USD\d]/.test(text.data[i])){
            range.setStart(text,i);
            range.setEnd(text,i+1);
            top.push(Math.round(range.getBoundingClientRect().top));
          }
        }
        return {font:parseFloat(getComputedStyle(el).fontSize),targetLines:new Set(top.slice(1)).size,overflow:el.scrollWidth-el.clientWidth};
      });
      assert.ok(Math.abs(metrics.font/normal-1.18)<0.01);
      assert.ok(metrics.overflow<=1);
      assert.equal(metrics.targetLines,1);
      await finish();
    });

    await t.test('slow source completion neither steals moved focus nor leaves a failure on a different country',async()=>{
      const {page,entry,sources,select,failures,finish}=await open(browser,{online:false});
      await sources.first().press('Enter');
      await entry.focus();
      await page.evaluate(()=>window.finishSource(false));
      await failures.first().waitFor();await nextPaint(page);
      assert.equal(await entry.evaluate(el=>document.activeElement===el),true);
      await sources.first().press('Enter');
      await select('FR');
      await page.evaluate(()=>window.finishSource(false));
      await nextPaint(page);
      assert.equal(await failures.count(),0);
      await finish();
    });

    await t.test('keyboard focus stays in view when expanding and collapsing a long note',async()=>{
      const {page,articles,finish}=await open(browser,{online:false,height:568});
      const more=articles.last().locator('.country-guide-highlight-more');
      await page.evaluate(()=>{document.documentElement.dataset.textSize='large'});
      await more.evaluate(el=>{el.scrollIntoView({block:'center'});el.focus({preventScroll:true})});
      for(const state of ['true','false']){
        await page.keyboard.press('Enter');
        await nextPaint(page);
        assert.equal(await more.getAttribute('aria-expanded'),state);
        assert.equal(await more.evaluate(el=>document.activeElement===el),true);
        const box=await more.boundingBox();
        assert.ok(box.y>=0 && box.y+box.height<=568);
      }
      await finish();
    });

    await t.test('localized expandable text and source controls retain their own heading for assistive technology',async()=>{
      const {page,articles,sources,language,finish}=await open(browser,{online:false});
      for(const lang of ['tr','en','sq','ro']){
        await language(lang);
        await nextPaint(page);
        const more=articles.first().locator('.country-guide-highlight-more');
        await more.press('Enter');
        const heading=await articles.first().locator('h4').getAttribute('id');
        assert.ok(heading);
        assert.equal(await sources.first().getAttribute('aria-describedby'),heading);
        assert.equal(await more.getAttribute('aria-describedby'),heading);
        assert.equal(await more.getAttribute('aria-expanded'),'true');
        assert.equal(await articles.first().locator('.country-guide-highlight-full').getAttribute('lang'),lang==='ro'?'en':lang);
        await more.press('Enter');
        assert.equal(await more.getAttribute('aria-expanded'),'false');
      }
      await finish();
    });
  });
}
