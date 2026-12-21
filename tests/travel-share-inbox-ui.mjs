import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {build} from 'esbuild';

const engines=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin='https://inbox.invalid';
const place={id:'node/17',source:'openstreetmap',kind:'place',category:'historic',name:'Galata Kulesi',address:'Beyoğlu, İstanbul',
  latitude:41.0256,longitude:28.9743,sourceUrl:'https://www.openstreetmap.org/node/17'};

test('iOS share inbox uses real route persistence and a simulated Capacitor bridge', async t=>{
  const {outputFiles}=await build({
    bundle:true,write:false,jsx:'automatic',outdir:'out',define:{__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
    stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
      import { createRoot } from 'react-dom/client';
      import { TravelShareEntry } from './src/components/TravelShareEntry';
      import { I18nProvider } from './src/lib/i18n';
      import { createMapJourney } from './src/lib/mapJourney';
      import { saveMapJourney, readMapJourneys } from './src/lib/mapJourneyStorage';
      import { saveTravelPlace } from './src/lib/savedPlaces';
      import { mapPlaceForReview } from './src/lib/socialPlaceImport';
      import './src/App.css';
      import './src/shared-shell.css';
      const root=createRoot(document.getElementById('root'));
      const listener=async ()=>({remove:async()=>{}});
      const payload={id:'reel',text:'📍 Galata Kulesi',url:'https://instagram.com/reel/demo/?secret=private',createdAt:Date.now()};
      window.mapCalls=[];
      window.shares={a:[payload],b:[]};
      window.iosOwner='';
      window.notices=[];
      window.Capacitor={
        isNativePlatform:()=>true,getPlatform:()=>'ios',
        Plugins:{
          App:{addListener:listener},
          TravelShare:{
            setOwner:async ({owner})=>{window.iosOwner=owner;},
            list:async ({owner})=>{ if (owner!==window.iosOwner) throw Error('wrong owner'); return {items:window.shares[owner]}; },
            remove:async ({owner,id})=>{if (owner!==window.iosOwner) throw Error('wrong owner'); window.shares[owner]=window.shares[owner].filter(item=>item.id!==id);}
          },
          AppleJourneyMap:{
            addListener:listener,show:async data=>{window.mapCalls.push(data);},update:async()=>{},hide:async()=>{}
          }
        }
      };
      window.state=()=>readMapJourneys('a').items;
      window.seed=(city)=>saveMapJourney(createMapJourney({city,center:{latitude:41,longitude:29},dayCount:3}),'a').journey.id;
      window.saveLocal=(item)=>saveTravelPlace(mapPlaceForReview(item,new Date().toISOString()),'a');
      window.changeRoute=()=>saveMapJourney({...window.state()[0],title:'New title'},'a');
      window.show=(owner)=>root.render(<I18nProvider><div className="app-shell shared-shell editorial-app">
        <TravelShareEntry key={owner} ownerId={owner} visible onNotice={text=>window.notices.push(text)} onCreate={()=>{}} onOpenSaved={()=>{}}/>
      </div></I18nProvider>);
      window.show('a');
    `},
  });
  const engine=process.env.IMPORT_BROWSER || 'chromium';
  const browser=await engines[engine].launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:340,height:740},locale:'tr-TR',reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const calls=[], errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.href===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'});
    if(url.origin===origin && url.pathname==='/api/maps/search'){
      calls.push(Object.fromEntries(url.searchParams));
      return route.fulfill({json:{data:[place]}});
    }
    errors.push('unexpected request '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text+
    '*{box-sizing:border-box}body{margin:0;font:16px sans-serif;--gold:#ffdc24}button,input,select{font:inherit}'});
  await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
  const entry=page.locator('.travel-share-entry');
  const button=name=>page.getByRole('button',{name,exact:true});
  const name=page.locator('.share-places input');
  const routes=page.locator('.share-form select:visible');
  const lookup=async()=>{
    assert.equal(await name.inputValue(),'Galata Kulesi');
    await button('Haritada ara').click();
    await page.locator('.mj-import-option').last().click();
    await page.waitForFunction(()=>window.mapCalls.length>0);
  };
  const noOverflow=async()=>assert.equal(await page.evaluate(()=>document.querySelector('.sheet-body').scrollWidth-document.querySelector('.sheet-body').clientWidth),0);
  await t.test('no route yet, postpone, switch to empty account, restore original owner',async()=>{
    await entry.click();
    await button('Rota oluştur').waitFor();
    await button('Daha sonra').click();
    await page.evaluate(()=>window.show('b'));
    await page.waitForFunction(()=>window.iosOwner==='b');
    assert.equal(await entry.count(),0);
    await page.evaluate(()=>window.show('a'));
    await entry.waitFor();
    assert.deepEqual(calls,[]);
  });
  const id=await page.evaluate(()=>{window.seed('Bursa'); return window.seed('İstanbul');});
  await t.test('map review, no automatic search, no private data sent, cancel without writes',async()=>{
    await entry.click();await routes.selectOption(id);await name.waitFor();
    assert.deepEqual(calls,[]);
    await noOverflow();
    await lookup();
    assert.deepEqual(calls,[{q:'Galata Kulesi',lat:'41',lon:'29',lang:'tr'}]);
    assert.equal(await page.evaluate(()=>window.mapCalls.at(-1).selectedPlaceId),place.id);
    await page.getByText(place.address,{exact:true}).last().waitFor();
    await noOverflow();
    if(process.env.IMPORT_EVIDENCE)await page.screenshot({path:resolve(process.env.IMPORT_EVIDENCE,engine+'-review.png')});
    await button('Kapat').click();
    assert.deepEqual(await page.evaluate(()=>window.state().map(item=>item.stops.length)),[0,0]);
    assert.equal(await page.evaluate(()=>window.shares.a.length),1);
  });
  await t.test('concurrent edit requires review, offline match is durable and acknowledged once',async()=>{
    await entry.click();await routes.selectOption(id);await lookup();
    await page.evaluate(()=>window.changeRoute());
    await button('Rotaya ekle ve kaydet').click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.evaluate(()=>window.state()[0].title),'New title');
    assert.equal(await page.evaluate(()=>window.shares.a.length),1);
    await button('Kapat').click();
    await page.evaluate(value=>window.saveLocal(value),place);
    const count=calls.length;
    await page.context().setOffline(true);
    await entry.click();await routes.selectOption(id);
    await page.locator('.mj-import-option').first().click();
    await routes.selectOption('2');
    await button('Rotaya ekle ve kaydet').click();
    await page.waitForFunction(()=>window.shares.a.length===0);
    assert.equal(await entry.count(),0);
    const state=await page.evaluate(()=>window.state());
    assert.equal(state[0].id,id);
    assert.equal(state[0].stops.length,1);assert.equal(state[0].stops[0].day,2);
    assert.equal(state[1].stops.length,0);
    assert.doesNotMatch(JSON.stringify(state),/secret|instagram|private|📍/);
    assert.equal(calls.length,count);
  });
  await t.test('a repeated link cannot insert the same place twice',async()=>{
    await page.evaluate(()=>{
      window.shares.a.push({id:'repeated',url:'https://example.org/venue',text:'',createdAt:Date.now()});
      window.dispatchEvent(new Event('online'));
    });
    await entry.click();await routes.selectOption(id);
    assert.equal(await name.inputValue(),'');
    await name.fill(place.name);
    await page.locator('.mj-import-option').first().click();
    await page.getByText(/zaten rotanda/).waitFor();
    assert.equal(await button('Rotaya ekle ve kaydet').count(),0);
    await button('Listeden kaldır').click();
    assert.equal(await page.evaluate(()=>window.state()[0].stops.length),1);
  });
  assert.deepEqual(errors,[]);
});
