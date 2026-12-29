// Production sheet, search index and bundled assets. Account reads and the
// optional place service are in-memory fixtures. No network or native actions.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://search.invalid';
const {outputFiles}=await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin})},
  plugins:[{name:'fixtures',setup(api){
    api.onResolve({filter:/^\.\.\/lib\/(supabaseData|storage|mapJourneyClient)$/},args=>{
      if(/(?:GlobalSearchSheet|DestinationSearchFallback)\.tsx$/.test(args.importer))return {path:args.path,namespace:'fixture'};
    });
    api.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
      export function getSavedRoutePlans(owner){
        if(window.invalidRoutes)throw Error('blocked');
        return owner==='alpha'?window.routes:[];
      }
      export async function listCockpitTrips(owner){
        window.lookups++;
        if(window.offline)throw Error('offline');
        if(window.pending)await new Promise(resolve=>{window.resume=resolve});
        return owner==='alpha'?window.trips:[];
      }
      export async function searchJourneyArea(){
        window.placeRequests++;return [];
      }
    `}));
  }}],
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {I18nProvider} from './src/lib/i18n';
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
    import {GlobalSearchSheet} from './src/components/GlobalSearchSheet';
    window.lookups=0;
    window.placeRequests=0;
    window.routes=[{id:'local',plan:{summary:'Demo route',routes:[{cityOrRegion:'London',country:'United Kingdom',destinationCode:'LHR'}]}}];
    window.trips=[
      {userId:'alpha',id:'demo',destinationCity:'Rome',destinationCode:'IT',destinationCountry:'Italy',startDate:'2027-04-02',endDate:'2027-04-06'},
      {userId:'beta',id:'foreign',destinationCity:'Foreign city',destinationCode:'IT',destinationCountry:'Italy',startDate:'2027-04-02',endDate:'2027-04-06'}
    ];
    function Fixture(){
      const [open,show]=useState(false),[target,go]=useState('');
      return <div className="app-shell editorial-app shared-shell view-home">
        {target?<button id="return" onClick={()=>go('')}>{target}</button>:<button id="open" onClick={()=>show(true)}>Search</button>}
        {open&&<GlobalSearchSheet open ownerId="alpha" accessToken="test" onClose={()=>show(false)}
          onOpenTool={id=>go('tool:'+id)} onOpenJourneyTool={id=>go('journey:'+id)} onOpenGuide={()=>go('guide')}
          onNavigate={id=>go('view:'+id)} onOpenCountry={id=>go('country:'+id)} onOpenCity={id=>go('city:'+id)}
          onOpenSavedRoute={id=>go('route:'+id)} onOpenTrip={id=>go('trip:'+id)} onSearchDestination={q=>go('place:'+q)}/>}
      </div>
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));

async function open(browser,{locale='en',width=320,height=640,theme='dark',state={}}={}){
  const page=await browser.newPage({locale,viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4300);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin){
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
      const asset=assets.get(url.pathname);
      if(asset)return route.fulfill({body:Buffer.from(asset.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':'image/webp'});
    }
    errors.push('unexpected '+url.pathname);return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(({locale,theme,state})=>{
    localStorage.setItem('l2t-language-v1',locale);
    document.documentElement.dataset.theme=theme;
    Object.assign(window,state);
  },{locale,theme,state});
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  const input=page.locator('.global-search-field input');
  const filters=page.locator('.global-search-filters button');
  const results=page.locator('.global-search-results section li button');
  const messages=page.locator('.global-search-trip-error');
  const reopen=async()=>{
    await page.locator('#open').press('Enter');
    await input.waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('.global-search-field input'));
    assert.equal(await input.inputValue(),'');
    assert.equal(await filters.first().getAttribute('aria-pressed'),'true');
  };
  const finish=async()=>{
    assert.deepEqual(errors,[]);
    await page.close();
  };
  await reopen();
  return {page,input,filters,results,messages,reopen,finish};
}

for(const engine of ['chromium','webkit'])test(engine+' · global search on a small screen',async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());
  await t.test('the exact city gets keyboard priority over a country prefix in every language',async()=>{
    for(const locale of ['tr','en','ro','sq']){
      const {page,input,results,finish}=await open(browser,{locale});
      await input.fill('Roma');await input.press('Enter');
      const label=await results.first().locator('strong').textContent();
      assert.equal(label,({tr:'Roma',en:'Rome',sq:'Romë',ro:'Roma'})[locale]);
      assert.ok(await results.first().evaluate(el=>el===document.activeElement));
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#return').textContent(),'city:FCO');
      await finish();
    }
  });
  await t.test('saved route and trip filters understand a translated city and country after a language switch',async()=>{
    const {page,input,filters,results,reopen,finish}=await open(browser,{locale:'tr'});
    for(const [kind,query,label,target] of [[4,'Londra','London','route:local'],[5,'Roma İtalya','Rome','trip:demo']]){
      await filters.nth(kind).click();await input.fill(query);
      assert.equal(await results.count(),1);
      assert.equal(await results.first().locator('strong').textContent(),label);
      await input.press('Enter');await page.keyboard.press('Enter');
      assert.equal(await page.locator('#return').textContent(),target);
      await page.locator('#return').press('Enter');await reopen();
    }
    assert.equal(await page.evaluate(()=>window.placeRequests),0);
    await finish();
  });
  await t.test('a slow saved trip is resolved before the place service sees its query',async()=>{
    const {page,input,results,filters,finish}=await open(browser,{state:{pending:true}});
    await page.evaluate(()=>{window.trips[0].destinationCity='Demo Harbor'});
    await input.fill('Demo Harbor');await input.press('Enter');
    // The real place component waits 400 ms before its request.
    await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,550)));
    assert.equal(await page.evaluate(()=>window.placeRequests),0);
    await page.evaluate(()=>window.resume());
    await results.first().waitFor();
    await page.waitForFunction(()=>document.activeElement.matches('.global-search-results section li button'));
    assert.equal(await page.evaluate(()=>window.placeRequests),0);
    assert.equal(await results.first().locator('strong').textContent(),'Demo Harbor');
    await filters.nth(3).click();await input.fill('Demo Island');
    await page.waitForFunction(()=>window.placeRequests===1);
    await finish();
  });
  await t.test('a delayed result does not steal focus when the user resumes editing',async()=>{
    const {page,input,results,finish}=await open(browser,{state:{pending:true}});
    await page.evaluate(()=>{window.trips[0].destinationCity='Fixture Village'});
    await input.fill('Fixture');await input.press('Enter');
    await input.fill('Fixture Village');
    await page.evaluate(()=>window.resume());
    await results.first().waitFor();
    assert.equal(await input.evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.evaluate(()=>window.placeRequests),0);
    await finish();
  });
  await t.test('route-only cities use the existing discovery screen and never a missing detail page',async()=>{
    const {page,input,filters,reopen,finish}=await open(browser);
    for(const [code,name] of [['DXB','Dubai'],['BKK','Bangkok']]){
      await filters.nth(3).click();await input.fill(code);
      await input.press('Enter');await page.keyboard.press('Enter');
      assert.equal(await page.locator('#return').textContent(),'place:'+name);
      await page.locator('#return').press('Enter');await reopen();
    }
    assert.equal(await page.evaluate(()=>window.placeRequests),0);
    await finish();
  });
  await t.test('a saved-trip retry cannot target the saved-route failure',async()=>{
    const {page,input,filters,messages,results,finish}=await open(browser,{state:{invalidRoutes:true,offline:true}});
    await input.fill('Rome');await filters.nth(5).click();await input.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Try again');
    assert.equal(await messages.count(),1);
    await page.evaluate(()=>{window.offline=false});
    await page.keyboard.press('Enter');await results.first().waitFor();
    assert.equal(await page.evaluate(()=>window.lookups),2);
    assert.equal(await messages.count(),0);
    assert.equal(await input.inputValue(),'Rome');
    assert.ok(await page.evaluate(()=>document.activeElement.closest('.global-search')!==null));
    await filters.nth(3).click();assert.equal(await messages.count(),0);
    await filters.nth(4).click();assert.equal(await messages.count(),1);
    await finish();
  });
  await t.test('a removed route returns focus and the warning does not survive switching category',async()=>{
    const {page,input,filters,results,finish}=await open(browser);
    await filters.nth(4).click();await input.fill('London');await input.press('Enter');
    await page.evaluate(()=>{window.routes=[]});
    await page.keyboard.press('Enter');
    await page.locator('.global-search-error').waitFor();
    assert.equal(await results.count(),0);
    assert.ok(await page.evaluate(()=>document.activeElement.closest('.global-search')!==null));
    await filters.nth(3).click();
    assert.equal(await page.locator('.global-search-error').count(),0);
    assert.equal(await results.first().locator('strong').textContent(),'London');
    await finish();
  });
  await t.test('exact tool, journal, city and trip selection do not contaminate the next opening',async()=>{
    const {page,input,filters,reopen,finish}=await open(browser,{height:356});
    for(const [kind,query,id] of [[1,'map','tool:map'],[1,'journal','journey:journal'],[3,'Paris','city:CDG'],[5,'Rome','trip:demo']]){
      await filters.nth(kind).press('Enter');await input.fill(query);await input.press('Enter');
      assert.equal(await page.locator('#return').count(),0);
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#return').textContent(),id);
      await page.locator('#return').press('Enter');await reopen();
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.activeElement?.id==='open');
    await finish();
  });
});
