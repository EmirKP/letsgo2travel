// Real Home, storage, progress, summary and travel card. Only isolated sample trips.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {basename, resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://active-home.invalid';
const isolated={name:'synthetic-day',setup(builder){
  builder.onLoad({filter:/\.css$/},async({path})=>{
    const result=await postcss([mobileTextScaling()]).process(readFileSync(path,'utf8'),{from:path});
    return {contents:result.css,loader:'css',resolveDir:resolve(path,'..')};
  });
  const services={
    'TravelDay.tsx':{
      '../lib/api':'export const getTravelNow=options=>window.weather(options)',
      '../lib/supabaseData':'export const updateCockpitTrip=(...args)=>window.confirmTrip(...args)',
      '../lib/liveActivity':'export const finishFlightReminders=async()=>{}',
      '../lib/journeyLiveActivity':'export const endJourneyLiveActivity=async()=>{}',
    },
    'HomeScreen.tsx':{
      '../lib/supabaseData':'export const listCockpitTrips=()=>window.tripList()',
    },
    'useTravelDay.ts':{
      '../lib/cockpitJourney':'export const readCockpitJourney=async()=>window.detail',
      '../lib/tripCollaboration':'export const getTripCollaboration=async()=>null',
    },
  };
  builder.onResolve({filter:/^\.\.\/lib\//},args=>{
    const source=services[basename(args.importer)]?.[args.path];
    if(source)return {path:source,namespace:'stub'};
  });
  builder.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:path}));
}};

const {outputFiles}=await build({
  bundle:true,write:false,outdir:'.',jsx:'automatic',minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin}),'__TRIP_REHEARSAL__':'false'},
  plugins:[isolated],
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
    import {HomeScreen} from './src/screens/HomeScreen';
    import {cacheTripList,cacheTripDetails,readOfflineTrips} from './src/lib/offlineTrips';
    import {mapJourneyToSavedRoute} from './src/lib/mapJourney';
    import {readMapJourneys,saveMapJourney} from './src/lib/mapJourneyStorage';
    import {startJourneyProgress,completeJourneyStop,readStoredJourneyProgress} from './src/lib/journeyProgress';
    const {account,count,completed,city,stop,day,total,online}=window.scenario;
    const owner=account?'example-owner':null;
    const now=Date.parse('2026-12-29T12:00:00.000Z');
    Date.now=()=>now;
    const iso=new Date(now).toISOString();
    const date=offset=>new Date(now+offset*86400000).toISOString().slice(0,10);
    const center={latitude:48.85,longitude:2.35};
    const plan={
      version:1,id:'example-plan',title:'My itinerary',city,center,startDate:date(1-day),
      pace:'balanced',createdAt:iso,updatedAt:iso,dayCount:total,interests:[],budgetNote:'',accommodation:null,
      stops:Array.from({length:count},(_,order)=>({
        id:'stop-'+order,order,day,note:'',priority:'normal',sourceUrl:null,fixedTime:'10:15',durationMinutes:45,
        place:{...center,id:'node/'+(order+1),category:'museum',name:stop+' '+(order+1),address:'Sample road',
          sourceUrl:'https://www.openstreetmap.org/node/'+(order+1),website:null,description:null,
          fetchedAt:iso,hours:null,free:null,accessible:null,representedCountry:null}
      }))
    };
    const trip={userId:owner,id:'example-trip',status:'active',startDate:plan.startDate,endDate:date(total-day),
      destinationCity:city,destinationCode:'FR',destinationCountry:'France',destinationIata:'CDG',
      appLanguage:'tr',checklistItems:[],updatedAt:iso,createdAt:iso};
    window.detail={ownerId:owner,tripId:trip.id,updatedAt:iso,budget:null,route:{
      kind:'saved-route',ownerId:owner,sourceRouteId:plan.id,sourceSavedAt:iso,routeIndex:0,
      input:null,route:mapJourneyToSavedRoute(plan,'tr').plan.routes[0]}};
    window.calls={weather:[],visits:[],lists:0,writes:0};
    let latest=trip;
    window.tripList=async()=>{
      window.calls.lists++;
      const snapshot=latest;
      if(window.holdList)return new Promise(resolve=>{
        window.releaseList=(extra=false)=>resolve(extra?[snapshot,{...snapshot,id:'another',destinationCity:'Lyon',
          status:'upcoming',startDate:date(40),endDate:date(43)}]:[snapshot]);
      });
      return [snapshot];
    };
    window.confirmTrip=async(id,tripId,changes)=>{
      if(!account||id!==owner||tripId!==trip.id||changes.status!=='completed')throw Error('unexpected update');
      window.calls.writes++;
      latest={...latest,...changes,updatedAt:new Date(now+1000).toISOString()};
      return latest;
    };
    window.weather=async({locale})=>{
      window.calls.weather.push({online:navigator.onLine,locale});
      if(!navigator.onLine)throw new TypeError('offline');
      const temperature=window.holdWeather?7:18;
      if(window.holdWeather)await new Promise(resolve=>{window.releaseWeather=resolve;});
      return {data:{weather:{temperature,weatherCode:2,timeZone:'Europe/Paris',localTime:'2026-12-29T13:00',
        description:{tr:'Parçalı bulutlu',en:'Partly cloudy',sq:'Pjesërisht me re',ro:'Parțial noros'}[locale]}}};
    };
    if(account){
      if(!cacheTripList(owner,[trip])||!cacheTripDetails(owner,trip.id,window.detail))throw Error('invalid cached trip');
    }else saveMapJourney(plan,null,'tr');
    window.current=()=>({routes:readMapJourneys(owner).items.length,
      progress:readStoredJourneyProgress(owner),cache:readOfflineTrips(owner).length});
    startJourneyProgress(owner,plan,day);
    window.complete=n=>completeJourneyStop(owner,plan,day,'stop-'+n,true);
    for(let i=0;i<completed;i++)window.complete(i);
    const root=createRoot(document.getElementById('root'));
    const noop=()=>{};
    function Fixture({online,refresh}){
      const {locale,setLocale}=useI18n();
      window.chooseLanguage=setLocale;
      return <div className="app-shell editorial-app shared-shell view-home" data-language={locale}>
        <main className="app-content" tabIndex={-1}><HomeScreen user={owner?{id:owner}:null} ownerId={owner}
          accessToken={owner?'synthetic':''} online={online} refreshToken={refresh} onNavigate={noop}
          onOpenTravelPack={intent=>window.calls.visits.push(['pack',intent])}
          onOpenDay={intent=>window.calls.visits.push(['day',intent])} onOpenTrip={noop}
          onOpenCommunity={noop} onSurprise={noop} onBuildRoute={noop} onNotice={noop}/>
        </main>
      </div>;
    }
    let active=online,refresh=0;
    window.draw=(next=active,reload=false)=>{
      active=next;
      if(reload)refresh++;
      root.render(<I18nProvider><Fixture online={active} refresh={refresh}/></I18nProvider>);
    };
    window.draw();
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));
const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
async function open(browser,options={}){
  const cfg={locale:'tr',theme:'dark',motion:'reduce',size:'large',width:320,height:568,account:false,
    city:'Paris',stop:'Sample museum',day:3,total:3,count:4,completed:3,online:false,...options};
  const {locale,theme,motion,width,height}=cfg;
  const page=await browser.newPage({locale,viewport:{width,height},timezoneId:'UTC',colorScheme:theme,reducedMotion:motion,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(4500);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin){
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'});
      if(/^\/flags\/[a-z]{2}\.svg$/.test(url.pathname))return route.fulfill({path:resolve('mobile/public',url.pathname.slice(1))});
      const asset=assets.get(url.pathname);
      if(asset)return route.fulfill({body:Buffer.from(asset.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':url.pathname.endsWith('.png')?'image/png':'image/webp'});
    }
    errors.push('unexpected '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.context().setOffline(!cfg.online);
  await page.evaluate(cfg=>{
    window.scenario=cfg;
    window.holdWeather=cfg.holdWeather;
    localStorage.setItem('l2t-language-v1',cfg.locale);
    document.documentElement.dataset.theme=cfg.theme;
    document.documentElement.dataset.textSize=cfg.size;
  },cfg);
  await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
  const card=page.locator('.td-day');
  const go=page.locator('.td-main .td-go'),review=page.locator('.td-review');
  const finish=page.locator('.td-closure .td-go');
  const connect=async online=>{
    await page.context().setOffline(!online);
    await page.evaluate(online=>window.draw(online),online);
    await paint(page);
  };
  const close=async()=>{await page.close();assert.deepEqual(errors,[]);};
  await card.locator('.td-progress').waitFor().catch(e=>{throw errors.length?Error(JSON.stringify(errors)):e;});
  await paint(page);
  return {page,card,go,review,finish,connect,close,errors};
}

for(const engine of ['chromium','webkit'])test(engine+' · Home and active trip',async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());
  await t.test('city strip keeps one credit list, a compact heading and complete place labels',async()=>{
    const {page,close}=await open(browser,{width:390,size:'normal',online:true});
    const section=page.locator('.rh-city-discovery');
    const bar=section.locator('.rh-city-section-bar');
    await section.scrollIntoViewIfNeeded();
    assert.ok((await bar.boundingBox()).height<=48);
    assert.equal(await page.locator('.reference-home .city-photo-credits').count(),1);
    const controls=section.locator('.rh-city-sort button');
    const evidence=process.env.DISCOVERY_EVIDENCE;
    for(const [index,count] of [[0,10],[1,50]]){
      if(index)await controls.nth(index).press('Enter');
      const cards=section.locator('.rh-city-card');
      assert.equal(await cards.count(),count);
      await section.locator('.rh-city-tile:first-child img').evaluate(img=>img.decode());
      if(evidence) {
        await section.scrollIntoViewIfNeeded();
        const box=await section.boundingBox();
        await page.screenshot({path:resolve(evidence,engine+'-cities-'+count+'.png'),
          clip:{x:0,y:box.y-4,width:390,height:box.height+8}});
      }
      await page.setViewportSize({width:320,height:568});
      await page.evaluate(()=>document.documentElement.dataset.textSize='large');
      for(const locale of ['tr','en','ro','sq']){
        await page.evaluate(lang=>window.chooseLanguage(lang),locale);
        await page.locator('[data-language='+locale+']').waitFor();
        await paint(page);
        const layout=await section.evaluate(root=>{
          const cards=[...root.querySelectorAll('.rh-city-card')];
          const problems=cards.filter(card=>{
            const box=card.getBoundingClientRect();
            const caption=card.querySelector('.rh-city-caption');
            const title=caption.querySelector('strong');
            const country=document.getElementById(card.getAttribute('aria-describedby'));
            return !country?.textContent || caption.scrollWidth>caption.clientWidth+1 ||
              caption.getBoundingClientRect().top<box.top+40 || title.scrollWidth>title.clientWidth+1;
          });
          return {bad:problems.map(el=>el.textContent),widths:new Set(cards.map(el=>el.offsetWidth)).size,
            heights:new Set(cards.map(el=>el.offsetHeight)).size,overflow:document.documentElement.scrollWidth>innerWidth};
        });
        assert.deepEqual(layout,{bad:[],widths:1,heights:1,overflow:false},locale+' '+JSON.stringify(layout));
      }
      await page.evaluate(()=>{window.chooseLanguage('tr');document.documentElement.dataset.textSize='normal';});
      await page.setViewportSize({width:390,height:568});
      await page.locator('[data-language=tr]').waitFor();
    }
    await close();
  });
  await t.test('an offline itinerary waits for the network before requesting weather, then fetches once',async()=>{
    const {page,card,connect,close}=await open(browser);
    assert.equal(await page.evaluate(()=>navigator.onLine),false);
    assert.deepEqual(await page.evaluate(()=>window.calls.weather),[]);
    await connect(true);
    await card.locator('.td-weather').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.calls.weather),[{online:true,locale:'tr'}]);
    assert.match(await card.innerText(),/18°C/);
    await close();
  });
  await t.test('a slow weather response from a disconnected session cannot replace the fresh one',async()=>{
    const {page,card,connect,close}=await open(browser,{online:true,holdWeather:true});
    await page.waitForFunction(()=>!!window.releaseWeather);
    await connect(false);
    await page.evaluate(()=>{window.holdWeather=false;});
    await connect(true);
    await page.evaluate(()=>window.releaseWeather());
    await card.locator('.td-weather').waitFor();
    await paint(page);
    assert.match(await card.locator('.td-weather').innerText(),/18°C/);
    assert.equal(await page.evaluate(()=>window.calls.weather.length),2);
    await close();
  });
  await t.test('reconnecting in the background defers one weather read until Home is visible',async()=>{
    const {page,card,connect,close}=await open(browser);
    await page.evaluate(()=>{
      window.visibility=hidden=>{
        Object.defineProperty(document,'hidden',{value:hidden,configurable:true});
        Object.defineProperty(document,'visibilityState',{value:hidden?'hidden':'visible',configurable:true});
        document.dispatchEvent(new Event('visibilitychange'));
      };
      window.visibility(true);
    });
    await connect(true);
    assert.deepEqual(await page.evaluate(()=>window.calls.weather),[]);
    await page.evaluate(()=>{window.visibility(false);window.visibility(false);});
    await paint(page);
    assert.deepEqual(await page.evaluate(()=>window.calls.weather),[{online:true,locale:'tr'}]);
    await card.locator('.td-weather').waitFor();
    await close();
  });
  await t.test('a confirmed last day cannot be resurrected by a trip list that began before confirmation',async()=>{
    const {page,go,finish,close}=await open(browser,{account:true,online:true,completed:4});
    await page.evaluate(()=>{window.holdList=true;window.draw(true,true);});
    await page.waitForFunction(()=>!!window.releaseList);
    await go.press('Enter');
    await finish.press('Enter');
    await page.locator('.td-finish-cover.is-finished').waitFor();
    await finish.press('Enter');
    await page.locator('.rh-hero').waitFor();
    await page.evaluate(()=>window.releaseList());
    await paint(page);
    assert.equal(await page.evaluate(()=>window.calls.writes),1);
    assert.equal(await page.locator('.td-day,.rh-has-trip').count(),0);
    assert.equal(await page.evaluate(()=>window.current().cache),0);
    await close();
  });
  await t.test('the late list can still bring in a different trip after confirmation',async()=>{
    const {page,go,finish,close}=await open(browser,{account:true,online:true,completed:4});
    await page.evaluate(()=>{window.holdList=true;window.draw(true,true);});
    await page.waitForFunction(()=>!!window.releaseList);
    await go.press('Enter');
    await finish.press('Enter');
    await page.locator('.td-finish-cover.is-finished').waitFor();
    await page.evaluate(()=>window.releaseList(true));
    await paint(page);
    await finish.press('Enter');
    await page.locator('.rh-hero').waitFor();
    assert.match(await page.locator('#rh-personal-title').innerText(),/Lyon/);
    assert.equal(await page.evaluate(()=>window.current().cache),1);
    assert.equal(await page.evaluate(()=>window.calls.writes),1);
    await close();
  });
  await t.test('the last stop enables Finish and the guest can return to Discover with keyboard focus',async()=>{
    const {page,go,finish,review,close}=await open(browser,{locale:'en'});
    assert.equal(await review.count(),0);
    await go.press('Enter');
    assert.deepEqual(await page.evaluate(()=>window.calls.visits),[['day',{journeyId:'example-plan',day:3}]]);
    await page.evaluate(()=>window.complete(3));
    await review.waitFor();
    assert.match(await go.innerText(),/Finish trip/);
    await go.press('Enter');
    await finish.waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.activeElement===document.querySelector('.td-main .td-go'));
    assert.equal(await page.evaluate(()=>window.current().progress[0].tripFinishedAt),undefined);
    await go.press('Enter');
    await finish.press('Enter');
    await page.locator('.td-finish-cover.is-finished').waitFor();
    await finish.press('Enter');
    await page.locator('.rh-hero').waitFor();
    await page.waitForFunction(()=>document.activeElement===document.querySelector('main'));
    const result=await page.evaluate(()=>window.current());
    assert.equal(result.routes,1);
    assert.equal(result.progress[0].completedStopIds.length,4);
    assert.ok(result.progress[0].tripFinishedAt);
    await close();
  });
  await t.test('offline account review opens the right pack, and reconnecting does not auto-submit',async()=>{
    const {page,go,review,finish,connect,close}=await open(browser,{account:true,completed:4,locale:'ro'});
    await review.press('Enter');
    assert.deepEqual(await page.evaluate(()=>window.calls.visits),[['pack',{tripId:'example-trip',journeyId:'example-plan',day:3}]]);
    await go.press('Enter');
    await finish.waitFor();
    assert.ok(await finish.isDisabled());
    assert.equal(await page.evaluate(()=>window.calls.writes),0);
    await connect(true);
    await page.waitForFunction(()=>!document.querySelector('.td-closure .td-go').disabled);
    assert.equal(await page.evaluate(()=>window.calls.writes),0);
    await page.keyboard.press('Escape');
    await page.locator('.td-closure').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.calls.writes),0);
    await close();
  });
  for(const [count,completed] of [[14,11],[120,113]]){
    await t.test('the '+completed+'/'+count+' counter stays legible at 320 px with larger text',async()=>{
      const {card,close}=await open(browser,{count,completed,stop:'Museo de Historia y Antropología de Tenerife'});
      const meter=card.locator('.td-progress');
      assert.match(await meter.getAttribute('aria-label'),new RegExp('^'+completed+' / '+count+' '));
      const box=await meter.boundingBox(),text=await meter.locator('span').boundingBox();
      assert.ok(Math.abs(box.height-box.width)<1,'progress ring is circular');
      assert.ok(text.width<=box.width*.8&&text.height<=box.height*.6,'fraction fits inside the ring');
      assert.equal(await meter.locator('circle').last().evaluate(el=>parseFloat(getComputedStyle(el).transitionDuration)),0);
      await close();
    });
  }
  for(const city of ['Johannesburg','Mönchengladbach']){
    await t.test(city+' fits in a narrow header without jumping when weather arrives',async()=>{
      const {page,card,go,close}=await open(browser,{city,online:true,holdWeather:true});
      await page.waitForFunction(()=>!!window.releaseWeather);
      const before=(await go.boundingBox()).y;
      const name=card.locator('.td-name');
      assert.equal(await name.innerText(),city);
      assert.ok(await name.evaluate(el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1));
      await page.evaluate(()=>window.releaseWeather());
      await card.locator('.td-weather').waitFor();
      assert.ok(Math.abs((await go.boundingBox()).y-before)<=1);
      await close();
    });
  }
  await t.test('last day controls stay visible in Albanian on a narrow screen',async()=>{
    const {page,go,finish,close}=await open(browser,{locale:'sq',completed:4,account:true,city:'Saint-Jean-Pied-de-Port'});
    await go.press('Enter');await finish.waitFor();await paint(page);
    const dismiss=await page.locator('.td-closure .sheet-header button').boundingBox();
    const confirm=await finish.boundingBox();
    assert.ok(dismiss.width>=44&&dismiss.height>=44);
    assert.ok(confirm.y+confirm.height<=568);
    assert.ok(await finish.isDisabled());
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.activeElement===document.querySelector('.td-main .td-go'));
    await close();
  });
});
