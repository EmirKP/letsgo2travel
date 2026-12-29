import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const engines=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://map-return.invalid';
const files=(await build({
  bundle:true,write:false,outdir:'out',jsx:'automatic',target:'es2022',minify:true,
  loader:{'.png':'dataurl'},
  define:{'process.env.NODE_ENV':'"production"','import.meta.env.DEV':'false',__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import './src/index.css';
    import { I18nProvider, useI18n } from './src/lib/i18n';
    import { initializeTheme } from './src/lib/theme';
    import { useJourneyVisible } from './src/lib/journeyVisibility';
    import { TravelMap } from './src/components/TravelMap';
    const stopTheme=initializeTheme();
    function Screen(){
      const {setLocale}=useI18n();
      const visible=useJourneyVisible();
      React.useLayoutEffect(()=>{window.qa.visible=visible;},[visible]);
      React.useEffect(()=>{window.qa.language=setLocale;},[setLocale]);
      return <TravelMap destinationCountry="TR"/>;
    }
    const root=createRoot(document.getElementById('root'));
    window.qa.dispose=()=>{root.unmount();stopTheme();};
    root.render(<I18nProvider><Screen/></I18nProvider>);
  `},
})).outputFiles;
const css=files.find(file=>file.path.endsWith('.css')).text;
const js=files.find(file=>file.path.endsWith('.js')).text;

// Actual TravelMap, Capacitor adapter, native canvas, locale and fetch client.
// The app, GPS and Apple map bridges only touch objects in this test page.
function install(){
  const listeners=new Set(),watches=new Map(),history=[];
  const qa=window.qa={starts:0,stops:0,shows:0,hides:0,queries:[],issues:[],routes:[],pending:[]};
  const tick=(event,value)=>{for(const item of listeners)if(item.event===event)item.handler(value);};
  const addListener=async(event,handler)=>{
    const item={event,handler};listeners.add(item);
    return {remove:async()=>listeners.delete(item)};
  };
  qa.counts=()=>({watches:watches.size,listeners:listeners.size,starts:qa.starts,stops:qa.stops});
  qa.move=(latitude,longitude)=>tick('travelEvent',{kind:'move',sessionId:qa.sessionId,latitude,longitude});
  qa.select=()=>tick('travelEvent',{kind:'select',sessionId:qa.sessionId,id:'node/12'});
  qa.active=isActive=>tick('appStateChange',{isActive});
  qa.fix=(latitude,longitude)=>history.at(-1).success({coords:{latitude,longitude}});
  qa.deny=()=>history.at(-1).error({code:1});
  Object.defineProperty(navigator,'geolocation',{value:{
    watchPosition(success,error){
      const id=++qa.starts;const item={success,error};
      watches.set(id,item);history.push(item);return id;
    },
    clearWatch(id){if(!watches.delete(id))qa.issues.push('duplicate stop');qa.stops++;},
  }});
  localStorage.setItem('l2t-language-v1','en');
  window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'ios',Plugins:{
    App:{addListener},AppleTravelMap:{addListener,
      sync:async data=>{
        if(qa.sessionId!==data.sessionId){qa.sessionId=data.sessionId;qa.shows++;}
        if(data.model)qa.model=data.model;
        if(data.pins)qa.pins=data.pins;
      },
      hide:async()=>{qa.hides++;},
    },
  }};
  window.fetch=async(url,options)=>{
    const request=new URL(url);
    const reject=()=>{qa.issues.push('unexpected request');throw Error('unexpected request');};
    if(request.origin!==location.origin)return reject();
    const type=request.pathname.split('/').at(-1);
    const log={type,aborted:false,lat:request.searchParams.get('lat'),lon:request.searchParams.get('lon')};
    options.signal.addEventListener('abort',()=>{log.aborted=true;});
    qa.queries.push(log);
    const data=value=>new Response(JSON.stringify({data:value}),{status:200});
    if(type==='places'){
      if(qa.delayPlaces)await new Promise(done=>qa.pending.push(done));
      const place={id:'node/12',name:'Demo museum',category:'museum',latitude:41.014,longitude:28.985,
        sourceUrl:'https://www.openstreetmap.org/node/12',fetchedAt:'2026-10-10T00:00:00Z'};
      return data({places:[place],limited:false});
    }
    if(type==='directions'){
      const body=JSON.parse(options.body);qa.routes.push(body);
      if(qa.delayRoute)await new Promise(done=>qa.pending.push(done));
      return data({mode:body.mode,durationSeconds:600,distanceMeters:800,coordinates:[[28.98,41.01],[28.985,41.014]],
        steps:[{instruction:'Demo',distanceMeters:800,durationSeconds:600}]});
    }
    return reject();
  };
}

for(const name of ['chromium','webkit'])test(name+' · Tools map lifecycle',async t=>{
  const browser=await engines[name].launch();
  t.after(()=>browser.close());
  const mobile=async(run,{width=390,scheme='light',delay=false}={})=>{
    const page=await browser.newPage({viewport:{width,height:844},colorScheme:scheme,reducedMotion:'reduce',serviceWorkers:'block'});
    const errors=[];
    page.setDefaultTimeout(5000);
    try{
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        if(route.request().url()===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'});
        errors.push('external request');return route.abort();
      });
      await page.goto(origin);
      await page.evaluate(install);
      await page.evaluate(value=>{qa.delayPlaces=value;},delay);
      await page.addStyleTag({content:css});
      await page.addScriptTag({content:js});
      await page.waitForFunction(wait=>qa.shows===1&&qa.language&&qa.queries.length===1&&(wait?qa.pending.length===1:qa.pins?.length===1),delay);
      const key=async selector=>{
        const button=typeof selector==='string'?page.locator(selector):selector;
        await button.focus();await button.press('Enter');
      };
      const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      await run({page,key,frames});
      const summary=await page.evaluate(()=>{
        qa.dispose();
        return {issues:qa.issues,shows:qa.shows,hides:qa.hides,requests:qa.queries.length};
      });
      await page.waitForFunction(()=>qa.counts().listeners===0&&qa.counts().watches===0);
      const counters=await page.evaluate(()=>qa.counts());
      assert.equal(counters.starts,counters.stops);
      assert.equal(summary.shows,summary.hides);
      assert.deepEqual(summary.issues,[]);
      assert.deepEqual(errors,[]);
      t.diagnostic(JSON.stringify({...summary,...counters}));
    }finally{await page.close();}
  };
  await t.test('hidden controls release ten watches including first fixes that arrive after leaving',()=>mobile(async({page,key,frames})=>{
    for(let i=0;i<10;i++){
      await key('.um-locate');
      await page.waitForFunction(()=>qa.counts().watches===1);
      if(i%2){
        await page.evaluate(()=>qa.fix(41.015,28.985));
        await page.waitForFunction(()=>qa.model.location?.latitude===41.015);
        await key('.um-area-bar button:last-child');
        await page.locator('.um-location-state button').waitFor();
        assert.equal(await page.evaluate(()=>qa.counts().watches),1);
      }
      await key(page.locator('.um-sections button').nth(i%2?2:1));
      await page.waitForFunction(()=>qa.counts().watches===0&&qa.hides===qa.shows);
      await page.evaluate(()=>{qa.fix(48,2);qa.deny();});
      await frames();
      await key('.um-sections button:first-child');
      if(i%2)await key('.um-area-bar button:first-child');
      await page.waitForFunction(n=>qa.shows===n+2,i);
      assert.equal(await page.locator('.um-locate').getAttribute('aria-pressed'),'false');
      assert.equal(await page.locator('.um-location-state').count(),0);
      assert.deepEqual(await page.evaluate(()=>[qa.model.location,qa.model.center.latitude===48]),[null,false]);
      assert.equal(await page.locator('.um-notice').count(),0);
    }
    assert.equal(await page.evaluate(()=>qa.starts),10);
  },{width:320,scheme:'dark'}));
  await t.test('camera is restored and language updates preserve one live watch',()=>mobile(async({page,key,frames})=>{
    await key('.um-locate');
    await page.waitForFunction(()=>qa.starts===1);
    await page.evaluate(()=>qa.fix(41.018,28.99));
    await page.waitForFunction(()=>qa.model.location?.latitude===41.018);
    for(const lang of ['tr','sq','ro','en']){
      await page.evaluate(code=>qa.language(code),lang);
      await page.waitForFunction(code=>document.documentElement.lang===code,lang);
      await frames();
      assert.equal(await page.evaluate(()=>qa.starts),1);
      assert.equal(await page.evaluate(()=>qa.model.focus),1);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    }
    await page.evaluate(()=>qa.move(41.04,29.02));await frames();
    await key('.um-area-bar button:last-child');await key('.um-area-bar button:first-child');
    await page.waitForFunction(()=>qa.shows===2);
    assert.deepEqual(await page.evaluate(()=>qa.model.center),{latitude:41.04,longitude:29.02});
    await page.evaluate(()=>qa.active(false));
    await page.waitForFunction(()=>qa.stops===1);
    await page.evaluate(()=>qa.active(true));await frames();
    assert.equal(await page.evaluate(()=>qa.starts),1);
  }));
  await t.test('an older GPS fix cannot change the search centre after a manual pan',()=>mobile(async({page,key,frames})=>{
    await key('.um-locate');await page.waitForFunction(()=>qa.starts===1);
    await page.evaluate(()=>qa.move(41.021,28.995));await frames();
    await page.evaluate(()=>qa.fix(41.044,29.002));
    await page.waitForFunction(()=>qa.model.location?.latitude===41.044);
    assert.equal(await page.evaluate(()=>qa.model.focus),0);
    await key('.um-search-area');await page.waitForFunction(()=>qa.queries.length===2);
    assert.deepEqual(await page.evaluate(()=>[qa.queries[1].lat,qa.queries[1].lon]),['41.021','28.995']);
  }));
  await t.test('native-only resume refreshes connectivity and preserves normal place focus',()=>mobile(async({page,frames})=>{
    await page.evaluate(()=>qa.active(false));await page.waitForFunction(()=>qa.visible===false);
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'onLine',{configurable:true,value:false});qa.active(true);
    });
    await page.waitForFunction(()=>qa.visible===true&&!navigator.onLine);
    await frames();
    assert.equal(await page.locator('.um-search-area').isDisabled(),true);
    await page.evaluate(()=>qa.active(false));await page.waitForFunction(()=>qa.visible===false);
    await page.evaluate(()=>{delete navigator.onLine;qa.active(true);});
    await page.waitForFunction(()=>qa.visible===true&&navigator.onLine);
    await frames();
    assert.equal(await page.locator('.um-search-area').isEnabled(),true);
    await page.evaluate(()=>qa.select());
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Close place details');
    await page.keyboard.press('Enter');await page.locator('.um-place-card').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>qa.queries.length),1);
    assert.equal(await page.evaluate(()=>qa.starts),0);
  }));
  await t.test('dropping GPS retires the pending route and keeps the place for a manual retry',()=>mobile(async({page,key})=>{
    await key('.um-locate');await page.waitForFunction(()=>qa.starts===1);
    await page.evaluate(()=>qa.fix(41.017,28.992));
    await page.waitForFunction(()=>qa.model.location?.latitude===41.017);
    // Deterministically deliver the focus frame after the user has already
    // reached the directions button, as can happen when the map is busy.
    await page.evaluate(()=>{
      const original=window.requestAnimationFrame,queued=[];
      window.requestAnimationFrame=fn=>queued.push(fn);
      try{qa.delayRoute=true;qa.select();}
      finally{window.requestAnimationFrame=original;}
      qa.releaseSelection=()=>{queued.forEach(fn=>fn(performance.now()));return queued.length;};
    });
    await page.locator('.um-route-button').focus();
    assert.ok(await page.evaluate(()=>qa.releaseSelection())>0);
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')||document.activeElement.className),'um-route-button');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>qa.pending.length===1);
    await key('.um-location-state button');
    await page.waitForFunction(()=>qa.queries.at(-1).aborted);
    await page.evaluate(()=>{qa.delayRoute=false;qa.pending.pop()();});
    await page.locator('.um-route-button:enabled').waitFor();
    assert.equal(await page.locator('.um-route-result').count(),0);
    assert.equal(await page.locator('.um-place-heading h3').innerText(),'Demo museum');
    await key('.um-route-button');
    await page.locator('.um-route-result').waitFor();
    assert.equal(await page.evaluate(()=>qa.routes.length),2);
  },{width:430,scheme:'dark'}));
  await t.test('application pause aborts initial places and resumes one query without GPS',()=>mobile(async({page,frames})=>{
    await page.evaluate(()=>qa.active(false));await page.waitForFunction(()=>qa.queries[0].aborted);
    await page.evaluate(()=>{qa.pending.pop()();qa.delayPlaces=false;dispatchEvent(new Event('pageshow'));});
    await frames();
    assert.equal(await page.evaluate(()=>qa.queries.length),1);
    assert.equal(await page.evaluate(()=>qa.pins.length),0);
    await page.evaluate(()=>qa.active(true));await page.waitForFunction(()=>qa.pins.length===1);
    assert.equal(await page.evaluate(()=>qa.queries.length),2);
    assert.equal(await page.evaluate(()=>qa.starts),0);
  },{delay:true}));
});
