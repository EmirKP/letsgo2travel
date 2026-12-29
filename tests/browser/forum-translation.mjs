// A real forum card and queue, with synthetic responses. Never use the translation endpoint.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {resolve,basename} from 'node:path';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const fixture={name:'isolated',setup(builder){
  builder.onLoad({filter:/\.css$/},async({path})=>{
    const result=await postcss([mobileTextScaling()]).process(readFileSync(path,'utf8'),{from:path});
    return {contents:result.css,loader:'css',resolveDir:resolve(path,'..')};
  });
  builder.onResolve({filter:/^\.\/api$/},args=>{
    if(basename(args.importer)==='communityTranslation.ts')return {path:'api',namespace:'mock'};
  });
  builder.onLoad({filter:/.*/,namespace:'mock'},()=>({
    contents:`
      export class ApiError extends Error {}
      export function requestJson(path,{body,signal}) {
        if(path!=='/api/country-community/translate') throw Error('Unexpected path');
        const {items,targetLanguage}=body;
        return new Promise((resolve,reject)=>window.calls.push({
          signal,items,targetLanguage,reject,
          complete:prefix=>resolve({targetLanguage,translations:items.map(item=>({
            id:item.id,translation:prefix+item.text,...(item.title?{title:prefix+item.title}:{})
          }))})
        }));
      }
    `
  }));
}};
const {outputFiles}=await build({
  bundle:true,write:false,outdir:'.',jsx:'automatic',minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':'{}'},plugins:[fixture],
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {I18nProvider,useI18n} from './src/lib/i18n';
    import './src/index.css';
    import './src/App.css';
    import './src/fonts.css';
    import './src/editorial.css';
    import './src/merged-functional.css';
    import './src/unified.css';
    import './src/reference-theme.css';
    import './src/screens/reference-community-profile.css';
    import './src/screens/reference-community.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/text-size.css';
    import './src/interaction-motion.css';
    import {ForumTranslation} from './src/components/ForumTranslation';

    function Fixture(){
      const {locale,setLocale,copy}=useI18n();
      const [options,setOptions]=useState({
        title:'İstanbul’da gün batımı nereden izlenir?',
        text:'Boğaz manzarası için hangi iskeleyi önerirsiniz?',
        accessToken:'fixture-a',mounted:true
      });
      const {mounted,...props}=options;
      window.changeLocale=setLocale;
      window.update=patch=>setOptions(previous=>({...previous,...patch}));
      return <div className="app-shell editorial-app shared-shell view-community" data-language={locale}>
        <main className="app-content"><div className="screen community-social"><div className="cs-posts"><article>
          {mounted && <ForumTranslation {...props}>{(text,title)=>
            <button type="button" className="community-question-open" aria-haspopup="dialog" onClick={()=>window.opened++}
              aria-label={copy('Soruyu aç: '+title,'Open question: '+title,'Hap pyetjen: '+title)}>
              <h3>{title}</h3><p>{text}</p>
            </button>
          }</ForumTranslation>}
          <footer><button className="cs-post-answers">3</button></footer>
        </article></div></div></main>
      </div>
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});

const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
async function open(browser,{locale='en',online=true,reconnectBeforeListener=false}={}){
  const page=await browser.newPage({viewport:{width:320,height:568},reducedMotion:'reduce',locale,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(3800);
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.href==='https://forum.invalid/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'});
    errors.push('unexpected request '+url.pathname);return route.abort();
  });
  await page.goto('https://forum.invalid/');
  await page.evaluate(({locale,online,reconnectBeforeListener})=>{
    window.calls=[];window.opened=0;
    const clock=Date.now;
    window.offset=0;
    Date.now=()=>clock()+window.offset;
    window.network=value=>{
      Object.defineProperty(navigator,'onLine',{get:()=>value,configurable:true});
      window.dispatchEvent(new Event(value?'online':'offline'));
    };
    window.network(online);
    if(reconnectBeforeListener){
      const listen=window.addEventListener.bind(window);
      window.addEventListener=(name,...rest)=>{
        if(name==='online'&&!navigator.onLine&&document.querySelector('.forum-translation-fallback')){
          window.reconnectedBeforeListener=true;
          window.network(true);
        }
        return listen(name,...rest);
      };
    }
    localStorage.setItem('l2t-language-v1',locale);
    document.documentElement.dataset.theme='dark';
    document.documentElement.dataset.textSize='large';
  },{locale,online,reconnectBeforeListener});
  await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
  const row=page.locator('.forum-translation'),button=page.locator('.community-question-open');
  await row.waitFor();
  const calls=count=>page.waitForFunction(n=>window.calls.length>=n,count);
  const complete=async(index,prefix)=>{await page.evaluate(([i,p])=>window.calls[i].complete(p),[index,prefix]);await paint(page);};
  const update=async props=>{await page.evaluate(value=>window.update(value),props);await paint(page);};
  const finish=async()=>{await page.close();assert.deepEqual(errors,[]);};
  return {page,row,button,calls,complete,update,finish};
}

for(const engine of ['chromium','webkit'])test(engine+' forum translations',async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());
  await t.test('a slow result keeps the title openable with Enter and preserves focus when it arrives',async()=>{
    const {page,button,calls,complete,finish}=await open(browser);
    await calls(1);
    await button.waitFor({timeout:1500});
    assert.match(await button.innerText(),/İstanbul/);
    assert.match(await button.getAttribute('aria-label'),/^Open question: İstanbul/);
    await page.keyboard.press('Tab');
    assert.ok(await button.evaluate(node=>node===document.activeElement));
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>window.opened),1);
    await complete(0,'Translated ');
    assert.match(await button.innerText(),/^Translated /);
    assert.match(await button.getAttribute('aria-label'),/^Open question: Translated İstanbul/);
    assert.ok(await button.evaluate(node=>node===document.activeElement));
    await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>window.opened),2);
    await finish();
  });
  await t.test('a late title, locale, body or session cannot replace the latest result, and reopening uses its cache',async()=>{
    const {page,row,button,calls,complete,update,finish}=await open(browser);
    await calls(1);await update({title:'Changed title',text:'Edited note'});await calls(2);
    await complete(1,'Edited ');await complete(0,'STALE ');
    assert.match(await button.innerText(),/^Edited Changed title/);
    assert.ok(await page.evaluate(()=>window.changeLocale('sq')));await calls(3);
    await update({accessToken:'fixture-b'});await calls(4);
    assert.ok(await page.evaluate(()=>window.calls[2].signal.aborted));
    await complete(3,'B ');await complete(2,'STALE ');
    assert.equal(await row.getAttribute('lang'),'sq');
    assert.match(await button.innerText(),/^B Changed title/);
    await update({mounted:false});await update({mounted:true});await button.waitFor();
    assert.match(await button.innerText(),/^B Changed title/);
    assert.equal(await page.evaluate(()=>window.calls.length),4);
    await finish();
  });
  await t.test('offline cards do not dispatch and recover exactly once on reconnect',async()=>{
    const {page,button,calls,complete,finish}=await open(browser,{online:false});
    await page.locator('.forum-translation-fallback').waitFor({timeout:1200});
    assert.match(await button.innerText(),/İstanbul/);
    assert.equal(await page.evaluate(()=>window.calls.length),0);
    await page.evaluate(()=>{window.network(true);window.network(true);});
    await calls(1);await complete(0,'Recovered ');
    assert.match(await button.innerText(),/^Recovered /);
    assert.equal(await page.locator('.forum-translation-fallback').count(),0);
    assert.equal(await page.evaluate(()=>window.calls.length),1);
    await finish();
  });
  await t.test('a reconnect between the original becoming readable and the online listener being installed is not lost',async()=>{
    const {page,button,complete,finish}=await open(browser,{online:false,reconnectBeforeListener:true});
    await page.waitForFunction(()=>window.reconnectedBeforeListener);
    await page.waitForFunction(()=>window.calls.length===1,null,{timeout:1500});
    await complete(0,'Back online ');
    assert.match(await button.innerText(),/^Back online /);
    assert.equal(await page.evaluate(()=>window.calls.length),1);
    await finish();
  });
  await t.test('expired failure cache and scrolling cannot start a third automatic retry',async()=>{
    const {page,row,calls,finish}=await open(browser);
    // A newly painted fallback does not imply that React's passive online
    // handler is already registered, particularly in WebKit.
    await page.evaluate(()=>{
      const listen=window.addEventListener.bind(window);
      window.reconnectHandlers=0;
      window.addEventListener=(event,...rest)=>{
        if(event==='online')window.reconnectHandlers++;
        return listen(event,...rest);
      };
    });
    for(let i=0;i<3;i++){
      await calls(i+1);
      await page.evaluate(index=>window.calls[index].reject(new Error('Synthetic outage')),i);
      await paint(page);
      if(i<2){
        await page.waitForFunction(count=>window.reconnectHandlers===count,i+1);
        await page.evaluate(()=>window.network(true));
      }
    }
    await row.evaluate(el=>{el.hidden=true;});
    await paint(page);
    await page.evaluate(()=>{window.offset+=61000;});
    await row.evaluate(el=>{el.hidden=false;});
    await paint(page);
    await page.waitForTimeout(360);
    assert.equal(await page.evaluate(()=>window.calls.length),3);
    assert.match(await row.innerText(),/İstanbul/);
    await finish();
  });
  await t.test('all four locales, enlarged text and keyboard focus fit a narrow question',async()=>{
    const {page,row,button,calls,complete,finish}=await open(browser);
    await calls(1);await complete(0,'EN ');
    for(const [i,locale] of ['en','tr','ro','sq'].entries()){
      if(i){
        await page.evaluate(value=>window.changeLocale(value),locale);
        await calls(i+1);await complete(i,locale.toUpperCase()+' ');
      }
      assert.equal(await row.getAttribute('lang'),locale);
      const prefix={tr:'Soruyu aç',en:'Open question',ro:'Deschide întrebarea',sq:'Hap pyetjen'}[locale];
      assert.equal(await button.getAttribute('aria-label'),prefix+': '+await button.locator('h3').textContent());
      await button.press('Enter');
      assert.ok(await button.evaluate(el=>el.offsetHeight>=44 && el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth));
    }
    assert.equal(await page.evaluate(()=>window.opened),4);
    await finish();
  });
});
