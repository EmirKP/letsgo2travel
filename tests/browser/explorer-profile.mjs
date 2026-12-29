// Exercise real guest profile, passport and story dialogs against a local-only store.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {basename, resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://explorer.invalid';
const isolated={name:'synthetic-guest',setup(builder){
  builder.onLoad({filter:/\.css$/},async({path})=>{
    const result=await postcss([mobileTextScaling()]).process(readFileSync(path,'utf8'),{from:path});
    return {contents:result.css,loader:'css',resolveDir:resolve(path,'..')};
  });
  builder.onResolve({filter:/^\.\.\/lib\/push$/},args=>{
    if(basename(args.importer)==='ProfileScreen.tsx')return {path:'push',namespace:'mock'};
  });
  builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
    export const getPushPermissionState=async()=>'unsupported';
    export const isPushEnabledForDevice=()=>false;
    export const disablePush=()=>{throw Error('Unexpected permission request')};
    export const enablePushForUser=disablePush;
  `}));
}};

const {outputFiles}=await build({
  bundle:true,write:false,outdir:'.',jsx:'automatic',minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin}),'__TRIP_REHEARSAL__':'false'},
  plugins:[isolated],
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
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
    import {ProfileScreen} from './src/screens/ProfileScreen';
    import {setVisitedCountries,setFavoriteDestinations} from './src/lib/storage';
    import {COUNTRY_LIST} from './src/data/countries';
    const demo=codes=>codes.map(alpha3=>({
      alpha3,name:COUNTRY_LIST.find(row=>row.alpha3===alpha3).name,
      createdAt:'2026-10-11T00:00:00.000Z'
    }));
    window.markVisited=codes=>setVisitedCountries(demo(codes==='all'?COUNTRY_LIST.map(c=>c.alpha3):codes));
    window.favourites=count=>setFavoriteDestinations(demo(COUNTRY_LIST.slice(0,count).map(c=>c.alpha3)));
    window.markVisited(window.initialCodes);
    window.favourites(126);
    const noop=()=>{};
    function Fixture(){
      const {locale,setLocale}=useI18n();
      window.chooseLanguage=setLocale;
      return <div className="app-shell editorial-app shared-shell view-profile" data-language={locale}>
        <main className="app-content"><ProfileScreen user={null} accessToken="" isAdmin={false} onOpenAccount={noop}
         onOpenCommunityQuestion={noop} onNotice={noop} onOpenRelease={noop} onOpenOnboarding={noop} onNavigate={noop}/>
        </main>
      </div>;
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));
const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
const initial=['TUR','FRA','ROU','ALB','DEU','ITA','JPN','PER','USA'];
async function open(browser,{locale='tr',theme='dark',motion='reduce',size='large',width=320,codes=initial}={}){
  const page=await browser.newPage({locale,viewport:{width,height:680},colorScheme:theme,reducedMotion:motion,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(4500);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin){
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'});
      if(/^\/flags\/[a-z]{2}\.svg$/.test(url.pathname))return route.fulfill({path:resolve('mobile/public',url.pathname.slice(1))});
      const asset=assets.get(url.pathname);
      if(asset)return route.fulfill({body:Buffer.from(asset.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':url.pathname.endsWith('.png')?'image/png':'image/webp'});
    }
    errors.push('unexpected '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(({locale,theme,size,codes})=>{
    localStorage.setItem('l2t-language-v1',locale);
    document.documentElement.dataset.theme=theme;
    document.documentElement.dataset.textSize=size;
    window.initialCodes=codes;
    // Drive only the landscape interval, leaving observers and paint real.
    const set=window.setInterval.bind(window),clear=window.clearInterval.bind(window);
    const timers=new Map();
    let id=0;
    window.setInterval=(callback,delay,...args)=>{
      if(delay!==6500)return set(callback,delay,...args);
      timers.set(--id,callback);
      return id;
    };
    window.clearInterval=number=>{if(!timers.delete(number))clear(number);};
    window.photoTimers=()=>timers.size;
    window.nextPhoto=()=>[...timers.values()].forEach(callback=>callback());
  },{locale,theme,size,codes});
  await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
  const card=page.locator('.explorer-card');
  const passport=card.locator('.dp-entry-link'),story=card.locator('.ec-make');
  const credits=card.locator('.city-photo-credits'),summary=credits.locator('summary');
  const pause=card.locator('.exp-photo-line>button');
  await card.waitFor();
  await paint(page);
  const finish=async()=>{await page.close();assert.deepEqual(errors,[]);};
  return {page,card,passport,story,credits,summary,pause,errors,finish};
}

for(const engine of ['chromium','webkit'])test(engine+' · explorer profile',async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());
  await t.test('landscape stays above totals and manual visits have no proof caption or invented date',async()=>{
    const {page,card,passport,story,finish}=await open(browser,{width:390,size:'normal',motion:'no-preference'});
    const photo=card.locator('.exp-landscape');
    const stats=card.locator('.explorer-stats');
    const image=await photo.boundingBox();
    assert.ok(image.y+image.height<=(await stats.boundingBox()).y);
    assert.equal(await card.getByRole('progressbar').getAttribute('aria-valuemax'),'5');
    assert.equal(await card.getByRole('progressbar').getAttribute('aria-valuenow'),'0');
    assert.ok(Math.abs((await passport.boundingBox()).y-(await story.boundingBox()).y)<1);
    const evidence=process.env.DISCOVERY_EVIDENCE;
    if(evidence)await card.screenshot({path:resolve(evidence,engine+'-explorer.png')});
    await passport.press('Enter');
    await page.locator('.dp-cover').press('Enter');
    await page.locator('.dp-seals').waitFor();
    assert.equal(await page.locator('.dp-seals .dp-stamp').count(),4);
    assert.equal(await page.locator('.dp-seals small,.dp-seals time').count(),0);
    if(evidence)await page.locator('.dp-book').screenshot({path:resolve(evidence,engine+'-passport.png'),animations:'disabled'});
    await finish();
  });
  await t.test('one passport and one story entry remain inside a single explorer card',async()=>{
    const {page,card,passport,story,finish}=await open(browser);
    assert.equal(await card.count(),1);
    assert.equal(await page.locator('.profile-top-bar').count(),0);
    assert.equal(await passport.count(),1);assert.equal(await story.count(),1);
    assert.equal(await card.locator('.explorer-stats > div').count(),6);
    await finish();
  });
  await t.test('at 320 px with larger text a named card aligns all six values and labels without splitting words',async()=>{
    const {page,card,finish}=await open(browser,{locale:'sq',theme:'light'});
    for(const locale of ['sq','ro','tr','en']){
      await page.evaluate(lang=>window.chooseLanguage(lang),locale);
      await page.locator('[data-language='+locale+']').waitFor();
      const heading=await card.locator('.explorer-card-head small').innerText();
      assert.ok(heading.trim());
      assert.equal(await page.getByRole('region',{name:heading,exact:true}).count(),1);
      const result=await card.locator('.explorer-stats').evaluate(container=>{
        const spans=[...container.querySelectorAll('span')];
        const splits=spans.flatMap(span=>{
          const r=document.createRange();
          return [...span.textContent.matchAll(/\S+/gu)].filter(m=>{
            r.setStart(span.firstChild,m.index);
            r.setEnd(span.firstChild,m.index+m[0].length);
            return new Set([...r.getClientRects()].map(rect=>Math.round(rect.top))).size>1;
          }).map(m=>m[0]);
        });
        const offsets=spans.map(s=>s.offsetTop-s.previousElementSibling.offsetTop);
        return {splits,offsets,labels:spans.map(s=>s.textContent),height:parseFloat(getComputedStyle(spans[0]).fontSize)};
      });
      assert.deepEqual(result.splits,[]);
      assert.ok(result.height>=14);
      assert.equal(result.labels.length,6);
      for(const row of [result.offsets.slice(0,3),result.offsets.slice(3)]){
        assert.ok(Math.max(...row)-Math.min(...row)<=1,locale+' has misaligned label offsets '+row);
      }
    }
    await finish();
  });
  await t.test('profile initial stays clear of the photo control at phone width',async()=>{
    const {page,finish}=await open(browser);
    const overlap=await page.locator('.profile-photo').evaluate(button=>{
      const initial=button.querySelector('span').getBoundingClientRect();
      const plus=button.querySelector('i').getBoundingClientRect();
      return Math.max(0,initial.right-plus.left)*Math.max(0,initial.bottom-plus.top);
    });
    assert.equal(overlap,0);
    await finish();
  });
  await t.test('opening a long credit list gives it room, and Escape restores its summary',async()=>{
    const {page,card,summary,credits,finish}=await open(browser,{locale:'en',motion:'no-preference',codes:['SGS','FRA','ROU','DEU','JPN']});
    await summary.press('Enter');
    const link=credits.locator('button').first();
    await link.waitFor();
    const width=(await credits.boundingBox()).width;
    assert.ok(width>=(await card.boundingBox()).width*.8,'credit list readable width '+width);
    const targets=await credits.locator('summary,button').evaluateAll(items=>
      items.every(el=>el.offsetWidth>=44&&el.offsetHeight>=44));
    assert.ok(targets,'credit controls have at least 44 × 44 CSS pixels');
    await page.keyboard.press('Tab');
    assert.ok(await link.evaluate(el=>document.activeElement===el));
    assert.ok(await link.evaluate(el=>parseFloat(getComputedStyle(el).outlineWidth)>=2));
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('.city-photo-credits').open);
    assert.ok(await summary.evaluate(el=>document.activeElement===el));
    await finish();
  });
  await t.test('credits freeze the changing photo until closed, respecting explicit pause and reduced motion',async()=>{
    const {page,card,summary,credits,pause,finish}=await open(browser,{motion:'no-preference'});
    const country=card.locator('.exp-photo-line > span').first();
    await page.waitForFunction(()=>window.photoTimers()===1);
    const first=await country.innerText();
    await summary.press('Enter');
    await credits.locator('button').first().waitFor();
    await paint(page);
    await page.evaluate(()=>window.nextPhoto());await paint(page);
    assert.equal(await country.innerText(),first);
    await summary.press('Enter');
    await page.waitForFunction(()=>window.photoTimers()===1);
    await page.evaluate(()=>window.nextPhoto());await paint(page);
    assert.notEqual(await country.innerText(),first);
    await pause.press('Enter');
    await page.waitForFunction(()=>window.photoTimers()===0);
    await summary.press('Enter');await summary.press('Enter');await paint(page);
    assert.equal(await page.evaluate(()=>window.photoTimers()),0);
    await pause.press('Enter');
    await page.waitForFunction(()=>window.photoTimers()===1);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>window.photoTimers()===0);
    assert.equal(await pause.isVisible(),false);
    await finish();
  });
  await t.test('long photo labels do not split words or move the profile during rotation',async()=>{
    const {page,card,finish}=await open(browser,{motion:'no-preference',codes:['TUR','SGS','DOM','FSM','FRA']});
    const country=card.locator('.exp-photo-line > span');
    for(const locale of ['tr','ro','sq','en']){
      await page.evaluate(lang=>window.chooseLanguage(lang),locale);
      await page.locator('[data-language='+locale+']').waitFor();
      await page.waitForFunction(()=>window.photoTimers()===1);
      const positions=[];
      for(let i=0;i<5;i++){
        const {name,top,split}=await country.evaluate(el=>{
          const range=document.createRange();
          const split=[...el.textContent.matchAll(/\S+/gu)].some(word=>{
            range.setStart(el.firstChild,word.index);
            range.setEnd(el.firstChild,word.index+word[0].length);
            return new Set([...range.getClientRects()].map(rect=>Math.round(rect.top))).size>1;
          });
          return {name:el.textContent,top:document.querySelector('.profile-hero').offsetTop,split};
        });
        assert.equal(split,false,name);
        positions.push(top);
        await page.evaluate(()=>window.nextPhoto());
        await page.waitForFunction(old=>document.querySelector('.exp-photo-line > span').textContent!==old,name);
      }
      assert.ok(Math.max(...positions)-Math.min(...positions)<=1,locale+' moved the profile '+positions);
    }
    await finish();
  });
  await t.test('passport and private story preview both return focus on Escape without sharing',async()=>{
    const {page,passport,story,finish}=await open(browser,{locale:'ro'});
    for(const [trigger,selector] of [[passport,'.dp-cover'],[story,'.ec-share']]){
      await trigger.press('Enter');
      await page.locator(selector).waitFor();
      await page.keyboard.press('Escape');
      await page.locator(selector).waitFor({state:'detached'});
      await page.waitForFunction(()=>!document.getElementById('root').inert);
      await paint(page);
      assert.ok(await trigger.evaluate(el=>document.activeElement===el));
    }
    await finish();
  });
  await t.test('the landscape tracks the latest country selection and locale, not unrelated favourite writes',async()=>{
    const {page,card,finish}=await open(browser);
    await page.evaluate(()=>window.favourites(17));
    await page.waitForFunction(()=>document.querySelector('.explorer-stats div:nth-child(5) strong').textContent==='17');
    const country=card.locator('.exp-photo-line > span').first();
    assert.equal(await country.innerText(),'Türkiye');
    await page.evaluate(()=>window.markVisited(['FRA','TUR']));
    await page.waitForFunction(()=>document.querySelector('.exp-photo-line > span').textContent==='Fransa');
    await page.evaluate(()=>window.chooseLanguage('en'));
    await page.waitForFunction(()=>document.querySelector('.exp-photo-line > span').textContent==='France');
    await page.evaluate(()=>window.markVisited([]));
    await country.waitFor({state:'detached'});
    assert.equal(await card.locator('.dp-entry-link').count(),1);
    assert.equal(await card.locator('.ec-make').count(),1);
    await finish();
  });
});
