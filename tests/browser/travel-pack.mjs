// Isolated UI, real map geometry and keyboard controls. No provider or account.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {basename,resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const browsers=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.PACK_BROWSER||'chromium';
const large=process.env.PACK_LARGE==='1';
const origin='https://packs.invalid';

const adapters={
  cityDestinations:`export const cityNameIndex=()=>[{names:['Paris'],countryCode:'FR',center:window.first}];`,
  offlineTrips:`export const readOfflineItineraries=()=>[{trip:{id:'attached',destinationCity:'London',destinationCode:'GB'},
    route:{mapJourney:{...window.attached,title:'London',updatedAt:'2026-12-02',stops:[window.stop(1,'London fixture',window.other)]}}}];`,
  mapJourneyStorage:`export const readMapJourneys=()=>({items:window.plan?[window.plan]:[],error:null});`,
  savedPlaces:`export const readSavedPlaces=()=>({items:[],error:null});`,
  travelAssistant:`
    export const storedQuote=()=>({rate:window.rate,date:'2026-12-15',fetchedAt:'2026-12-15T12:00:00Z'});
    export async function loadQuote(){window.refreshes++;return storedQuote();}`,
  openMapOffline:`
    export function subscribeOpenMapPacks(fn){
      window.addEventListener('test-map',fn);return ()=>window.removeEventListener('test-map',fn);
    }
    export async function listOpenMapPacks(includeUnavailable){
      const snapshot=window.maps.filter(map=>includeUnavailable||!map.unavailable);
      if(window.delayNext){window.delayNext=false;await new Promise(done=>window.release=done);}
      return snapshot;
    }
    export function downloadOpenMapRegion(input){
      window.requests.push({name:input.name,center:input.center,places:input.places,radius:input.radiusKm});
      return new Promise((done,fail)=>{
        input.signal.addEventListener('abort',()=>fail(Error('abort')),{once:true});
        window.complete=persist=>{
          const pack=window.region(input.center,input.radiusKm);
          if(persist){window.maps.push(pack);window.dispatchEvent(new Event('test-map'));}
          done(pack);
        };
      });
    }`,
};

test('Travel pack · independent trip copies, map scope, keyboard and foreground checks',async t=>{
  const {outputFiles}=await build({
    bundle:true,write:false,jsx:'automatic',outdir:'out',
    plugins:[{name:'isolated-pack',setup(api){
      api.onResolve({filter:/^\.\/capacitor$/},args=>{
        if(basename(args.importer)==='offlineTranslation.ts')return {path:'device',namespace:'fake-translation'};
      });
      api.onLoad({filter:/.*/,namespace:'fake-translation'},()=>({loader:'ts',contents:`
        export const nativePlatform=()=> 'android';
        export const plugin=()=>({
          status:async()=>({status:window.model}),
          prepare:async()=>{throw Error('No real models');},
        });
      `}));
      api.onLoad({filter:/\.css$/},async({path})=>{
        const result=await postcss([mobileTextScaling()]).process(readFileSync(path,'utf8'),{from:path});
        return {contents:result.css,loader:'css',resolveDir:resolve(path,'..')};
      });
      api.onLoad({filter:/\.ts$/},({path})=>{
        const contents=adapters[basename(path,'.ts')];
        if(contents)return {contents,loader:'ts'};
      });
    }}],
    stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
      import {createRoot} from 'react-dom/client';
      import {I18nProvider} from './src/lib/i18n';
      import {regionBounds} from '../lib/maps/open-map-resources';
      import './src/index.css';
      import './src/App.css';
      import './src/reference-theme.css';
      import './src/shared-shell.css';
      import './src/dark-theme.css';
      import './src/text-size.css';
      import {TravelPack} from './src/components/TravelPack';

      window.first={latitude:48.85,longitude:2.35};
      window.far={latitude:48.991234,longitude:2.371234};
      window.other={latitude:51.5,longitude:-.12};
      window.stop=(day,name,point)=>({id:name,day,order:1,note:'Test',fixedTime:'11:00',
        place:{name,id:'fixture/'+name,...point}});
      window.plan={title:'Paris · Circuit des musées et promenades historiques',id:'route',city:'Paris',
        center:window.first,updatedAt:'2026-12-12',dayCount:2,stops:[
          window.stop(1,'First stop',window.first),
          window.stop(1,'Second stop',window.far),
          window.stop(2,'Other day',window.other),
        ]};
      window.region=(p,r=1)=>({id:JSON.stringify(p),bounds:regionBounds(p.latitude,p.longitude,r),
        bytes:1000000,name:'Demo',createdAt:'2026-12-12T10:00:00Z'});
      window.attached=window.plan;
      window.maps=[window.region(window.first)];
      window.requests=[];window.tools=[];window.refreshes=0;window.model='installed';window.rate=40;
      window.resume=()=>window.dispatchEvent(new Event('pageshow'));
      window.connected=true;
      Object.defineProperty(navigator,'onLine',{get:()=>window.connected});
      const root=createRoot(document.getElementById('root'));
      root.render(<I18nProvider><TravelPack owner="test-owner" request={{journeyId:'route',day:1}}
        onClose={()=>root.unmount()} onTool={(...args)=>window.tools.push(args)}/></I18nProvider>);
    `},
  });
  const browser=await browsers[engine].launch();
  t.after(()=>browser.close());
  for(const [locale,width,theme,next] of [
    ['tr',320,'dark','Bu indirmeyle'], ['en',390,'light','After download'],
    ['sq',360,'light','Pas shkarkimit'], ['ro',320,'dark','După descărcare'],
  ]) await t.test(locale+' '+(large?'320×568 118%':width+'px')+' '+theme,async()=>{
    const page=await browser.newPage({locale,viewport:large?{width:320,height:568}:{width,height:740},
      serviceWorkers:'block',reducedMotion:large?'no-preference':'reduce'});
    page.setDefaultTimeout(4000);
    const errors=[];
    try {
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.href===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id="root"></div>'});
        if(url.origin===origin&&/^\/flags\/[a-z]{2}\.svg$/.test(url.pathname))return route.fulfill({path:resolve('mobile/public'+url.pathname)});
        errors.push('Unexpected external request');return route.abort();
      });
      await page.goto(origin);
      await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
      await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
      await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
      const sheet=page.locator('.travel-pack-sheet'), region=sheet.locator('.pack-region');
      const action=region.locator('button'), country=sheet.locator('.country-picker-trigger');
      const trip=sheet.locator('select').first(), day=sheet.locator('select').nth(1);
      const shot=async name=>{
        if(process.env.PACK_EVIDENCE)await page.screenshot({animations:'disabled',path:resolve(process.env.PACK_EVIDENCE,engine+'-'+locale+'-'+name+(large?'-large':'')+'.png')});
        assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('.sheet-body,.travel-pack,.pack-trip-choice,.pack-region,.pack-tools,.pack-region button,.pack-tools button'))
          .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth])),[]);
      };
      await sheet.waitFor();
      await region.locator('button:enabled').waitFor();
      const selectedName=sheet.locator('.pack-trip-choice > span').first();
      const size=()=>selectedName.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
      const normal=await size();
      if(large) {
        await page.evaluate(()=>document.documentElement.dataset.textSize='large');
        assert.ok(Math.abs((await size())/normal-1.18)<.001);
      }
      await trip.focus();
      assert.equal(await trip.evaluate(el=>el===document.activeElement),true);
      assert.equal(await selectedName.innerText(),'Paris · Circuit des musées et promenades historiques');
      assert.equal(await trip.inputValue(),'plan:route');
      assert.match(await country.locator('img').getAttribute('src'),/fr\.svg$/);
      assert.match(await sheet.locator('.pack-language').innerText(),/→ Français/);
      assert.match(await region.innerText(),/1\/2/);
      assert.ok((await region.innerText()).includes(next+' · 2/2'));
      assert.equal(await region.getAttribute('data-ready'),null);
      await shot('partial');
      assert.equal(await sheet.locator('.pack-trip-choice').evaluateAll(choices=>choices.every(choice=>{
        const arrow=choice.querySelector('svg').getBoundingClientRect();
        return document.elementFromPoint(arrow.left+arrow.width/2,arrow.top+arrow.height/2)===choice.querySelector('select');
      })),true);
      await page.keyboard.press('Tab');
      assert.equal(await day.evaluate(el=>el===document.activeElement),true);
      await page.keyboard.press('Tab');
      assert.equal(await country.evaluate(el=>el===document.activeElement),true);
      await country.press('Enter');
      const search=page.locator('.country-picker-dialog input');
      await search.fill('DEU');
      await search.press('Enter');
      await search.waitFor({state:'hidden'});
      assert.match(await country.locator('img').getAttribute('src'),/de\.svg$/);
      await sheet.locator('.pack-tools button').first().press('Enter');
      assert.deepEqual(await page.evaluate(()=>window.tools),[['safety','DE']]);
      await trip.selectOption('trip:attached');
      assert.match(await country.locator('img').getAttribute('src'),/gb\.svg$/);
      assert.match(await sheet.locator('ol').innerText(),/London fixture/);
      await trip.selectOption('plan:route');
      await day.selectOption('2');
      assert.match(await sheet.locator('ol').innerText(),/Other day/);
      await day.selectOption('1');
      assert.equal(await page.evaluate(()=>window.requests.length),0);
      await action.press('Enter');
      await region.locator('.pack-cancel').waitFor();
      assert.ok(await day.isDisabled()&&await trip.isDisabled()&&await country.isDisabled());
      const request=await page.evaluate(()=>window.requests[0]);
      assert.deepEqual(request.center,{latitude:48.99,longitude:2.37});
      assert.deepEqual(request.places,[]);
      assert.doesNotMatch(request.name,/Paris|London|stop/);
      await action.press('Enter');
      await region.locator('.pack-cancel').waitFor({state:'hidden'});
      assert.equal(await region.locator('[role=alert]').count(),0);
      await action.press('Enter');
      await page.evaluate(()=>window.complete(false));
      await region.getByRole('alert').waitFor();
      await action.press('Enter');
      await page.evaluate(()=>window.complete(true));
      await sheet.locator('.pack-region[data-ready=true]').waitFor();
      assert.match(await region.innerText(),/2\/2/);
      assert.equal(await region.getByRole('alert').count(),0);
      assert.equal(await page.evaluate(()=>window.requests.length),3);
      await page.evaluate(()=>{
        window.connected=false;
        window.dispatchEvent(new Event('offline'));
      });
      await action.press('Enter');
      assert.deepEqual(await page.evaluate(()=>window.tools.at(-1)),['offline','FR']);
      await shot('saved');
      await page.evaluate(()=>{
        window.delayNext=true;
        window.resume();
        window.maps=[window.maps[0],window.region(window.other),{id:'damaged',name:'Test',unavailable:true}];
        window.model='supported';window.rate=44;
        window.connected=true;window.resume();
        window.release();
      });
      await region.locator('p').filter({hasText:'1/2'}).waitFor();
      assert.equal(await region.getAttribute('data-ready'),null);
      assert.equal(await action.count(),0);
      assert.match(await region.innerText(),/3/);
      assert.match(await sheet.locator('.pack-rate').innerText(),/44/);
      assert.equal(await page.evaluate(()=>window.requests.length),3);
      await shot('limit');
      await day.selectOption('2');
      await page.evaluate(()=>{
        window.plan={...window.plan,updatedAt:'2026-12-14',dayCount:1,stops:[window.stop(1,'Updated stop',window.first)]};
        window.resume();
      });
      await sheet.locator('ol').filter({hasText:'Updated stop'}).waitFor();
      assert.equal(await trip.inputValue(),'plan:route');
      assert.match(await sheet.locator('ol').innerText(),/Updated stop/);
      assert.equal(await sheet.locator('select').count(),1);
      await page.evaluate(()=>{window.plan=null;window.resume();});
      await sheet.locator('ol').waitFor({state:'detached'});
      assert.equal(await trip.inputValue(),'');
      assert.equal(await sheet.locator('ol').count(),0);
      assert.equal(await country.locator('img').count(),0);
      assert.equal(await sheet.locator('.travel-pack-empty').count(),0);
      await page.keyboard.press('Escape');
      await sheet.waitFor({state:'hidden'});
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  });
});
