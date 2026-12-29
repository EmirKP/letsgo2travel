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
    loader:{'.png':'dataurl'},
    bundle:true,write:false,jsx:'automatic',outdir:'out',define:{__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
    stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
      import { createRoot } from 'react-dom/client';
      import { TravelShareEntry } from './src/components/TravelShareEntry';
      import { I18nProvider } from './src/lib/i18n';
      import { createMapJourney } from './src/lib/mapJourney';
      import { saveMapJourney, readMapJourneys } from './src/lib/mapJourneyStorage';
      import { saveTravelPlace, readSavedPlaces, deleteTravelPlace } from './src/lib/savedPlaces';
      import { TravelSavedPlaces } from './src/components/TravelSavedPlaces';
      import { mapPlaceForReview } from './src/lib/socialPlaceImport';
      import './src/index.css';
      import './src/App.css';
      import './src/shared-shell.css';
      import './src/dark-theme.css';
      const root=createRoot(document.getElementById('root'));
      const listener=async ()=>({remove:async()=>{}});
      const payload={id:'reel',text:'📍 Galata Kulesi',url:'https://instagram.com/reel/demo/?secret=private',createdAt:Date.now()};
      window.mapCalls=[];
      window.shares={a:[payload],b:[],c:[{...payload,id:'short',url:'https://vm.tiktok.com/demo/'}]};
      window.iosOwner='';
      window.notices=[];
      window.Capacitor={
        isNativePlatform:()=>true,getPlatform:()=>'ios',
        Plugins:{
          App:{addListener:listener},
          TravelShare:{
            addListener:async (name,cb)=>{window.eventName=name;window.receive=cb;return {remove:async()=>{window.receive=null;}};},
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
      window.saveLocal=(item,owner='a')=>saveTravelPlace(mapPlaceForReview(item,new Date().toISOString()),owner);
      window.removeLocal=deleteTravelPlace;
      window.defaultBridge={...window.Capacitor.Plugins.TravelShare};
      window.hideInbox=()=>root.render(null);
      window.changeRoute=()=>saveMapJourney({...window.state()[0],title:'New title'},'a');
      window.show=(owner,visible=true)=>root.render(<I18nProvider><div className="app-shell shared-shell editorial-app">
        <TravelShareEntry key={owner} ownerId={owner} visible={visible}
          onNotice={(text,action)=>{window.notices.push(text);window.action=action;}} onCreate={()=>{}} onOpenSaved={()=>{}}
          onOpenPlaces={()=>window.showSaved(owner)}/>
      </div></I18nProvider>);
      window.show('a');
      window.saved=owner=>readSavedPlaces(owner).items;
      window.showSaved=owner=>root.render(<I18nProvider><TravelSavedPlaces ownerId={owner} hideMap/></I18nProvider>);
      window.seedLater=()=>saveMapJourney(createMapJourney({city:'İstanbul',center:{latitude:41,longitude:29},dayCount:3,startDate:'2026-12-30'}),'c').journey.id;
      window.later=()=>readMapJourneys('c').items;
    `},
  });
  const engine=process.env.IMPORT_BROWSER || 'chromium';
  const browser=await engines[engine].launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:340,height:740},locale:'tr-TR',reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const calls=[], errors=[], mapResources=[];
  let allowAndroidPreview=false;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.href===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'});
    if(url.origin===origin && url.pathname==='/api/maps/search'){
      calls.push(Object.fromEntries(url.searchParams));
      return route.fulfill({json:{data:[place]}});
    }
    // Android fetches its own base style when the user opens the map preview.
    // Simulate an unavailable map without ever permitting real map traffic.
    if (allowAndroidPreview && route.request().method()==='GET' && url.href ===
        origin+'/api/maps/resource?url='+encodeURIComponent('https://tiles.openfreemap.org/styles/positron')) {
      mapResources.push(url.pathname);
      return route.fulfill({status:503,json:{code:'offline'}});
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
    await name.fill('Galata Kulesi İstanbul');
    await routes.selectOption('');
    assert.equal(await name.inputValue(),'Galata Kulesi İstanbul');
    await routes.selectOption(id);
    assert.equal(await name.inputValue(),'Galata Kulesi İstanbul');
    await name.fill('Galata Kulesi');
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
    // Review the new title and choose the current route without losing the place.
    assert.match(await routes.innerText(),/New title/);
    await routes.selectOption(id);
    assert.equal(await page.getByRole('alert').count(),0);
    await button('Rotaya ekle ve kaydet').waitFor();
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
  await t.test('a route duplicate cannot erase the other labels while keep-link is selected',async()=>{
    await page.evaluate(()=>{
      window.shares.a.push({id:'two',url:'https://instagram.com/p/two',text:'📍 Galata Kulesi\n📍 Topkapı Sarayı',createdAt:Date.now()});
      window.dispatchEvent(new Event('online'));
    });
    const before=calls.length;
    await entry.click();
    await routes.selectOption(id);
    await button('Galata Kulesi').click();
    await page.locator('.mj-import-option').first().click();
    await page.getByText(/zaten rotanda.*2\. gün.*1 durak/).waitFor();
    assert.equal(await button('Listeden kaldır').count(),0);
    await button('Tamam').click();
    assert.equal(await page.evaluate(()=>window.shares.a.length),1);
    assert.equal(await page.evaluate(()=>window.state()[0].stops.length),1);
    assert.equal(calls.length,before);
  });
  await t.test('no route or location required, storage failure keeps the link, retry saves a private bookmark',async()=>{
    await page.context().setOffline(false);
    await page.evaluate(()=>window.show('c'));
    await entry.click();
    await button('Rota oluştur').waitFor();
    await noOverflow();
    if(process.env.IMPORT_EVIDENCE)await page.screenshot({animations:'disabled',path:resolve(process.env.IMPORT_EVIDENCE,engine+'-no-route.png')});
    await lookup();
    assert.deepEqual(calls.at(-1),{q:place.name,lang:'tr'});
    assert.deepEqual(await page.evaluate(()=>window.saved('c')),[]);
    const save=button('Kaydettiklerim’e ekle');
    await page.evaluate(()=>{
      window.setItem=Storage.prototype.setItem;
      Storage.prototype.setItem=()=>{throw Error('unavailable')};
    });
    await save.click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.evaluate(()=>window.shares.c.length),1);
    await page.evaluate(()=>{Storage.prototype.setItem=window.setItem});
    await save.click();
    await page.waitForFunction(()=>window.shares.c.length===0);
    const saved=await page.evaluate(()=>window.saved('c'));
    assert.equal(saved.length,1);
    assert.equal(saved[0].place.id,place.id);
    assert.doesNotMatch(JSON.stringify(saved),/tiktok|https:\/\/vm\.|📍/i);
    assert.deepEqual(await page.evaluate(()=>window.later()),[]);
    assert.deepEqual(await page.evaluate(()=>window.saved('b')),[]);
  });
  await t.test('from My places choose a route and day offline, leaving the original bookmark intact',async()=>{
    await page.context().setOffline(true);
    assert.equal(await page.evaluate(()=>window.action.label),'Yerlerim’de aç');
    await page.evaluate(()=>{window.seedLater();window.action.onClick()});
    const choose=button('Rotaya ekle');
    await choose.click();
    await routes.last().selectOption('3');
    assert.match(await routes.last().locator('option:checked').innerText(),/3\. gün.*1 Oca 2027.*0 durak/);
    await noOverflow();
    if(process.env.IMPORT_EVIDENCE)await page.screenshot({path:resolve(process.env.IMPORT_EVIDENCE,engine+'-later.png')});
    await button('Rotaya ekle ve kaydet').click();
    await page.waitForFunction(()=>window.later()[0].stops.length===1);
    assert.equal(await page.evaluate(()=>window.later()[0].stops[0].day),3);
    assert.equal(await page.evaluate(()=>window.saved('c').length),1);
    await choose.click();
    await page.getByText(/zaten rotanda/).waitFor();
    assert.equal(await button('Rotaya ekle ve kaydet').count(),0);
    await button('Kapat').click();
  });
  await t.test('Android foreground share refreshes once and search uses the Android provider',async()=>{
    await page.context().setOffline(false);
    await page.evaluate(()=>{window.Capacitor.getPlatform=()=>'android';window.show('b')});
    await page.waitForFunction(()=>window.eventName==='inboxChanged' && window.iosOwner==='b');
    await page.evaluate(()=>{
      window.shares.b.push({id:'web',text:'📍 Galata Kulesi',url:'https://example.org/venue',createdAt:Date.now()});
      window.receive();
    });
    await entry.click();
    await button('Haritada ara').click();
    await page.locator('.mj-import-option').first().waitFor();
    assert.deepEqual(calls.at(-1),{q:place.name,lang:'tr',openMap:'1'});
    await button('Daha sonra').click();
    await page.evaluate(()=>window.showSaved('c'));
    await page.waitForFunction(()=>window.receive===null);
  });
  await t.test('a multi-place share survives the first save, then closes without adding the same place twice',async()=>{
    await page.evaluate(()=>{
      window.shares.b=[{id:'multi',url:'https://www.instagram.com/p/abc',
        text:'📍 Galata Kulesi\n📍 Topkapı Sarayı #travel\n📍 @hidden',createdAt:Date.now()}];
      window.show('b');
    });
    await entry.click();
    await button('Galata Kulesi').click();
    await noOverflow();
    if(process.env.IMPORT_EVIDENCE)await page.screenshot({animations:'disabled',path:resolve(process.env.IMPORT_EVIDENCE,engine+'-multi.png')});
    await button('Haritada ara').click();
    allowAndroidPreview=true;
    await page.locator('.mj-import-option').first().click();
    const keep=page.getByRole('checkbox',{name:'Diğer yerler için bağlantıyı sakla'});
    assert.equal(await keep.isChecked(),true);
    await page.getByText('Harita açılamadı.',{exact:true}).waitFor();
    assert.ok(mapResources.length>0);
    await button('Kaydettiklerim’e ekle').click();
    await page.waitForFunction(()=>window.saved('b').length===1);
    assert.equal(await page.evaluate(()=>window.shares.b.length),1);
    await entry.click();
    await button('Galata Kulesi').click();
    await page.locator('.mj-import-option').first().click();
    await page.getByText('Bu mekân zaten kayıtlı.').waitFor();
    await keep.uncheck();
    await button('Tamam').click();
    await page.waitForFunction(()=>window.shares.b.length===0);
    assert.equal(await page.evaluate(()=>window.saved('b').length),1);
    assert.doesNotMatch(JSON.stringify(calls),/hidden|travel|instagram|private/);
  });
  await t.test('a draft only follows its link in the current sheet, without searching or persisting edits', async()=>{
    const before=calls.length;
    await page.evaluate(()=>{
      window.shares.b=[
        {id:'first',url:'https://maps.apple.com/?q=Galata+Kulesi',text:'',createdAt:Date.now()},
        {id:'second',url:'https://google.com/maps/place/Museum',text:'',createdAt:Date.now()-60000},
      ];
      window.dispatchEvent(new Event('online'));
    });
    await entry.click();
    await routes.waitFor();
    assert.equal(await name.inputValue(),'Galata Kulesi');
    await name.fill('Galata Kulesi Beyoğlu');
    await routes.selectOption('second');
    assert.equal(await name.inputValue(),'Museum');
    await name.fill('Museum Berlin');
    await routes.selectOption('first');
    assert.equal(await name.inputValue(),'Galata Kulesi Beyoğlu');
    await page.getByText(/Bağlantının silineceği tarih/).waitFor();
    await noOverflow();
    await button('Daha sonra').click();
    await entry.click();
    assert.equal(await name.inputValue(),'Galata Kulesi');
    assert.equal(calls.length,before);
    await button('Kapat').click();
  });
  await t.test('an unresolved owner on iOS resume locks the open sheet and preserves the original share',async()=>{
    const before=calls.length;
    await page.evaluate(()=>{
      window.Capacitor.getPlatform=()=>'ios';
      window.show('a');
    });
    await page.waitForFunction(()=>window.iosOwner==='a');
    await page.evaluate(()=>{
      window.shares.a=[{id:'protected',text:'📍 Galata Kulesi',url:'https://instagram.com/reel/test1/',createdAt:Date.now()}];
      window.dispatchEvent(new Event('online'));
    });
    await entry.click();
    await name.fill('Private edit');
    await page.evaluate(()=>{
      const share=window.Capacitor.Plugins.TravelShare;
      window.previousList=share.list;
      share.list=async()=>{ throw Error('Share inbox unavailable for this account'); };
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForFunction(()=>document.querySelector('.travel-share-entry')?.textContent.includes('tekrar yükle'));
    assert.equal(await page.locator('.share-places').count(),0,'Old content must not survive a failed owner recheck');
    assert.equal(await page.evaluate(()=>window.shares.a.length),1);
    await page.evaluate(()=>window.Capacitor.Plugins.TravelShare.list=window.previousList);
    await entry.click();
    await page.waitForFunction(()=>document.querySelector('.travel-share-entry strong')?.textContent==='1');
    await entry.click();
    assert.equal(await name.inputValue(),'Galata Kulesi');
    await button('Kapat').click();
    assert.equal(calls.length,before);
  });
  const nextPaint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const openFixture=async(owner,platform='ios',bookmark=false,url='https://example.invalid/post')=>{
    await page.evaluate(()=>window.hideInbox());
    await page.locator('#root:empty').waitFor({state:'attached'});
    await page.evaluate(({owner,platform,bookmark,place,url})=>{
      window.notices=[];
      window.iosOwner='';
      window.readCount=0;
      window.removeCount=0;
      window.finishRemoval=null;
      window.Capacitor.getPlatform=()=>platform;
      window.Capacitor.Plugins.TravelShare={...window.defaultBridge,
        list:args=>{window.readCount++;return window.defaultBridge.list(args);},
        remove:args=>{window.removeCount++;return window.defaultBridge.remove(args);},
      };
      window.shares[owner]=[{id:'fixture',url,text:'📍 Galata Kulesi',createdAt:Date.now()-60000}];
      if(bookmark)window.saveLocal(place,owner);
      window.show(owner);
    },{owner,platform,bookmark,place,url});
    await entry.click();
    await name.waitFor();
  };
  const holdRemoval=()=>page.evaluate(()=>{
    window.Capacitor.Plugins.TravelShare.remove=({owner,id})=>new Promise((resolve,reject)=>{
      window.removeCount++;
      window.finishRemoval=complete=>{
        if(!complete){reject(Error('device locked'));return;}
        window.shares[owner]=window.shares[owner].filter(row=>row.id!==id);
        resolve();
      };
    });
  });
  const askRemoval=()=>button('Listeden kaldır').click();
  const confirmHeldRemoval=async()=>{
    await holdRemoval();
    await askRemoval();await askRemoval();
    await page.waitForFunction(()=>!!window.finishRemoval);
  };
  await t.test('cancel keeps the draft, leaving the screen closes an open confirmation and returning never silently reopens it', async()=>{
    await openFixture('d');
    await name.fill('Private draft');
    await button('Listeden kaldır').focus();await page.keyboard.press('Enter');
    await button('Vazgeç').waitFor();
    assert.equal(await button('Vazgeç').evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Enter');await name.waitFor();
    assert.equal(await button('Listeden kaldır').evaluate(el=>el===document.activeElement),true);
    assert.equal(await name.inputValue(),'Private draft');
    await askRemoval();
    await page.evaluate(()=>window.show('d',false));
    await entry.waitFor({state:'detached'});
    await page.evaluate(()=>window.show('d'));
    await entry.waitFor();await nextPaint();
    assert.equal(await page.locator('.share-places').count(),0);
    assert.equal(await page.evaluate(()=>window.removeCount),0);
    await entry.click();
    assert.equal(await name.inputValue(),place.name);
    await button('Kapat').click();
  });
  await t.test('a recycled link identity cannot be removed using confirmation for the previous copy',async()=>{
    await openFixture('e');
    await askRemoval();
    await page.evaluate(()=>{
      window.shares.e=[{...window.shares.e[0],createdAt:Date.now(),text:'📍 Topkapı Sarayı'}];
    });
    await askRemoval();
    await page.waitForFunction(()=>window.readCount>=2);await nextPaint();
    assert.equal(await page.evaluate(()=>window.removeCount),0);
    assert.equal(await page.evaluate(()=>window.shares.e.length),1);
    await entry.click();
    assert.equal(await name.inputValue(),'Topkapı Sarayı');
    await button('Kapat').click();
  });
  await t.test('Android foreground notifications cannot bring back an in-flight removal or suppress a different new share',async()=>{
    await openFixture('f','android');
    await confirmHeldRemoval();
    const reads=await page.evaluate(()=>{
      const before=window.readCount;
      window.shares.f.push({id:'second',url:'https://example.invalid/later',text:'📍 Kapalıçarşı',createdAt:Date.now()});
      window.receive();
      return before;
    });
    await page.waitForFunction(before=>window.readCount>before,reads);
    await entry.waitFor();await nextPaint();
    const displayed=await entry.locator('strong').textContent();
    await page.evaluate(()=>window.finishRemoval(true));
    assert.equal(displayed,'1');
    await entry.click();
    assert.equal(await name.inputValue(),'Kapalıçarşı');
    await button('Kapat').click();
    assert.equal(await page.evaluate(()=>window.removeCount),1);
  });
  await t.test('late cleanup errors from a previous session stay out of the next session of the same account',async()=>{
    await openFixture('g');
    await confirmHeldRemoval();
    await page.evaluate(()=>{window.shares.i=[];window.show('i');});
    await page.waitForFunction(()=>window.iosOwner==='i');
    await page.evaluate(()=>window.show('g'));
    await entry.waitFor();
    await page.evaluate(()=>window.finishRemoval(false));await nextPaint();
    assert.deepEqual(await page.evaluate(()=>window.notices),[]);
    assert.equal(await page.evaluate(()=>window.shares.g.length),1);
    assert.deepEqual(await page.evaluate(()=>window.saved('i')),[]);
  });
  await t.test('Done on a previous bookmark cannot silently recreate a place deleted during review',async()=>{
    await openFixture('h','ios',true);
    await page.locator('.mj-import-option').first().click();
    await button('Tamam').waitFor();
    await page.evaluate(id=>window.removeLocal(id,'h'),place.id);
    assert.equal(await page.evaluate(()=>window.saved('h').length),0);
    await button('Tamam').click();await nextPaint();
    assert.equal(await page.evaluate(()=>window.saved('h').length),0);
    assert.equal(await page.evaluate(()=>window.shares.h.length),1);
    await page.getByRole('alert').waitFor();
    await noOverflow();
    if(process.env.IMPORT_EVIDENCE)await page.screenshot({animations:'disabled',path:resolve(process.env.IMPORT_EVIDENCE,engine+'-removed-elsewhere.png')});
    await button('Kaydettiklerim’e ekle').click();
    await page.waitForFunction(()=>window.shares.h.length===0);
    assert.equal(await page.evaluate(()=>window.saved('h').length),1);
    assert.equal(await page.evaluate(()=>window.removeCount),1);
  });
  await t.test('a failed link cleanup keeps the saved-place action and allows a retry without writing a second bookmark',async()=>{
    await openFixture('j');
    await lookup();
    await page.evaluate(()=>{
      window.Capacitor.Plugins.TravelShare.remove=async()=>{window.removeCount++;throw Error('locked');};
    });
    await button('Kaydettiklerim’e ekle').click();
    await page.waitForFunction(()=>window.notices.some(text=>text.includes('kaldırılamadı')));
    const outcome=await page.evaluate(()=>({
      saved:window.saved('j').length,links:window.shares.j.length,label:window.action?.label,
      notice:window.notices.at(-1),removals:window.removeCount,
    }));
    assert.equal(outcome.saved,1);assert.equal(outcome.links,1);
    assert.equal(outcome.removals,1);assert.equal(outcome.label,'Yerlerim’de aç');
    assert.match(outcome.notice,/Mekân kaydedildi.*kaldırılamadı/);
    await page.evaluate(()=>window.Capacitor.Plugins.TravelShare.remove=window.defaultBridge.remove);
    await entry.locator('strong').waitFor();
    await entry.click();
    await page.locator('.mj-import-option').first().click();
    await button('Tamam').click();
    await page.waitForFunction(()=>window.shares.j.length===0);
    assert.equal(await page.evaluate(()=>window.saved('j').length),1);
  });
  await t.test('a map name different from the caption remains selectable after saving the caption place offline',async()=>{
    const before=calls.length;
    await page.context().setOffline(true);
    await openFixture('k','ios',true,'https://maps.apple.com/place?name=Topkap%C4%B1+Saray%C4%B1&tracking=private');
    assert.equal(await name.inputValue(),place.name);
    assert.equal(await button('Topkapı Sarayı').count(),1);
    assert.equal(await button(place.name).count(),1);
    await noOverflow();
    if(process.env.IMPORT_EVIDENCE)await page.screenshot({animations:'disabled',path:resolve(process.env.IMPORT_EVIDENCE,engine+'-map-caption.png')});
    await page.locator('.mj-import-option').first().click();
    assert.equal(await page.getByRole('checkbox',{name:'Diğer yerler için bağlantıyı sakla'}).isChecked(),true);
    await button('Tamam').click();
    assert.equal(await page.evaluate(()=>window.shares.k.length),1);
    await entry.click();
    await button('Topkapı Sarayı').click();
    assert.equal(await name.inputValue(),'Topkapı Sarayı');
    await button('Daha sonra').click();
    assert.equal(calls.length,before);
    assert.equal(await page.evaluate(()=>window.saved('k').length),1);
  });
  await t.test('a temporarily missing Android bridge recovers both the inbox and foreground listener on retry',async()=>{
    await page.evaluate(()=>window.hideInbox());
    await page.locator('#root:empty').waitFor({state:'attached'});
    await page.evaluate(()=>{
      window.Capacitor.getPlatform=()=>'android';
      delete window.Capacitor.Plugins.TravelShare;
      window.receive=null;
      window.shares.l=[];
      window.show('l');
    });
    await entry.waitFor();
    assert.match(await entry.innerText(),/tekrar yükle/);
    await page.evaluate(()=>{window.Capacitor.Plugins.TravelShare={...window.defaultBridge};});
    await entry.click();
    await page.waitForFunction(()=>window.iosOwner==='l');
    await entry.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>typeof window.receive),'function');
    await page.evaluate(()=>{
      window.shares.l=[{id:'retried',text:'📍 Kız Kulesi',url:'https://example.invalid/retry',createdAt:Date.now()}];
      window.receive();
    });
    await entry.click();
    assert.equal(await name.inputValue(),'Kız Kulesi');
    await button('Daha sonra').click();
  });
  await t.test('links expire while reviewing, offline, without removing saved places or other drafts',async()=>{
    const before=calls.length;
    await page.evaluate(()=>window.showSaved('b'));
    await entry.waitFor({state:'detached'});
    await page.clock.install();
    await page.evaluate(()=>{
      window.Capacitor.getPlatform=()=>'ios';
      const cutoff=Date.now()-30*86400000;
      window.shares.b=[
        {id:'leaving',url:'https://www.instagram.com/p/test',text:'📍 Galata Kulesi',createdAt:cutoff+60000},
        {id:'staying',url:'https://vm.tiktok.com/demo/',text:'📍 British Museum',createdAt:Date.now()},
      ];
      window.show('b');
    });
    await entry.click();
    await routes.selectOption('leaving');
    await name.fill('Temporary private draft');
    await routes.selectOption('staying');
    await name.fill('British Museum London');
    await routes.selectOption('leaving');
    // A following input task must not still see the previous link or its draft.
    await page.evaluate(()=>{
      const expires=window.shares.b[0].createdAt+30*86400000;
      setTimeout(()=>{
        window.expiredStillVisible=!!document.querySelector('.share-places option[value="leaving"]') ||
          document.querySelector('.share-places input')?.value==='Temporary private draft';
      },Math.max(0,expires-Date.now()+1));
    });
    await page.clock.fastForward(61000);
    assert.equal(await routes.count(),0,'The expired Instagram link must disappear in the open sheet');
    assert.equal(await page.evaluate(()=>window.expiredStillVisible),false,'The next task must never receive an expired link or private draft');
    assert.equal(await name.inputValue(),'British Museum London');
    await page.evaluate(()=>{
      // Native IDs derive from the URL, so a re-share after expiry can reuse an ID.
      window.shares.b[0]={...window.shares.b[0],text:'📍 Topkapı Sarayı',createdAt:Date.now()};
      window.dispatchEvent(new Event('online'));
    });
    await page.clock.fastForward(200);
    await routes.waitFor();
    assert.equal(await name.inputValue(),'British Museum London','A new share cannot replace the current draft');
    await routes.selectOption('leaving');
    assert.equal(await name.inputValue(),'Topkapı Sarayı','An expired draft cannot carry over to a fresh share');
    await routes.selectOption('staying');
    assert.equal(await name.inputValue(),'British Museum London');
    await page.clock.fastForward(23*86400000);
    assert.equal(await name.inputValue(),'British Museum London');
    await page.clock.fastForward(8*86400000);
    await entry.waitFor({state:'detached'});
    await name.waitFor({state:'detached'});
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.clock.fastForward(200);
    assert.equal(await entry.count(),0,'An outdated native list cannot resurrect expired links');
    assert.equal(await page.evaluate(()=>window.saved('b').length),1);
    assert.equal(calls.length,before);
  });
  assert.deepEqual(errors,[]);
});
