import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';

const engines=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin='https://import.invalid';
const instagram='https://www.instagram.com/reel/DemoPost/?igsh=private';
const place={id:'node/17',source:'openstreetmap',kind:'place',category:'historic',name:'Galata Kulesi',address:'Beyoğlu, İstanbul',
  latitude:41.0256,longitude:28.9743,sourceUrl:'https://www.openstreetmap.org/node/17'};
const responses=[
  {...place,kind:'area',id:'relation/24',sourceUrl:'https://www.openstreetmap.org/relation/24'},
  {...place,id:'apple/I_MUSEUM',source:'apple',name:'Test POI',sourceUrl:'https://maps.apple.com/place?place-id=I_MUSEUM'},
  {...place,id:'node/88',sourceUrl:'https://unsafe.invalid/redirect'},
  place,
];

test('Social post to place review in four languages, with intercepted synthetic traffic only',async t=>{
  const {outputFiles}=await build({
    bundle:true, write:false, jsx:'automatic',outdir:'out',
    stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {SocialPlaceImport} from './src/components/SocialPlaceImport';
      import './src/components/map-journey-planner.css';
      const root = createRoot(document.getElementById('app'));
      window.show=(locale,openMap=false)=>{
        window.picks=[];
        root.render(<section className="mj-workspace">
          <SocialPlaceImport key={locale} locale={locale} openMap={openMap} center={{latitude:41,longitude:29}}
            localPlaces={()=>[window.localPlace]} onPick={place=>window.picks.push(place)}/>
        </section>);
      };
    `},
  });
  const browser=await engines[process.env.IMPORT_BROWSER || 'chromium'].launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:780}});
  page.setDefaultTimeout(4000);
  const calls=[], errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  let reply=()=>({json:{data:responses}});
  await page.route('**/*',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if(url.href===origin+'/') return route.fulfill({contentType:'text/html',body:'<!doctype html><main id="app"></main>'});
    if(url.origin!==origin||url.pathname!=='/api/maps/search'||req.method()!=='GET') {
      errors.push('Unexpected network request');
      return route.abort();
    }
    calls.push(Object.fromEntries(url.searchParams));
    return route.fulfill(await reply());
  });
  await page.goto(origin);
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text+
    'body{margin:0;padding:12px;font:15px sans-serif}button,input,textarea{font:inherit}body:has([data-theme=dark]){background:#1e2734}'});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  await page.evaluate(place=>{window.localPlace=place}, {...place,name:'Başçarşı',address:'Saraybosna'});
  const toggle=page.locator('.mj-social-import > button');
  const raw=page.locator('textarea'), input=page.locator('input'), submit=page.locator('button[type=submit]');
  const results=page.locator('.mj-import-option');
  const picks=()=>page.evaluate(()=>window.picks);
  const labels={tr:'Haritada ara',en:'Search the map',sq:'Kërko në hartë',ro:'Caută pe hartă'};
  for (const [locale,label] of Object.entries(labels)) {
    await t.test(locale+' URL handling, validation, explicit request, selection and reset',async()=>{
      const before=calls.length;
      const android=locale==='tr';
      await page.evaluate(({locale,android})=>{
        document.getElementById('app').dataset.theme=android?'dark':'light';
        window.show(locale,android);
      },{locale,android});
      await toggle.click();
      await raw.fill('https://instagram.com.invalid/p/foo');
      assert.equal(await input.count(),0);
      await raw.fill('https://maps.apple.com/place?name=Topkap%C4%B1+Saray%C4%B1&coordinate=41,28');
      assert.equal(await input.inputValue(),'Topkapı Sarayı');
      await raw.fill('https://www.google.com/maps/place/Galata+Kulesi/@41,28,15z');
      assert.equal(await input.inputValue(),'Galata Kulesi');
      await raw.fill('📍 Topkapı Sarayı\n📍 Galata Kulesi #city\n📍 @private\n'+instagram);
      assert.equal(await input.inputValue(),'');
      const choices=page.locator('.mj-import-labels button');
      assert.deepEqual(await choices.allTextContents(),['Topkapı Sarayı','Galata Kulesi']);
      await choices.last().click();
      assert.equal(await input.inputValue(),'Galata Kulesi');
      assert.equal(await choices.last().getAttribute('aria-pressed'),'true');
      assert.equal(calls.length,before);
      await raw.fill(instagram);
      assert.equal(await input.inputValue(),'');
      assert.equal(await submit.isDisabled(),true);
      for(const unsafe of ['test@example.invalid','@someone','0533 123 4567',instagram]){
        await input.fill(unsafe);
        assert.equal(await submit.isDisabled(),true);
      }
      await raw.fill('📍 Galata Kulesi #holiday\n'+instagram);
      assert.equal(await input.inputValue(),'Galata Kulesi');
      assert.equal(calls.length,before);
      assert.equal((await submit.textContent()).trim(),label);
      await input.fill('Galata Kulesi, İstanbul');
      await input.press('Enter');
      await results.first().waitFor();
      assert.equal(calls.length,before+1);
      assert.deepEqual(calls.at(-1),{q:'Galata Kulesi, İstanbul',lang:locale,lat:'41',lon:'29',...(android?{openMap:'1'}:{})});
      assert.equal(await results.count(),android?1:2);
      assert.deepEqual(await picks(),[]);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
      if(process.env.IMPORT_EVIDENCE && android) {
        await input.blur();
        await page.screenshot({path:resolve(process.env.IMPORT_EVIDENCE,'review-'+(process.env.IMPORT_BROWSER || 'chromium')+'.png'),fullPage:true});
      }
      await results.last().click();
      const selected=await picks();
      assert.equal(selected.length,1);
      assert.equal(selected[0].sourceUrl,place.sourceUrl);
      assert.doesNotMatch(JSON.stringify(selected),/private|instagram|#holiday/);
      await toggle.click();
      await toggle.click();
      assert.equal(await raw.inputValue(),'');
      assert.equal(await input.count(),0);
      await toggle.click();
    });
  }
  await t.test('Local matches need no network. Offline map failure keeps the editable search',async()=>{
    await toggle.click();
    const before=calls.length;
    await raw.fill('https://vm.tiktok.com/ShortId/\n📍 Başçarşı');
    await input.fill('Saraybosna, Bascarsi');
    assert.equal(await results.count(),1);
    await input.fill('Başçarşı');
    await results.first().click();
    assert.equal(calls.length,before);
    assert.equal((await picks()).at(-1).name,'Başçarşı');
    reply=()=>({status:503,json:{code:'offline'}});
    await submit.click();
    await page.getByRole('alert').waitFor();
    assert.equal(await input.inputValue(),'Başçarşı');
    assert.equal(await results.count(),1);
    assert.deepEqual(errors,[]);
  });
  await t.test('Editing the place cancels the old request and prevents stale selections',async()=>{
    const waiting=Promise.withResolvers(),started=Promise.withResolvers();
    reply=()=>{started.resolve();return waiting.promise};
    await input.fill('First Museum');
    await submit.click();
    await started.promise;
    await input.fill('Second Museum');
    waiting.resolve({json:{data:responses}});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await results.count(),0);
    assert.equal(await submit.isEnabled(),true);
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  });
  await t.test('local video selection does not submit, upload or overwrite a link draft',async()=>{
    const before=calls.length;
    await page.evaluate(()=>{
      window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'ios',
        Plugins:{TicketImport:{pickVideoPlaces:async()=>({labels:['📍 Galata Kulesi','📍 Topkapı Sarayı','@secret']})}}};
      window.show('tr',false);
    });
    await toggle.click();
    await raw.fill(instagram);
    await input.fill('Müze, İstanbul');
    await page.locator('.video-place-reader summary').click();
    await page.getByRole('button',{name:'Video seç',exact:true}).click();
    await page.getByRole('button',{name:'Topkapı Sarayı',exact:true}).click();
    assert.equal(await input.inputValue(),'Topkapı Sarayı');
    await input.fill('Topkapı Sarayı İstanbul');
    assert.equal(calls.length,before);
    reply=()=>({json:{data:[]}});
    await submit.click();
    await page.getByText(/Mekân bulunamadı/).waitFor();
    assert.deepEqual(calls.at(-1),{q:'Topkapı Sarayı İstanbul',lat:'41',lon:'29',lang:'tr'});
    await page.getByRole('button',{name:'Paylaşım bağlantısı ve açıklaması'}).click();
    assert.equal(await raw.inputValue(),instagram);
    assert.equal(await input.inputValue(),'Müze, İstanbul');
    assert.deepEqual(errors,[]);
  });
});
