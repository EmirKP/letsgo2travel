// Isolated real passport UI with bundled local flags. No account, trip or advisory service.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://preferences.invalid';
const {outputFiles}=await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin})},
  plugins:[{name:'fixtures',setup(api){
    api.onResolve({filter:/^\.\.\/lib\/(activeTripContext|countryIntelligence)$/},args=>{
      if(args.importer.endsWith('PassportScreen.tsx'))return {path:args.path,namespace:'fixture'};
    });
    api.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
      export function useActiveTripContext(){return null}
      export function useAdvisories(){return []}
    `}));
  }}],
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {I18nProvider} from './src/lib/i18n';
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
    import {PassportScreen} from './src/screens/PassportScreen';
    import {readPassportPreference,savePassportPreference} from './src/lib/passportPreference';
    import {usePassportPreference} from './src/hooks/usePassportPreference';
    window.saved=readPassportPreference;
    window.save=savePassportPreference;
    function Fixture(){
      const [owner,changeOwner]=useState(null);
      const preference=usePassportPreference(owner);
      window.changeOwner=changeOwner;
      return <div className="app-shell editorial-app shared-shell view-passport" data-owner={owner||'guest'} data-choice={preference.country+':'+preference.type}>
        <main className="app-content"><div key={owner?'user-'+owner:'guest'}>
          <PassportScreen ownerId={owner} onOpenCountryNews={()=>{}}/>
        </div></main>
      </div>
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));

async function open(browser,{locale='en',width=320,height=640,theme='dark',state={},context}={}){
  const page=context ? await context.newPage() : await browser.newPage({locale,viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4300);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin){
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
      if(/^\/flags\/[a-z]{2}\.svg$/.test(url.pathname))return route.fulfill({path:resolve('mobile/public'+url.pathname),contentType:'image/svg+xml'});
      const asset=assets.get(url.pathname);
      if(asset)return route.fulfill({body:Buffer.from(asset.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':'image/webp'});
    }
    errors.push('unexpected '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(({locale,theme,state})=>{
    localStorage.setItem('l2t-language-v1',locale);
    document.documentElement.dataset.theme=theme;
    for(const [key,value] of Object.entries(state))localStorage.setItem(key,value);
    const original=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(window.writeBlocked&&key.startsWith('l2t:passport'))throw new DOMException('quota','QuotaExceededError');
      return original.call(this,key,value);
    };
  },{locale,theme,state});
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  const root=page.locator('.view-passport');
  const trigger=page.locator('.passport-selection .country-picker-trigger');
  const type=page.locator('.passport-selection select');
  const compact=page.locator('.passport-compact-context');
  const edit=compact.locator('button');
  const switchTo=async owner=>{
    await page.evaluate(id=>window.changeOwner(id),owner);
    await page.waitForFunction(id=>document.querySelector('.view-passport')?.dataset.owner===(id||'guest'),owner);
    return root.getAttribute('data-choice');
  };
  const choose=async code=>{
    await trigger.press('Enter');
    const search=page.locator('.country-picker-search input');
    await search.fill(code);
    await search.press('Enter');
    await search.waitFor({state:'hidden'});
  };
  const finish=async()=>{
    assert.deepEqual(errors,[]);
    await page.close();
  };
  await root.waitFor();
  return {page,root,trigger,type,compact,edit,switchTo,choose,finish};
}

const legacy={'l2t:passport-country':'TR','l2t:passport-type':'special'};
for(const engine of ['chromium','webkit'])test(engine+' · local passport preferences',async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());
  await t.test('guest and two accounts do not share choices',async()=>{
    const {page,root,switchTo,choose,type,compact,edit,finish}=await open(browser,{state:legacy});
    assert.equal(await root.getAttribute('data-choice'),'TR:special');
    assert.equal(await switchTo('alpha'),':','an anonymous passport must not become an account preference');
    await choose('DE');
    await type.selectOption('ordinary');
    await compact.waitFor();
    assert.equal(await root.getAttribute('data-choice'),'DE:ordinary');
    assert.equal(await switchTo('beta'),':');
    await choose('AL');
    await type.selectOption('service');
    await compact.waitFor();
    assert.equal(await switchTo('alpha'),'DE:ordinary');
    assert.match(await compact.textContent(),/Germany/);
    await page.evaluate(()=>window.save('US','ordinary','beta'));
    assert.equal(await root.getAttribute('data-choice'),'DE:ordinary');
    await edit.press('Enter');
    await page.getByRole('button',{name:'Clear passport preference'}).press('Enter');
    assert.equal(await root.getAttribute('data-choice'),':');
    assert.equal(await switchTo(null),'TR:special');
    assert.equal(await switchTo('beta'),'US:ordinary');
    assert.equal(await switchTo('alpha'),':');
    await finish();
  });
  await t.test('a second tab refreshes only its own pair and reopening retains the right choice',async()=>{
    const context=await browser.newContext({locale:'en',viewport:{width:320,height:640},reducedMotion:'reduce',serviceWorkers:'block'});
    try {
      const first=await open(browser,{context,state:legacy});
      const second=await open(browser,{context});
      assert.equal(await first.switchTo('alpha'),':');
      await second.page.evaluate(()=>window.save('DE','ordinary','alpha'));
      await first.page.waitForFunction(()=>document.querySelector('.view-passport').dataset.choice==='DE:ordinary');
      assert.match(await first.compact.textContent(),/Germany/);
      assert.equal(await second.root.getAttribute('data-choice'),'TR:special');
      await first.page.evaluate(()=>window.save('AL','service','beta'));
      await first.finish();
      await second.finish();
      const next=await open(browser,{context});
      assert.equal(await next.root.getAttribute('data-choice'),'TR:special');
      assert.equal(await next.switchTo('alpha'),'DE:ordinary');
      assert.equal(await next.switchTo('beta'),'AL:service');
      await next.finish();
    } finally {await context.close();}
  });
  await t.test('a failed edit cannot be retried under a different identity',async()=>{
    const {page,edit,root,switchTo,type,finish}=await open(browser,{state:legacy});
    await page.evaluate(()=>window.save('AL','ordinary','alpha'));
    assert.equal(await switchTo('alpha'),'AL:ordinary');
    await edit.press('Enter');
    await page.evaluate(()=>{window.writeBlocked=true});
    await type.selectOption('service');
    await page.getByRole('alert').waitFor();
    assert.equal(await root.getAttribute('data-choice'),'AL:ordinary');
    assert.equal(await switchTo('beta'),':');
    assert.equal(await type.inputValue(),'');
    assert.equal(await page.getByRole('button',{name:'Retry'}).count(),0);
    assert.equal(await page.getByRole('alert').count(),0);
    assert.equal(await switchTo('alpha'),'AL:ordinary');
    assert.equal(await switchTo(null),'TR:special');
    await finish();
  });
  await t.test('failed clear retries the removal and does not restore a legacy choice',async()=>{
    const {page,root,edit,type,finish}=await open(browser,{state:legacy});
    await edit.press('Enter');
    await page.evaluate(()=>{window.writeBlocked=true});
    await page.getByRole('button',{name:'Clear passport preference'}).press('Enter');
    await page.getByRole('alert').waitFor();
    assert.equal(await root.getAttribute('data-choice'),'TR:special');
    await page.evaluate(()=>{window.writeBlocked=false});
    await page.getByRole('button',{name:'Retry',exact:true}).press('Enter');
    assert.equal(await root.getAttribute('data-choice'),':');
    assert.equal(await type.inputValue(),'');
    assert.deepEqual(await page.evaluate(()=>window.saved()),{country:'',type:''});
    await finish();
  });
  await t.test('keyboard focus follows Change, Cancel and Clear',async()=>{
    const {page,trigger,edit,type,finish}=await open(browser,{state:legacy});
    await edit.press('Enter');
    await trigger.waitFor();
    assert.ok(await trigger.evaluate(el=>document.activeElement===el),'issuer trigger should receive focus after opening the editor');
    await page.getByRole('button',{name:'Cancel',exact:true}).press('Enter');
    await edit.waitFor();
    assert.ok(await edit.evaluate(el=>document.activeElement===el));
    await edit.press('Enter');
    await page.getByRole('button',{name:'Clear passport preference'}).press('Enter');
    assert.equal(await type.inputValue(),'');
    assert.ok(await trigger.evaluate(el=>document.activeElement===el));
    await finish();
  });
  await t.test('a failed save keeps the old pair and can be retried without changing a selection',async()=>{
    const {page,trigger,edit,type,root,finish}=await open(browser,{state:legacy});
    await edit.press('Enter');
    await page.evaluate(()=>{window.writeBlocked=true});
    await type.selectOption('ordinary');
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').textContent(),/previous choice is still in use/i);
    assert.equal(await root.getAttribute('data-choice'),'TR:special');
    assert.equal(await type.inputValue(),'ordinary');
    assert.match(await trigger.textContent(),/T(ü|u)rk/);
    const retry=page.getByRole('button',{name:'Retry',exact:true});
    assert.equal(await retry.count(),1,'selecting an unchanged option cannot fire another change');
    await page.evaluate(()=>{window.writeBlocked=false});
    await retry.press('Enter');
    await edit.waitFor();
    assert.equal(await root.getAttribute('data-choice'),'TR:ordinary');
    await finish();
  });
  await t.test('a first choice can be retried in every language without implying a previous passport',async()=>{
    for(const [locale,retryLabel] of Object.entries({tr:'Tekrar dene',en:'Retry',ro:'Reîncearcă',sq:'Provo sërish'})){
      const {page,root,choose,type,compact,finish}=await open(browser,{locale,theme:locale==='en'||locale==='sq'?'light':'dark'});
      await page.evaluate(()=>{window.writeBlocked=true;document.documentElement.dataset.textSize='large'});
      await choose('VC');
      await type.selectOption('ordinary');
      await page.getByRole('alert').waitFor();
      assert.equal(await root.getAttribute('data-choice'),':');
      const retry=page.getByRole('button',{name:retryLabel,exact:true});
      await retry.waitFor();
      const card=page.locator('.passport-overview-card');
      assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.ok(await retry.evaluate(el=>el.offsetHeight>=44));
      await page.evaluate(()=>{window.writeBlocked=false});
      await retry.press('Enter');
      await compact.waitFor();
      assert.equal(await root.getAttribute('data-choice'),'VC:ordinary');
      assert.ok(await compact.locator('h2').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await finish();
    }
  });
});
