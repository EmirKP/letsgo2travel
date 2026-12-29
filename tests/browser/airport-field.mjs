// Real airport guide and shared combobox. The API and every asset are served in memory.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://airport.invalid';
const {outputFiles}=await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin})},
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
    import {AirportGuideScreen} from './src/screens/AirportGuideScreen';
    import {Sheet} from './src/components/Sheet';
    function Fixture(){
      const {locale,setLocale}=useI18n();
      window.changeLocale=setLocale;
      const guide=<AirportGuideScreen initialAirportCode={window.initial} onOpenTransfer={airport=>{window.transferred=airport;window.transferCount++}} onNotice={()=>{}}/>;
      return <div className="app-shell editorial-app shared-shell view-airports" data-language={locale}>
        <header className="topbar shared-topbar" />
        <main className="app-content"><div>
          {window.showSheet?<Sheet open title="Airport" size="large" onClose={()=>{window.dismissed=true}}>{guide}</Sheet>:guide}
        </div></main>
        <nav className="bottom-nav" />
      </div>
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));
const rows=Array.from('ABCDEFGHIJKL',(letter,i)=>({
  iata:'ZQ'+letter,city:i===1?'MetropolitanCityWithLongName':'Metro '+letter,
  name:i===1?'MetropolitanAirportWithLongName Terminal':'Metro '+letter+' Airport',
  country:'Example',countryCode:'ZZ',
}));

async function open(browser,{locale='en',width=320,height=640,theme='dark',sheet=false,initial,lookup=()=>rows}={}){
  const page=await browser.newPage({locale,viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[], requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4300);
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin){
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
      if(url.pathname==='/api/airports'){
        const q=url.searchParams.get('q');
        requests.push(q);
        const result=await lookup(q,requests.length);
        return result===null?route.fulfill({status:503,json:{error:'offline fixture'}}):route.fulfill({json:result});
      }
      const asset=assets.get(url.pathname);
      if(asset)return route.fulfill({body:Buffer.from(asset.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':'image/webp'});
    }
    errors.push('unexpected '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(({locale,theme,initial,sheet})=>{
    localStorage.setItem('l2t-language-v1',locale);
    document.documentElement.dataset.theme=theme;
    window.initial=initial;
    window.showSheet=sheet;
    window.transferCount=0;
  },{locale,theme,initial,sheet});
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  const input=page.getByRole('combobox');
  const options=page.getByRole('option');
  const selected=page.locator('.airport-field-selected');
  const shortlist=page.locator('.airport-shortlist button');
  const note=page.locator('.airport-field-note');
  const list=page.getByRole('listbox');
  const language=async locale=>{
    assert.ok(await page.evaluate(lang=>window.changeLocale(lang),locale));
    await page.waitForFunction(lang=>document.querySelector('.view-airports').dataset.language===lang,locale);
  };
  const finish=async()=>{assert.deepEqual(errors,[]);await page.close()};
  await page.locator('.airport-field').waitFor();
  await page.evaluate(async()=>{await document.fonts.ready});
  return {page,input,options,selected,shortlist,list,note,errors,requests,language,finish};
}

for(const engine of ['chromium','webkit']){
  test(engine+' airport guide and shared field',async t=>{
    const browser=await playwright[engine].launch();
    t.after(()=>browser.close());

    await t.test('Arrival directions use an explicit address and reset on airport change', async()=>{
      const {page,shortlist,finish}=await open(browser,{locale:'tr',initial:'IST',width:320});
      await page.evaluate(()=>{window.sent=[];window.open=url=>window.sent.push(url)});
      await page.locator('.airport-arrival summary').click();
      const input=page.locator('.airport-arrival input');
      const go=page.locator('.airport-arrival button[type=submit]');
      assert.ok(await go.isDisabled());
      const address='Örnek Otel & Spa, İzmir #3';
      await input.fill(address);
      assert.deepEqual(await page.evaluate(()=>window.sent),[]);
      await go.click();
      const url=new URL(await page.evaluate(()=>window.sent[0]));
      assert.match(url.searchParams.get('origin'),/IST/);
      assert.equal(url.searchParams.get('destination'),address);
      assert.equal(url.searchParams.get('travelmode'),'transit');
      await page.getByRole('button',{name:'Araç',exact:true}).click();await go.click();
      assert.equal(new URL(await page.evaluate(()=>window.sent[1])).searchParams.get('travelmode'),'driving');
      await shortlist.filter({hasText:'SAW'}).first().click();
      assert.equal(await input.inputValue(),'');
      await finish();
    });

    await t.test('keyboard selection and exact code survive locale changes on a narrow phone',async()=>{
      const {page,input,options,selected,list,language,requests,finish}=await open(browser,{locale:'tr',height:568});
      await input.fill('Metro');
      await options.first().waitFor();
      await input.press('ArrowUp');
      await page.waitForFunction(()=>document.querySelector('[role=listbox]').scrollTop>0);
      const last=await options.last().boundingBox();
      const box=await list.boundingBox();
      assert.ok(last.y>=box.y-1&&last.y+last.height<=box.y+box.height+1);
      await input.press('ArrowDown');
      await input.press('ArrowDown');
      const overflows=[];
      for(const locale of ['sq','ro','en','tr']){
        await language(locale);
        assert.equal(await input.getAttribute('aria-activedescendant'),await options.nth(1).getAttribute('id'));
        const problems=await page.evaluate(()=>[...document.querySelectorAll('.airport-field-options,.airport-regions button')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.textContent));
        if(problems.length)overflows.push({locale,problems});
      }
      await input.press('Enter');
      await selected.waitFor();
      await page.waitForFunction(()=>document.activeElement===document.querySelector('.airport-field-selected'));
      await language('ro');
      assert.match(await selected.textContent(),/ZQB/);
      assert.deepEqual(overflows,[]);
      assert.match(await selected.getAttribute('aria-label'),/ZQB/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.locator('.airport-guide-screen > .primary-wide').click();
      assert.deepEqual(await page.evaluate(()=>window.transferred),rows[1]);
      await selected.press('Enter');
      await page.waitForFunction(()=>document.activeElement===document.querySelector('.airport-field input'));
      assert.deepEqual(requests,['Metro']);
      await finish();
    });

    await t.test('programmatic focus leaves a closed list and returning does not resubmit',async()=>{
      const {input,options,list,shortlist,requests,finish}=await open(browser);
      await input.fill('Metro');
      await options.first().waitFor();
      await shortlist.first().focus();
      assert.equal(await list.count(),0);
      assert.equal(await input.getAttribute('aria-controls'),null);
      await input.focus();
      await options.first().waitFor();
      await input.press('Escape');
      assert.equal(await list.count(),0);
      assert.deepEqual(requests,['Metro']);
      await finish();
    });

    await t.test('failure is announced and Enter retries without editing the query',async()=>{
      const {input,options,note,requests,finish}=await open(browser,{lookup:(_q,n)=>n===1?null:rows});
      await input.fill('Metro');
      await note.filter({hasText:'Search is unavailable'}).waitFor();
      assert.equal(await note.getAttribute('role'),'status');
      await input.press('Enter');
      await options.first().waitFor();
      assert.deepEqual(requests,['Metro','Metro']);
      await finish();
    });

    await t.test('the flight sheet keeps a keyboard selection visible on resize and handles Escape locally',async()=>{
      const {page,input,list,options,requests,finish}=await open(browser,{sheet:true,locale:'sq',height:568});
      const field=await input.boundingBox();
      assert.ok(field.y+field.height<=568);
      assert.ok(await input.evaluate(el=>{
        const style=getComputedStyle(el,'::placeholder');
        const ctx=document.createElement('canvas').getContext('2d');
        ctx.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
        const inputStyle=getComputedStyle(el);
        return ctx.measureText(el.placeholder).width<=el.clientWidth-parseFloat(inputStyle.paddingLeft)-parseFloat(inputStyle.paddingRight);
      }));
      assert.ok(await page.locator('.airport-regions button').evaluateAll(buttons=>buttons.every(b=>b.offsetHeight>=44&&b.scrollWidth<=b.clientWidth+1)));
      await input.fill('Metro');
      await options.first().waitFor();
      await input.press('ArrowUp');
      await page.setViewportSize({width:320,height:380});
      await page.waitForFunction(()=>{
        const bounds=document.querySelector('.sheet-body').getBoundingClientRect();
        const popup=document.querySelector('.airport-field-options').getBoundingClientRect();
        const active=document.querySelector('[role=option][aria-selected=true]')?.getBoundingClientRect();
        return active && popup.top>=bounds.top-1 && popup.bottom<=bounds.bottom+1 &&
          active.top>=popup.top-1 && active.bottom<=popup.bottom+1;
      });
      await input.press('Escape');
      assert.equal(await list.count(),0);
      assert.equal(await page.evaluate(()=>window.dismissed),undefined);
      await input.press('Escape');
      assert.equal(await page.evaluate(()=>window.dismissed),true);
      assert.deepEqual(requests,['Metro']);
      await finish();
    });

    await t.test('retry control can receive focus and close without dismissing a flight sheet',async()=>{
      const {page,input,note,requests,finish}=await open(browser,{sheet:true,lookup:()=>null});
      await input.fill('Metro');
      await note.filter({hasText:'Search is unavailable'}).waitFor();
      await input.press('Tab');
      await page.waitForFunction(()=>document.activeElement.classList.contains('airport-retry'));
      await page.keyboard.press('Escape');
      assert.equal(await note.count(),0);
      assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('.airport-field input')),true);
      assert.equal(await page.evaluate(()=>window.dismissed),undefined);
      assert.deepEqual(requests,['Metro']);
      await finish();
    });

    await t.test('a malformed response cannot poison the cache, and a retry can be tapped',async()=>{
      const {page,input,options,note,requests,selected,finish}=await open(browser,{lookup:(_q,n)=>n===1?{invalid:true}:[{...rows[0],city:{invalid:true}},rows[2]]});
      await input.fill('Metro');
      await page.waitForFunction(()=>document.querySelector('.airport-field-note')?.textContent!=='Searching…');
      assert.match(await note.textContent(),/Search is unavailable/);
      await page.getByRole('button',{name:'Try again'}).click();
      await options.first().waitFor();
      assert.equal(await options.count(),1);
      await options.first().click();
      assert.match(await selected.textContent(),/ZQC/);
      assert.deepEqual(requests,['Metro','Metro']);
      await finish();
    });

    await t.test('a stored flight code in the local shortlist opens without a network request',async()=>{
      const {page,selected,requests,finish}=await open(browser,{initial:'IST',lookup:()=>null});
      await page.locator('.airport-shortlist button').first().waitFor();
      assert.equal(await selected.count(),1);
      assert.match(await selected.textContent(),/IST/);
      await page.locator('.airport-guide-screen > .primary-wide').click();
      assert.equal(await page.evaluate(()=>window.transferred?.iata),'IST');
      assert.equal(await page.evaluate(()=>window.transferred?.countryCode),'TR');
      assert.deepEqual(requests,[]);
      await finish();
    });

    await t.test('an unresolved flight code is kept until the user clears the airport',async()=>{
      let release;
      const pending=new Promise(resolve=>{release=resolve});
      const {page,selected,requests,finish}=await open(browser,{initial:'ZQA',lookup:()=>pending});
      const transfer=page.locator('.airport-guide-screen > .primary-wide');
      await transfer.click();
      assert.deepEqual(await page.evaluate(()=>window.transferred),{iata:'ZQA',name:'ZQA',city:'',country:'',countryCode:''});
      release(rows);
      await selected.waitFor();
      await selected.press('Enter');
      await transfer.click();
      assert.equal(await page.evaluate(()=>window.transferCount),2);
      assert.equal(await page.evaluate(()=>window.transferred),undefined);
      assert.deepEqual(requests,['ZQA']);
      await finish();
    });

    for(const action of ['type','choose'])await t.test('a delayed initial lookup cannot replace manual input or selection: '+action,async()=>{
      let release;
      const delayed=new Promise(resolve=>{release=resolve});
      const {page,input,options,shortlist,selected,finish}=await open(browser,{initial:'ZQA',lookup:q=>q==='ZQA'?delayed:rows});
      if(action==='type'){
        await input.fill('Metro');
        await options.first().waitFor();
      }else await shortlist.first().click();
      const response=page.waitForResponse(res=>new URL(res.url()).searchParams.get('q')==='ZQA');
      release(rows);
      await (await response).finished();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      if(action==='type'){
        assert.equal(await selected.count(),0);
        assert.equal(await input.inputValue(),'Metro');
        assert.equal(await options.count(),rows.length);
      }else{
        assert.match(await selected.textContent(),/IST/);
        await page.locator('.airport-guide-screen > .primary-wide').click();
        assert.equal(await page.evaluate(()=>window.transferred?.iata),'IST');
      }
      await finish();
    });
  });
}
