// Production CommunityScreen and feed parser. The only responses come from this page.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {resolve,basename} from 'node:path';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const fixture={name:'isolated-community',setup(builder){
  builder.onLoad({filter:/\.css$/},async({path})=>{
    const result=await postcss([mobileTextScaling()]).process(readFileSync(path,'utf8'),{from:path});
    return {contents:result.css,loader:'css',resolveDir:resolve(path,'..')};
  });
  builder.onLoad({filter:/\.(webp|jpg|jpeg|png|avif|svg)$/},()=>({
    contents:'<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"></svg>',loader:'dataurl'
  }));
  builder.onResolve({filter:/^\.\/api$/},args=>{
    if(['community.ts','communityTranslation.ts'].includes(basename(args.importer)))return {path:'api',namespace:'mock'};
  });
  builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
    export class ApiError extends Error {}
    export function requestJson(path,{body,signal}) {
      if(path==='/api/country-community/translate') return Promise.resolve({
        targetLanguage:body.targetLanguage,translations:body.items.map(item=>({...item,translation:item.text}))
      });
      if(new URL(path,location.origin).pathname!=='/api/country-community/feed'){
        window.unexpected.push(path);throw Error('Unexpected endpoint');
      }
      // A transport may still resolve after the component has called abort().
      return new Promise((resolve,reject)=>window.calls.push({path,signal,resolve,reject}));
    }
  `}));
}};
const {outputFiles}=await build({
  bundle:true,write:false,outdir:'.',jsx:'automatic',minify:true,
  loader:{'.woff2':'dataurl','.mp4':'empty'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':'{}'},plugins:[fixture],
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {I18nProvider} from './src/lib/i18n';
    import './src/index.css';
    import './src/App.css';
    import './src/fonts.css';
    import './src/editorial.css';
    import './src/merged-functional.css';
    import './src/unified.css';
    import './src/reference-theme.css';
    import {CommunityScreen} from './src/screens/CommunityScreen';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/text-size.css';
    import './src/interaction-motion.css';
    const noop=()=>{};
    function Fixture(){
      const [props,setProps]=useState(window.initial);
      window.change=patch=>setProps(old=>({...old,...patch}));
      return <div className="app-shell editorial-app shared-shell view-community">
        <main className="app-content"><CommunityScreen accessToken="" user={null}
          onOpenAccount={noop} onNotice={noop} onNavigate={noop} onSearchDestination={noop} {...props}/>
        </main>
      </div>;
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});

const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
async function open(t,browser,{online,theme='dark',initialCountryCode=''}={}){
  const page=await browser.newPage({viewport:{width:320,height:650},locale:'tr-TR',reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  t.after(async()=>{
    errors.push(...await page.evaluate(()=>window.unexpected||[]));
    await page.close();
    assert.deepEqual(errors,[]);
  });
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.href==='https://feed.invalid/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'});
    if(url.origin==='https://feed.invalid' && /^\/flags\/(tr|jp|id)\.svg$/.test(url.pathname))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"></svg>'});
    errors.push('unexpected request '+url.pathname);return route.abort();
  });
  await page.goto('https://feed.invalid/');
  await page.evaluate(({online,theme,initialCountryCode})=>{
    window.calls=[];window.unexpected=[];window.initial={online,initialCountryCode};
    localStorage.setItem('l2t-language-v1','tr');
    document.documentElement.dataset.theme=theme;
    window.network=value=>{
      Object.defineProperty(navigator,'onLine',{get:()=>value,configurable:true});
      if(window.change)window.change({online:value});
      window.dispatchEvent(new Event(value?'online':'offline'));
    };
    window.network(online??true);
  },{online,theme,initialCountryCode});
  await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
  await page.locator('#community-panel-feed').waitFor();
  await paint(page);
  const calls=()=>page.evaluate(()=>window.calls.map(item=>item.path));
  const waitForCalls=count=>page.waitForFunction(n=>window.calls.length>=n,count);
  const waitForAbort=async index=>{
    // The status renders before React runs the old effect's passive cleanup.
    await page.waitForFunction(i=>window.calls[i].signal.aborted,index,{timeout:1600});
  };
  const network=async value=>{await page.evaluate(v=>window.network(v),value);await paint(page);};
  const reply=async(index,title,nextOffset=null)=>{
    await page.evaluate(({index,title,nextOffset})=>{
      const call=window.calls[index];
      if(!title){call.reject(Error('Simulated drop'));return;}
      call.resolve({data:[{id:'row-'+index,title,countryCode:'TR',body:'Ulaşım önerisi',username:'örnek',createdAt:'2026-12-20T08:30:00Z'}],nextOffset});
    },{index,title,nextOffset});
    await paint(page);
  };
  const offline=page.locator('.community-connection[role="status"]');
  const error=page.locator('.community-native-error');
  const titles=page.locator('.community-question-open h3');
  return {page,calls,waitForCalls,waitForAbort,network,reply,offline,error,titles};
}

for(const engine of ['chromium','webkit'])test(engine+' community connectivity',async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());

  await t.test('offline entry sends no feed read or retry and duplicate reconnects fetch one first page',async t=>{
    const {page,calls,waitForCalls,network,reply,offline,error,titles}=await open(t,browser,{online:false});
    assert.deepEqual(await calls(),[]);
    await offline.waitFor();
    assert.ok((await offline.innerText()).trim());
    assert.ok(await offline.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'status overflows on a small phone');
    assert.equal(await page.locator('#community-panel-feed .cs-empty').count(),0);
    assert.equal(await error.count(),0);
    assert.equal(await page.locator('.community-native-loading').count(),0);
    await network(true);await network(true);await waitForCalls(1);
    await reply(0,'İlk paylaşım');await titles.waitFor();
    assert.deepEqual(await calls(),['/api/country-community/feed']);
    assert.equal(await titles.innerText(),'İlk paylaşım');
    assert.equal(await offline.count(),0);
  });

  await t.test('disconnect cancels a pending search and keeps the previous row, country and query until the fresh read',async t=>{
    const {page,calls,waitForCalls,waitForAbort,network,reply,offline,error,titles}=await open(t,browser,{online:true,initialCountryCode:'TR'});
    await waitForCalls(1);await reply(0,'Vapur önerisi');await titles.waitFor();
    await page.locator('.cs-search-entry').click();
    const input=page.locator('#community-search-input');
    await input.fill('vapur');
    await waitForCalls(2);
    const expected='/api/country-community/feed?countries=TR&search=vapur';
    assert.deepEqual(await calls(),['/api/country-community/feed?countries=TR',expected]);
    await network(false);
    await waitForAbort(1);
    await offline.waitFor();
    assert.equal(await titles.innerText(),'Vapur önerisi');
    assert.equal(await error.count(),0);
    await network(true);await network(true);await waitForCalls(3);
    assert.equal(await titles.innerText(),'Vapur önerisi');
    await reply(2,'Vapur seferleri');await titles.filter({hasText:'Vapur seferleri'}).waitFor();
    await reply(1,'Vapur eski yanıt');
    assert.equal(await input.inputValue(),'vapur');
    assert.ok(await page.locator('#community-selected-country').isVisible());
    assert.equal(await titles.innerText(),'Vapur seferleri');
    assert.equal(await offline.count(),0);
    assert.equal(await error.count(),0);
    assert.deepEqual(await calls(),['/api/country-community/feed?countries=TR',expected,expected]);
  });

  await t.test('offline typing filters retained posts locally and only the latest query is read on reconnect',async t=>{
    const {page,calls,waitForCalls,network,reply,offline,titles}=await open(t,browser,{online:true,theme:'light'});
    await waitForCalls(1);await reply(0,'Ada vapuru');await titles.waitFor();
    await network(false);await offline.waitFor();
    await page.locator('.cs-search-entry').click();
    const input=page.locator('#community-search-input');
    await input.fill('orman');
    await titles.waitFor({state:'detached'});
    await input.fill('vapur');
    await titles.waitFor();
    // Let the 220 ms network debounce expire without reconnecting.
    await page.waitForTimeout(300);
    assert.deepEqual(await calls(),['/api/country-community/feed']);
    assert.equal(await titles.innerText(),'Ada vapuru');
    await network(true);await waitForCalls(2);
    await reply(1,'Ada vapuru saatleri');await titles.filter({hasText:'Ada vapuru saatleri'}).waitFor();
    assert.equal(await titles.innerText(),'Ada vapuru saatleri');
    assert.deepEqual(await calls(),['/api/country-community/feed','/api/country-community/feed?search=vapur']);
  });

  await t.test('a late next page cannot append offline and reconnect starts at offset zero',async t=>{
    const {page,calls,waitForCalls,waitForAbort,network,reply,offline,titles}=await open(t,browser,{online:true});
    await waitForCalls(1);await reply(0,'İlk sayfa',20);await titles.waitFor();
    const more=page.getByRole('button',{name:'Daha fazla paylaşım yükle'});
    await more.click();await waitForCalls(2);
    await network(false);await offline.waitFor();
    assert.equal(await more.count(),0);
    await waitForAbort(1);
    await reply(1,'Eski sonraki sayfa');
    assert.deepEqual(await titles.allTextContents(),['İlk sayfa']);
    await network(true);await waitForCalls(3);
    await reply(2,'Yeni ilk sayfa');await titles.filter({hasText:'Yeni ilk sayfa'}).waitFor();
    assert.deepEqual(await titles.allTextContents(),['Yeni ilk sayfa']);
    assert.deepEqual(await calls(),['/api/country-community/feed','/api/country-community/feed?offset=20','/api/country-community/feed']);
  });

  await t.test('without an explicit online prop an ordinary failure still has a working keyboard retry',async t=>{
    const {calls,waitForCalls,reply,offline,error,titles}=await open(t,browser,{theme:'light'});
    await waitForCalls(1);await reply(0,null);
    const retry=error.getByRole('button',{name:'Tekrar dene'});
    await retry.waitFor();
    assert.equal(await offline.count(),0);
    await retry.press('Enter');await waitForCalls(2);
    await reply(1,'Tekrar yüklendi');await titles.waitFor();
    assert.equal(await titles.innerText(),'Tekrar yüklendi');
    assert.equal(await error.count(),0);
    assert.deepEqual(await calls(),['/api/country-community/feed','/api/country-community/feed']);
  });
});
