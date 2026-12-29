// Real mobile emergency panel. No platform action ever reaches a device.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const pw=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin='https://travel-panel.invalid';
const evidence=process.env.SAFETY_EVIDENCE;
const {outputFiles}=await build({
  bundle:true,write:false,outdir:'out',jsx:'automatic',loader:{'.webp':'dataurl','.png':'dataurl','.svg':'dataurl','.jpg':'dataurl'},
  define:{'process.env.NODE_ENV':'"production"',__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
  stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {flushSync} from 'react-dom';
    import {I18nProvider} from './src/lib/i18n';
    import './src/index.css';
    import './src/App.css';
    import './src/editorial.css';
    import './src/reference-theme.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/text-size.css';
    import './src/components/travel-assistant.css';
    import {TravelSafety} from './src/components/TravelSafety';
    const root=createRoot(document.getElementById('root'));
    const notice=m=>{window.events.notices.push(m)};
    window.panel=code=>flushSync(()=>root.render(
      <I18nProvider>{code ? <main className="screen" style={{padding:'14px'}}>
        <div className="travel-assistant"><TravelSafety country={code} onOpen={()=>window.panel('')} onNotice={notice}/></div>
      </main>:null}</I18nProvider>));
    window.panel('CA');
  `},
});
const asset=name=>outputFiles.find(o=>o.path.endsWith(name)).text;
const css=(await postcss([mobileTextScaling()]).process(asset('.css'),{from:resolve('mobile/src/index.css')})).css;
const fixture=async (browser,{lang='tr',theme='dark',width=320,api='share',large=false}={})=>{
  const page=await browser.newPage({serviceWorkers:'block',locale:lang,colorScheme:theme,viewport:{width,height:700},
    isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const errors=[],blocked=[];
  page.setDefaultTimeout(3000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    if(r.request().url()===origin+'/')return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div>'});
    blocked.push(r.request().resourceType());return r.abort();
  });
  await page.clock.setFixedTime(new Date('2026-12-29T01:40:00Z'));
  await page.goto(origin);
  await page.evaluate(({lang,theme,api,large})=>{
    document.documentElement.dataset.theme=theme;
    document.documentElement.dataset.textSize=large?'large':'normal';
    localStorage.setItem('l2t-language-v1',lang);
    window.events={locations:0,shares:[],copies:[],notices:[],calls:0};
    const stub=(key,value)=>Object.defineProperty(navigator,key,{value,configurable:true});
    stub('geolocation',{getCurrentPosition(good,bad){
      window.events.locations++;
      window.locate=()=>good({coords:{latitude:12.345678,longitude:-34.567891}});
      window.deny=()=>bad({code:1});
    }});
    const share=async value=>{
      window.events.shares.push(value);
      if(api==='abort')throw new DOMException('Cancelled','AbortError');
      if(api==='slow')await new Promise(done=>{window.resolveShare=done;});
    };
    if(api==='native')window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'ios',Plugins:{Share:{share}}};
    stub('share',['share','abort','slow'].includes(api)?share:undefined);
    window.dropShare=()=>stub('share',undefined);
    stub('clipboard',{writeText:async value=>{window.events.copies.push(value);if(api==='blocked')throw Error('denied');}});
    window.open=()=>{window.events.calls++;throw Error('External window forbidden');};
    document.addEventListener('click',e=>{if(e.target.closest('a')){window.events.calls++;e.preventDefault();e.stopPropagation();}},true);
  },{lang,theme,api,large});
  await page.addStyleTag({content:css});
  await page.addScriptTag({content:asset('.js')});
  const action=page.locator('.ta-panel .secondary-wide').first();
  await action.waitFor();
  const stats=()=>page.evaluate(()=>window.events);
  const release=()=>page.evaluate(async()=>{window.locate();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));});
  const start=async()=>{await action.press('Enter');assert.equal((await stats()).locations,1);};
  const check=async()=>{
    assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.equal((await stats()).calls,0);
  };
  return {page,action,check,stats,start,release};
};
for(const engine of ['chromium','webkit'])test(engine+' · local help and location handoff',async t=>{
  const browser=await pw[engine].launch({headless:true});
  t.after(()=>browser.close());
  const run=async (title,options,fn)=>t.test(title,async()=>{
    const h=await fixture(browser,options);
    try{await fn(h);await h.check();}finally{await h.page.close();}
  });
  for(const [lang,theme,width] of [['tr','dark',320],['en','light',390],['sq','dark',360],['ro','light',320]]){
    await run(lang+' · numbers stay together and reading does not request location',{lang,theme,width},async({page,stats})=>{
      const records=[];
      for(const large of [false,true]){
        await page.evaluate(size=>{document.documentElement.dataset.textSize=size;},large?'large':'normal');
        await page.waitForFunction(expected=>Math.abs(parseFloat(getComputedStyle(document.querySelector('.ta-call-grid a span')).fontSize)-expected)<0.1,large?16.52:14);
        const measured=await page.locator('.ta-call-grid a span').first().evaluate(node=>parseFloat(getComputedStyle(node).fontSize));
        assert.ok(Math.abs(measured-14*(large?1.18:1))<0.1,'expected real text scaling, saw '+measured);
        for(const country of ['CA','LR','LV','IO','LK','GL','CG','TR','SA','HK']){
          await page.evaluate(c=>window.panel(c),country);
          const geometry=await page.evaluate(()=>{
            const links=[...document.querySelectorAll('.ta-call-grid a')];
            const wraps=links.filter(a=>{const range=document.createRange();range.selectNodeContents(a.querySelector('strong'));return range.getClientRects().length>1;}).length;
            const overflow=[...document.querySelectorAll('.ta-panel,.ta-call-grid article,.ta-call-grid a,.ta-panel button')].filter(el=>el.scrollWidth-el.clientWidth>1).length;
            const splitLabels=[...document.querySelectorAll('.ta-actions button, .ta-call-grid a span')].filter(el=>{
              const node=el.firstChild;
              return Array.from(node.data.matchAll(/\S+/g)).some(m=>{
                const range=document.createRange();range.setStart(node,m.index);range.setEnd(node,m.index+m[0].length);
                return range.getClientRects().length>1;
              });
            }).map(el=>el.innerText);
            return {wraps,overflow,splitLabels,count:links.length,labels:links.every(a=>a.href.startsWith('tel:')&&a.getAttribute('aria-label')?.includes(a.querySelector('strong').innerText)),
              touch:links.every(a=>a.getBoundingClientRect().height>=44)};
          });
          records.push({country,large,...geometry});
          if(evidence&&country==='CA')await page.screenshot({path:resolve(evidence,engine+'-'+lang+'-'+(large?'large':'normal')+'.png'),animations:'disabled',fullPage:true});
        }
      }
      t.diagnostic(JSON.stringify({engine,lang,cases:records.length,numbers:records.reduce((a,b)=>a+b.count,0),wraps:records.reduce((a,b)=>a+b.wraps,0),overflow:records.reduce((a,b)=>a+b.overflow,0)}));
      assert.deepEqual(await stats(),{locations:0,calls:0,shares:[],copies:[],notices:[]});
      assert.deepEqual(records.filter(r=>r.wraps||r.overflow||!r.labels||!r.touch||!r.count||r.splitLabels.length),[]);
    });
  }
  for(const kind of ['unmount','country','pagehide','hidden','inert','cancel']){
    await run(kind+' · discard unresolved request',{},async({page,start,release,stats})=>{
      await start();
      if(kind==='cancel'){
        const cancel=page.getByRole('button',{name:'Vazgeç',exact:true});
        assert.equal(await cancel.count(),1);
        await cancel.press('Enter');
      }else await page.evaluate(kind=>{
        if(kind==='unmount')window.panel('');
        if(kind==='country')window.panel('TR');
        if(kind==='pagehide')window.dispatchEvent(new Event('pagehide'));
        if(kind==='hidden'){
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
          delete document.hidden;
        }
        if(kind==='inert')document.querySelector('main').inert=true;
      },kind);
      await release();
      const result=await stats();
      assert.equal(result.shares.length+result.copies.length+result.notices.length,0);
    });
  }
  await run('new request after cancellation consumes the pending fix once',{},async({page,start,stats,action,release})=>{
    await start();
    await page.locator('.ta-share-cancel').press('Enter');
    assert.ok(await action.evaluate(el=>el===document.activeElement));
    await action.evaluate(el=>{el.click();el.click()});
    await release();
    const result=await stats();
    assert.equal(result.locations,1);
    assert.equal(result.shares.length,1);
    assert.equal(result.notices.length,1);
    assert.equal(result.copies.length,0);
  });
  for(const api of ['share','native','abort','slow','copy','blocked']){
    await run(api+' · the chosen handoff is explicit and only uses coarse coordinates',{api,lang:'en'},async({page,action,stats,start,release})=>{
      const copy=['copy','blocked'].includes(api);
      if(copy)assert.match(await action.innerText(),/copy/i);
      else assert.match(await action.innerText(),/share/i);
      await start();
      await release();
      if(api==='slow'){
        await page.evaluate(async()=>{window.panel('');window.resolveShare();await Promise.resolve();});
      }
      const state=await stats();
      assert.equal(state.shares.length,copy?0:1);
      assert.equal(state.copies.length,copy?1:0);
      const outbound=copy?state.copies[0]:state.shares[0].url;
      assert.match(outbound,/query=12\.35,-34\.57$/);
      assert.doesNotMatch(JSON.stringify(state),/345678|567891/);
      if(api==='slow')assert.deepEqual(state.notices,[]);
      else if(api==='abort')assert.match(state.notices[0],/not completed|cancel/i);
      else if(api==='blocked')assert.match(state.notices[0],/could not|unable/i);
      else if(copy)assert.match(state.notices[0],/copied/i);
      else assert.doesNotMatch(state.notices[0],/copied/i);
    });
  }
  await run('share availability changes while waiting must not silently write the clipboard',{},async({page,start,release,stats})=>{
    await start();await page.evaluate(()=>window.dropShare());await release();
    assert.deepEqual((await stats()).copies,[]);
  });
  for (const api of ['share','copy','native']) {
    await run(api+' · a slow location response can outlive the original browser gesture',{api,lang:'en'},async({page,start,release,action,stats})=>{
      await page.evaluate(()=>Object.defineProperty(navigator,'userActivation',{configurable:true,value:{isActive:false}}));
      await start(); await release();
      const first=await stats();
      if(api==='native'){
        assert.equal(first.shares.length,1);
        return;
      }
      assert.equal(first.shares.length+first.copies.length,0);
      assert.match(first.notices[0],/again/i);
      await page.evaluate(()=>Object.defineProperty(navigator,'userActivation',{configurable:true,value:{isActive:true}}));
      await action.press('Enter');
      await page.waitForFunction(()=>window.events.notices.length===2);
      const retried=await stats();
      assert.equal(retried.locations,1);
      assert.equal(retried.shares.length,api==='share'?1:0);
      assert.equal(retried.copies.length,api==='copy'?1:0);
    });
  }
  await run('permission denied · no unintended handoff and the control recovers',{},async({page,start,stats,action})=>{
    await start();await page.evaluate(()=>window.deny());
    await page.waitForFunction(()=>window.events.notices.length===1&&document.querySelector('.ta-panel .secondary-wide').getAttribute('aria-disabled')!=='true');
    assert.equal(await action.isEnabled(),true);
    const state=await stats();assert.equal(state.shares.length+state.copies.length,0);
  });
});
