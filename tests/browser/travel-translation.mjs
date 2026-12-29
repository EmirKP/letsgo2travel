// Real translation screen and language settings. Native pack status and storage are in-memory fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://translation.invalid';
const {outputFiles}=await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin})},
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
    import {TravelTranslation} from './src/components/TravelTranslation';
    import {initializeAndroidDeviceStorage} from './src/lib/androidDeviceStorage';
    import {readSavedTranslationState} from './src/lib/savedTranslations';
    window.readCards=readSavedTranslationState;
    function Fixture(){
      const {locale,setLocale}=useI18n();
      const [owner,setOwner]=useState('guest');
      window.changeLocale=setLocale;
      window.changeOwner=setOwner;
      return <div className="app-shell editorial-app shared-shell view-companion" data-owner={owner} data-language={locale}>
        <main className="app-content"><div className="screen"><div className="travel-assistant" key={owner}>
          <TravelTranslation destinationCountry="FR" onPhrases={()=>{}}/>
        </div></div></main>
      </div>
    }
    initializeAndroidDeviceStorage().then(()=>createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>));
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));

async function open(browser,{locale='en',width=320,height=640,theme='dark',state={},platform='android',status='installed',context}={}){
  const page=context ? await context.newPage() : await browser.newPage({locale,viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4300);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin){
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
      const asset=assets.get(url.pathname);
      if(asset)return route.fulfill({body:Buffer.from(asset.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':'image/webp'});
    }
    errors.push('unexpected '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(({locale,theme,state,platform,status})=>{
    localStorage.setItem('l2t-language-v1',locale);
    document.documentElement.dataset.theme=theme;
    for(const [key,value] of Object.entries(state))localStorage.setItem(key,value);
    window.statusMode=status;
    window.requests=[];
    window.writes=0;
    window.Capacitor={
      getPlatform:()=>platform,isNativePlatform:()=>platform!=='web',
      Plugins:{
        AndroidDeviceStorage:{
          load:async({legacy})=>({locale:null,translations:null,releaseSeen:null,onboarding:null,...legacy}),
          write:async({key})=>{
            if(key!=='translations')return;
            window.writes++;
            if(window.writeBlocked)throw Error('unavailable');
            if(window.delayWrite)await new Promise(yes=>{window.releaseWrite=yes});
          }
        },
        OfflineTranslation:{
          status:async({source,target})=>{window.requests.push('status:'+source+':'+target);return {status:window.statusMode}},
          prepare:async()=>{window.requests.push('prepare');if(!navigator.onLine||window.failPrepare)throw Error('offline');window.statusMode='installed'},
          translate:async({text})=>{
            window.requests.push('translate');
            if(window.delayTranslate)await new Promise(yes=>{window.releaseTranslation=yes});
            if(window.failTranslate)throw Error('pack missing');
            return {text:'Example · '+text};
          }
        }
      }
    };
  },{locale,theme,state,platform,status});
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  const form=page.locator('.ta-translation');
  const input=form.locator('.ta-translation-editor textarea');
  const pair=form.locator('.ta-field-pair select');
  const editor=form.locator('.ta-translation-editor');
  const cards=form.locator('.ta-translation-saved article');
  const result=editor.locator('article');
  const notice=form.locator('.ta-translation-notice');
  const language=async locale=>{
    assert.ok(await page.evaluate(lang=>window.changeLocale(lang),locale));
    await page.waitForFunction(lang=>document.querySelector('.view-companion').dataset.language===lang,locale);
  };
  const button=name=>page.getByRole('button',{name,exact:true});
  const finish=async()=>{assert.deepEqual(errors,[]);await page.close()};
  await input.waitFor();
  return {page,form,input,pair,editor,cards,result,notice,language,button,finish};
}

const sample={source:'en',target:'fr',text:'Which gate?',translation:'Quelle porte ?',id:'sample-card-1',savedAt:'2023-01-01'};
const saved=(...cards)=>({'l2t:saved-translations:v1':JSON.stringify(cards)});
for(const engine of ['chromium','webkit'])test(engine+' · translation cards and pack availability',async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());
  await t.test('a result stays on the device when switching app language offline',async()=>{
    const {page,input,result,language,button,finish}=await open(browser);
    await input.fill('Station');
    await button('Translate on device').click();
    await result.waitFor();
    await page.context().setOffline(true);
    for(const lang of ['tr','sq','ro','en']){
      await language(lang);
      assert.equal(await input.inputValue(),'Station');
      assert.equal(await result.count(),1,'the same pair should not lose its output on a locale change');
      assert.equal(await result.locator('p').textContent(),'Example · Station');
    }
    assert.deepEqual(await page.evaluate(()=>window.requests),['status:en:fr','translate']);
    assert.equal(await page.evaluate(()=>window.writes),0);
    await finish();
  });
  await t.test('an installed pair can translate, save, reopen and show a card while fully offline',async()=>{
    const {page,input,cards,button,result,finish}=await open(browser,{theme:'light'});
    await page.context().setOffline(true);
    await page.waitForFunction(()=>!navigator.onLine);
    await input.fill('Bus station');
    await button('Translate on device').click();
    await button('Save on device').click();
    await cards.first().waitFor();
    await page.evaluate(()=>window.changeOwner('alpha'));
    await page.locator('[data-owner="alpha"]').waitFor();
    await button('Use again').click();
    assert.equal(await input.inputValue(),'Bus station');
    assert.equal(await result.locator('p').textContent(),'Example · Bus station');
    await button('Show large').press('Enter');
    assert.equal(await page.getByRole('dialog').locator('.ta-translation-display').textContent(),'Example · Bus station');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.activeElement?.textContent==='Show large');
    assert.deepEqual(await page.evaluate(()=>window.requests.filter(call=>!call.startsWith('status:'))),['translate']);
    assert.equal(await page.evaluate(()=>window.writes),1);
    await finish();
  });
  await t.test('only committed cards outlive a user switch and notices follow the current language',async()=>{
    const {page,input,notice,cards,button,language,finish}=await open(browser);
    await input.fill('Station');
    await button('Translate on device').click();
    await button('Save on device').click();
    await cards.first().waitFor();
    await language('ro');
    assert.equal(await notice.textContent(),'Traducere salvată pe acest dispozitiv.');
    await input.fill('Private draft');
    assert.equal(await notice.count(),0,'a previous success should not suggest a new draft is saved');
    await page.evaluate(()=>window.changeOwner('alpha'));
    await page.locator('[data-owner="alpha"]').waitFor();
    assert.equal(await input.inputValue(),'');
    assert.equal(await cards.count(),1);
    assert.match(await cards.first().textContent(),/Example · Station/);
    assert.equal(await page.evaluate(()=>window.writes),1);
    await finish();
  });
  await t.test('losing connectivity disables downloads but leaves saved results usable',async()=>{
    const {page,input,button,result,finish}=await open(browser,{state:saved(sample),status:'supported'});
    await button('Use again').click();
    const download=button('Download language packs');
    await download.waitFor();
    await page.context().setOffline(true);
    await page.waitForFunction(()=>!navigator.onLine);
    await page.getByText('Connect to the internet to download language packs.',{exact:false}).waitFor();
    assert.ok(await download.isDisabled(),'an offline download must not invoke the native provider');
    assert.equal(await page.evaluate(()=>window.requests.includes('prepare')),false);
    assert.equal(await input.inputValue(),sample.text);
    assert.equal(await result.locator('p').textContent(),sample.translation);
    await page.context().setOffline(false);
    await page.waitForFunction(()=>navigator.onLine);
    await page.evaluate(()=>{window.failPrepare=true});
    await download.click();
    await page.getByRole('alert').waitFor();
    assert.equal(await result.count(),1,'a failed pack download must not erase a reused card');
    await page.evaluate(()=>{window.failPrepare=false});
    await download.click();
    await button('Translate on device').waitFor();
    assert.equal(await result.count(),1);
    assert.equal(await page.evaluate(()=>window.requests.filter(x=>x==='prepare').length),2);
    await finish();
  });
  await t.test('pack preparation failures preserve the exact saved result and successful retry keeps it available',async()=>{
    const {page,button,result,finish}=await open(browser,{state:saved(sample),status:'supported'});
    await button('Use again').click();
    await page.evaluate(()=>{window.failPrepare=true});
    await button('Download language packs').click();
    await page.getByRole('alert').waitFor();
    assert.equal(await result.count(),1);
    assert.equal(await result.locator('p').textContent(),sample.translation);
    await page.evaluate(()=>{window.failPrepare=false});
    await button('Download language packs').click();
    await button('Download language packs').waitFor({state:'hidden'});
    assert.equal(await result.locator('p').textContent(),sample.translation);
    assert.ok(!await page.evaluate(()=>window.requests.includes('translate')));
    await finish();
  });
  await t.test('a pending device save cannot submit twice or label a new draft as saved',async()=>{
    const {page,input,cards,button,notice,finish}=await open(browser);
    await page.evaluate(()=>{window.delayWrite=true});
    await input.fill('Tickets');
    await button('Translate on device').click();
    await button('Save on device').click();
    await page.waitForFunction(()=>window.releaseWrite);
    assert.ok(await button('Save on device').isDisabled());
    await input.fill('Next draft');
    await page.evaluate(()=>window.releaseWrite());
    await cards.first().waitFor();
    assert.equal(await notice.count(),0);
    assert.equal(await page.evaluate(()=>window.writes),1);
    assert.equal(await input.inputValue(),'Next draft');
    await finish();
  });
  await t.test('a reset confirmation cannot delete cards recovered in another window',async()=>{
    const context=await browser.newContext({locale:'en',viewport:{width:320,height:640},reducedMotion:'reduce',serviceWorkers:'block'});
    try{
      const first=await open(browser,{context,platform:'ios',state:saved(sample,{id:'bad'})});
      const second=await open(browser,{context,platform:'ios'});
      await first.input.fill('Keep this draft');
      await first.button('Reset translation cards').click();
      const staleReset=first.button('Yes, delete saved translations');
      await staleReset.waitFor();
      await second.button('Reset translation cards').click();
      await second.button('Yes, delete saved translations').click();
      await second.cards.first().waitFor({state:'hidden'});
      await second.input.fill('New question');
      await second.button('Translate on device').click();
      await second.button('Save on device').click();
      await second.cards.first().waitFor();
      if(await staleReset.isVisible())await staleReset.click();
      const texts=await second.page.evaluate(()=>window.readCards().items.map(item=>item.text));
      assert.deepEqual(texts,['New question'],'the old reset prompt must not delete newly saved data');
      await first.cards.first().waitFor();
      assert.match(await first.cards.first().textContent(),/New question/);
      assert.equal(await first.input.inputValue(),'Keep this draft');
      assert.equal(await staleReset.count(),0);
      await first.finish();
      await second.finish();
    }finally{await context.close()}
  });
  await t.test('a delayed Android write and a late translation never overwrite the next account draft',async()=>{
    const {page,input,button,result,cards,notice,finish}=await open(browser);
    await page.evaluate(()=>{window.delayWrite=true});
    await input.fill('Committed');
    await button('Translate on device').click();
    await button('Save on device').click();
    await page.waitForFunction(()=>window.releaseWrite);
    await page.evaluate(()=>window.changeOwner('alpha'));
    await page.locator('[data-owner="alpha"]').waitFor();
    assert.equal(await input.inputValue(),'');
    await input.fill('Second draft');
    await page.evaluate(()=>window.releaseWrite());
    await cards.first().waitFor();
    assert.match(await cards.first().textContent(),/Committed/);
    assert.equal(await input.inputValue(),'Second draft');
    assert.equal(await notice.count(),0);
    await page.evaluate(()=>{window.delayTranslate=true});
    await button('Translate on device').click();
    await page.waitForFunction(()=>window.releaseTranslation);
    await page.evaluate(()=>window.changeOwner('beta'));
    await page.locator('[data-owner="beta"]').waitFor();
    await input.fill('Third draft');
    await page.evaluate(()=>window.releaseTranslation());
    assert.equal(await input.inputValue(),'Third draft');
    assert.equal(await result.count(),0);
    assert.equal(await cards.count(),1);
    await finish();
  });
  await t.test('same-language selection gives a direct hint without requesting native support',async()=>{
    const {page,input,pair,editor,button,finish}=await open(browser);
    await input.fill('Bus');
    await pair.nth(1).selectOption('en');
    assert.match(await editor.getByRole('status').textContent(),/Choose two different languages/);
    assert.ok(await button('Translate on device').isDisabled());
    assert.ok(!await page.evaluate(()=>window.requests.includes('status:en:en')));
    await pair.nth(1).selectOption('de');
    assert.equal(await input.inputValue(),'Bus');
    await button('Translate on device').click();
    assert.equal(await editor.locator('article p').textContent(),'Example · Bus');
    await finish();
  });
  await t.test('delete confirmations keep focus on the correct keyboard controls',async()=>{
    const {page,button,cards,finish}=await open(browser,{state:saved(sample)});
    await button('Delete').press('Enter');
    await button('Cancel').waitFor();
    assert.ok(await button('Cancel').evaluate(el=>el===document.activeElement));
    await button('Cancel').press('Enter');
    assert.ok(await button('Delete').evaluate(el=>el===document.activeElement));
    await button('Delete').press('Enter');
    await page.evaluate(()=>{window.writeBlocked=true});
    await button('Yes, delete').press('Enter');
    await page.locator('.ta-translation-confirm [role="alert"]').waitFor();
    assert.ok(await button('Cancel').evaluate(el=>el===document.activeElement));
    assert.equal(await cards.count(),1);
    await page.evaluate(()=>{window.writeBlocked=false});
    await button('Yes, delete').press('Enter');
    await cards.first().waitFor({state:'hidden'});
    assert.ok(await page.locator('.ta-translation-saved h3').evaluate(el=>el===document.activeElement));
    await finish();
  });
  await t.test('a failed reset stays in the dialog and a successful retry returns to the saved heading',async()=>{
    const {page,button,input,cards,finish}=await open(browser,{state:saved(sample,{id:'incomplete'})});
    await input.fill('Keep this draft');
    await button('Reset translation cards').press('Enter');
    await page.evaluate(()=>{window.writeBlocked=true});
    const confirm=button('Yes, delete saved translations');
    await confirm.press('Enter');
    await page.getByRole('dialog').getByRole('alert').waitFor();
    assert.equal(await cards.count(),1);
    await page.evaluate(()=>{window.writeBlocked=false});
    await confirm.press('Enter');
    await confirm.waitFor({state:'hidden'});
    assert.equal(await cards.count(),0);
    assert.equal(await input.inputValue(),'Keep this draft');
    assert.ok(await page.locator('.ta-translation-saved h3').evaluate(el=>el===document.activeElement));
    await finish();
  });
  await t.test('a blocked native write gives an accessible error and safely retries',async()=>{
    const {page,input,button,notice,cards,finish}=await open(browser,{state:saved(sample)});
    await page.evaluate(()=>{window.writeBlocked=true});
    await input.fill('Train');
    await button('Translate on device').click();
    await button('Save on device').click();
    await notice.waitFor();
    assert.equal(await notice.getAttribute('role'),'alert');
    assert.equal(await cards.count(),1);
    await page.evaluate(()=>{window.writeBlocked=false});
    await button('Save on device').click();
    await cards.nth(1).waitFor();
    assert.equal(await notice.getAttribute('role'),'status');
    assert.equal(await cards.count(),2);
    await finish();
  });
});
