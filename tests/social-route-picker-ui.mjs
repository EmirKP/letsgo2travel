import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://social-picker.invalid';
const engine = process.env.IMPORT_BROWSER || 'chromium';
const fixture = {
  source:'openstreetmap', id:'node/107', sourceUrl:'https://www.openstreetmap.org/node/107',
  kind:'place', category:'museum', name:'Demo Museum', address:'Demo Square 1', latitude:41.01, longitude:29.02,
};

test('Community picker confirms real map stops and never saves a generated summary as an itinerary', async t => {
  const {outputFiles} = await build({
    bundle:true, write:false, outdir:'out', jsx:'automatic',
    define:{__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
    stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import {I18nProvider} from './src/lib/i18n';
      import {SocialRoutePicker} from './src/components/SocialRoutePicker';
      import {createMapJourney, mapJourneyToSavedRoute, mapJourneyFromSavedRoute} from './src/lib/mapJourney';
      import {saveMapJourney} from './src/lib/mapJourneyStorage';
      import {saveTravelPlace} from './src/lib/savedPlaces';
      import {mapPlaceForReview} from './src/lib/socialPlaceImport';
      import './src/index.css';
      import './src/App.css';
      import './src/shared-shell.css';
      import './src/dark-theme.css';

      const root=createRoot(document.getElementById('root'));
      const key='l2t.mobile.saved-routes.v1.guest';
      const first=mapJourneyToSavedRoute(createMapJourney({city:'Test City',startDate:'2027-01-01',center:{latitude:41,longitude:29},dayCount:2}));
      const other={id:'legacy',createdAt:'2026-10-11T00:00:00.000Z',input:{},plan:{routes:[{
        name:'Test City',cityOrRegion:'Test City',country:'Demo',dailyPlan:['Morning','Evening']
      }]}};
      window.plans=()=>JSON.parse(localStorage.getItem(key));
      window.replace=items=>localStorage.setItem(key,JSON.stringify(items));
      window.change=()=>{const current=window.plans();current[0].plan.routes[0].mapJourney.budgetNote='New note';window.replace(current);};
      window.read=()=>mapJourneyFromSavedRoute(window.plans().find(plan=>plan.id===first.id));
      window.resave=()=>saveMapJourney(window.read(),null,'en');
      window.bookmark=value=>saveTravelPlace(mapPlaceForReview(value,new Date().toISOString()),null);
      window.replace([first,other]);
      window.saves=window.notices=window.closes=window.created=0;
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){
        if(k===key){
          if(window.refuse)throw new DOMException('synthetic','QuotaExceededError');
          window.saves++;
        }
        return set.call(this,k,v);
      };
      let sequence=0;
      window.show=(name='Demo Museum')=>flushSync(()=>root.render(<I18nProvider><SocialRoutePicker key={++sequence} ownerId={null}
        place={{name,lat:7,lng:8,countryCode:'XX'}} onClose={()=>window.closes++}
        onNotice={()=>window.notices++} onCreate={place=>{window.created++;window.createdPlace=place;}}/></I18nProvider>));
      window.show();
    `},
  });
  const browser = await pw[engine].launch();
  t.after(()=>browser.close());
  for (const [locale,width,theme,add] of [
    ['tr',320,'dark','Bu güne ekle'],['en',390,'light','Add to this day'],
    ['sq',360,'dark','Shto në këtë ditë'],['ro',430,'light','Adaugă la această zi'],
  ]) await t.test(locale+' · map, retry, duplicate, stale selection, text and broken library', async()=>{
    const page=await browser.newPage({locale,viewport:{width,height:760},reducedMotion:'reduce',serviceWorkers:'block'});
    page.setDefaultTimeout(4500);
    const calls=[], errors=[];
    const android=locale==='sq';
    const shot=async label=>{
      assert.equal(await page.locator('.sheet-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      if(process.env.IMPORT_EVIDENCE)await page.screenshot({animations:'disabled',
        path:resolve(process.env.IMPORT_EVIDENCE,'picker-'+engine+'-'+locale+'-'+label+'.png')});
    };
    try{
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',async route=>{
        const request=route.request(), url=new URL(request.url());
        if(url.href===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id="root"></div>'});
        if(url.origin!==origin||url.pathname!=='/api/maps/search'||request.method()!=='GET'){
          errors.push('Unexpected request');return route.abort();
        }
        calls.push(Object.fromEntries(url.searchParams));
        const area={...fixture,kind:'area',id:'node/108',sourceUrl:'https://www.openstreetmap.org/node/108'};
        delete area.category;
        return route.fulfill({json:{data:[area,{...fixture,sourceUrl:'https://unsafe.invalid/place'},fixture]}});
      });
      await page.goto(origin);
      await page.evaluate(({theme,android})=>{
        document.documentElement.dataset.theme=theme;
        window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>android?'android':'ios'};
      },{theme,android});
      await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
      await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
      const picker=page.locator('.sheet'), route=picker.locator('select').first(), day=picker.locator('select').nth(1);
      const search=picker.locator('input'), result=picker.locator('.mj-import-option');
      const save=picker.getByRole('button',{name:add,exact:true}), back=picker.getByRole('button',{
        name:({tr:'Başka yer seç',en:'Choose another place',sq:'Zgjidh një vend tjetër',ro:'Alege alt loc'})[locale],exact:true,
      });
      const alert=picker.getByRole('alert');
      const counts=()=>page.evaluate(()=>[window.saves,window.notices,window.closes,window.created]);
      await search.waitFor();
      assert.equal(await search.inputValue(),'Demo Museum');
      assert.equal(await picker.locator('textarea').count(),0);
      assert.equal(await save.count(),0);
      assert.equal(calls.length,0);
      assert.equal(new Set(await route.locator('option').allTextContents()).size,2);
      await search.press('Enter');
      await result.first().waitFor();
      assert.equal(await result.count(),1);
      assert.deepEqual(calls,[{q:'Demo Museum',lang:locale,lat:'41',lon:'29',...(android?{openMap:'1'}:{})}]);
      await shot('search');
      await result.press('Enter');
      await save.waitFor();
      assert.deepEqual(await counts(),[0,0,0,0]);
      assert.equal(await picker.locator('h2').evaluate(el=>document.activeElement===el),true);
      await back.click();
      assert.equal(await search.inputValue(),'Demo Museum');
      await result.click();
      await day.selectOption('1');
      const review=await picker.locator('.share-place-review').evaluate(el=>({
        text:el.textContent, routeFollows:Boolean(el.nextElementSibling?.querySelector('select')),
      }),null,{timeout:1800});
      assert.ok(review.text.includes('Demo Museum') && review.text.includes('Demo Square 1') && review.routeFollows);
      for (const select of [route,day]) {
        const style=await select.evaluate(el=>{
          const css=getComputedStyle(el);
          return {appearance:css.appearance, arrow:css.backgroundImage!=='none', height:el.getBoundingClientRect().height};
        });
        assert.equal(style.appearance,'none');
        assert.ok(style.arrow && style.height>=44);
      }
      await shot('confirm');
      await page.evaluate(()=>{window.refuse=true;});
      await save.click();
      await alert.waitFor();
      assert.deepEqual(await counts(),[0,0,0,0]);
      assert.equal(await day.inputValue(),'1');
      await page.evaluate(()=>{window.refuse=false;});
      await save.evaluate(button=>{button.click();button.click();});
      assert.deepEqual(await counts(),[1,1,1,0]);
      const map=await page.evaluate(()=>window.read());
      assert.equal(map.stops.length,1);
      assert.equal(map.stops[0].day,2);
      assert.equal(map.stops[0].place.id,fixture.id);
      assert.equal(map.stops[0].place.latitude,fixture.latitude);
      assert.equal(map.stops[0].place.longitude,fixture.longitude);
      assert.deepEqual(await page.evaluate(()=>window.plans()[1].plan.routes[0].dailyPlan),['Morning','Evening']);
      await page.evaluate(()=>window.resave());
      assert.deepEqual(await page.evaluate(()=>window.read()),map);
      // A saved local match is enough to review the same place again offline.
      await page.evaluate(value=>{window.bookmark(value);window.show();},fixture);
      await result.waitFor();
      await result.click();
      await picker.getByRole('status').waitFor();
      assert.equal(await save.count(),0);
      assert.equal(calls.length,1);
      await shot('duplicate');
      await page.evaluate(value=>window.bookmark({...value,id:'node/109',sourceUrl:'https://www.openstreetmap.org/node/109',name:'Demo Park'}),fixture);
      // The reviewed match may refine the post's generic name. A new route
      // should start with this visible name, never the original coordinates.
      await page.evaluate(()=>window.show('Demo'));
      await result.filter({hasText:'Demo Park'}).click();
      await picker.locator('.secondary-wide').last().click();
      assert.deepEqual(await page.evaluate(()=>window.createdPlace),{name:'Demo Park'});
      await page.evaluate(()=>window.show('Demo Park'));
      await result.click();
      await page.evaluate(()=>window.change());
      const changed=await counts();
      await save.click();
      await alert.waitFor();
      assert.deepEqual(await counts(),changed);
      assert.equal(await route.inputValue(),'');
      assert.equal((await page.evaluate(()=>window.read())).budgetNote,'New note');
      assert.equal((await page.evaluate(()=>window.read())).stops.length,1);
      await route.selectOption(JSON.stringify(['legacy',0]));
      await day.selectOption('1');
      await save.click();
      assert.deepEqual(await page.evaluate(()=>window.plans()[0].plan.routes[0].dailyPlan),['Morning','Evening\n• Demo Park']);
      await page.evaluate(()=>window.show('DEMO   PARK'));
      await day.selectOption('1');
      const snapshot=await counts();
      await save.click();
      await alert.waitFor();
      assert.deepEqual(await counts(),snapshot);
      await page.evaluate(()=>{window.keep=window.plans();window.replace([null]);window.show();});
      await route.waitFor({state:'detached'});
      await alert.waitFor();
      assert.deepEqual(await page.evaluate(()=>window.plans()),[null]);
      await page.evaluate(()=>window.replace(window.keep));
      await picker.locator('.secondary-wide').first().click();
      await route.waitFor();
      const retry=await counts();
      await picker.locator('.secondary-wide').last().evaluate(button=>{button.click();button.click();});
      assert.deepEqual(await counts(),[retry[0],retry[1],retry[2]+1,retry[3]+1]);
      assert.equal(calls.length,1);
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  });
});
