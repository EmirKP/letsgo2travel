import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createServer } from '../mobile/node_modules/vite/dist/node/index.js';

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const engine = process.env.PASSPORT_BROWSER || 'chromium';
const evidence = process.env.PASSPORT_EVIDENCE;
const sample = `
  import { PassportEntry } from './components/PassportEntry';
  import { ExplorerHighlights } from './components/ExplorerHighlights';
  import { explorerCollection, cardTotals } from './lib/explorerCollection';
  import './components/explorer-highlights.css';
  const codes = ['FRA','GBR','DEU','USA','ESP','NLD','PRT'];
  const stamps = [{code:'TUR',date:'2024-01-20'}];
  const cities = [{code:'ITA',city:'Venezia',date:'2024-03-04'}];
  const collection = explorerCollection(codes, [], [], stamps, [], cities);
  const totals = cardTotals(collection, 4, 7, 0);
  const card = {totals, collection, level:'Explorer', handle:'@demo'};
  createRoot(root).render(<StrictMode><I18nProvider>
    <section className="explorer-card">
      <PassportEntry codes={codes} approved={[]} pastVisits={cities} collectedCodes={collection.codes} card={card} edit={()=>{}}/>
      <ExplorerHighlights {...card} storyCodes={codes}/>
    </section>
  </I18nProvider></StrictMode>);
`;

test('Local passport search and opt-in explorer card with real components, '+engine, async t => {
  const server = await createServer({
    root:resolve('mobile'), configFile:resolve('mobile/vite.config.ts'), logLevel:'error',
    cacheDir:resolve('mobile/node_modules/.vite-test-passport-'+engine),
    server:{host:'127.0.0.1',port:0,hmr:false,watch:null},
    plugins:[{name:'passport-fixture',enforce:'pre',transform(source,id){
      if(id.endsWith('/src/main.tsx')) return source.slice(0,source.indexOf('const appRoot =')) + sample;
    }}],
  });
  t.after(()=>server.close());
  await server.listen();
  const origin=server.resolvedUrls.local[0];
  const browser=await engines[engine].launch({headless:true});
  t.after(()=>browser.close());
  for(const [language,theme,width,motion] of [
    ['tr','dark',390,'reduce'], ['en','light',320,'no-preference'],
    ['ro','dark',320,'reduce'], ['sq','light',360,'no-preference'],
  ]) await t.test(language+' · '+theme+' · '+width+' px',async t=>{
    const ctx=await browser.newContext({locale:language,colorScheme:theme,reducedMotion:motion,
      viewport:{width,height:800},deviceScaleFactor:1,isMobile:true,hasTouch:true});
    t.after(()=>ctx.close());
    const page=await ctx.newPage();
    await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(6500);
    await page.addInitScript(({language,theme})=>{
      localStorage.setItem('l2t-language-v1',language);
      localStorage.setItem('l2t-theme',theme);
      localStorage.setItem('l2t:visit-seals:v1:guest',JSON.stringify([{code:'TUR',date:'2024-01-20'}]));
      localStorage.setItem('l2t:city-stamps:v1:guest',JSON.stringify(
        ['Paris','San Cristóbal de La Laguna','London','Berlin','İstanbul'].map((city,i)=>({city,key:String(i),date:'2024-01-02'}))));
    },{language,theme});
    const find = selector=>page.locator(selector);
    const shot = name=>evidence && page.screenshot({path:resolve(evidence,engine+'-'+language+'-'+name+'.png'),animations:'disabled'});
    const fits = selector=>find(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+1);
    await page.goto(origin);
    await find('.dp-entry-link').waitFor();
    assert.equal(await find('.explorer-card button').count(),2,'Only passport and story entry points');
    assert.equal(await find('.ec-stamps').count(),0);
    await find('.dp-entry-link').press('Enter');
    await find('.dp-reader .ec-stamps').waitFor();
    assert.ok(await fits('.dp-reader'));
    const trigger=find('.dp-nav button[aria-expanded]');
    await trigger.click();
    const field=find('.dp-query input');
    await field.fill('missingname');
    const focus=await field.evaluate(el=>[
      getComputedStyle(el.parentElement).outlineStyle,
      getComputedStyle(el).outlineStyle,
      getComputedStyle(el).boxShadow,
    ]);
    assert.deepEqual(focus,['solid','none','none']);
    await find('.dp-finder [role=status]').waitFor();
    await field.press('Escape');
    await find('.dp-finder').waitFor({state:'hidden'});
    assert.ok(await trigger.evaluate(el=>document.activeElement===el));
    await trigger.click();
    await field.fill('istanbul');
    await field.press('Enter');
    await find('.dp-seals [aria-current=true]').waitFor();
    assert.match(await find('.dp-seals [aria-current=true]').innerText(),/İstanbul/);
    assert.equal(await find('.dp-page-picker select').inputValue(),'5');
    assert.equal(await find('.dp-sheet .sheet-body').evaluate(el=>el.scrollTop),0);
    await trigger.click();
    await field.fill('cristobal');
    await find('.dp-find-results button').click();
    assert.match(await find('.dp-seals [aria-current=true]').innerText(),/Cristóbal/);
    assert.equal(await find('.dp-page-picker select').inputValue(),'4');
    await shot('city');
    await trigger.click();
    await shot('search');
    await field.fill('nld');
    await field.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.match(await find('.dp-seals [aria-current=true]').innerText(),/NLD/);
    assert.equal(await find('.dp-page-picker select').inputValue(),'2');
    assert.ok(await fits('.dp-nav'));
    await find('.dp-sheet .sheet-header button').click();
    await find('.ec-make').click();
    const canvas=find('.ec-share canvas');
    const summary=()=>canvas.getAttribute('aria-label');
    const png=()=>canvas.evaluate(c=>c.toDataURL());
    await page.waitForFunction(()=>document.querySelector('.ec-share canvas')?.width===1080);
    const original=await png();
    assert.doesNotMatch(await summary(),/TUR|PRT|@demo|2024/);
    const boxes=find('.ec-share input');
    await boxes.nth(1).check();
    await boxes.nth(2).check();
    assert.match(await summary(),/TUR 2024-01-20/);
    const slots=find('.ec-pick select');
    assert.equal(await slots.count(),3);
    assert.ok(await slots.nth(1).locator('option[value=TUR]').isDisabled());
    await slots.first().selectOption('PRT');
    assert.match(await summary(),/PRT/);
    assert.doesNotMatch(await summary(),/TUR|2024|@demo/);
    await slots.nth(1).selectOption('TUR');
    assert.equal(await boxes.nth(2).isChecked(),false);
    await slots.nth(2).selectOption('');
    assert.doesNotMatch(await summary(),/GBR|FRA|2024/);
    await shot('card');
    assert.ok(await fits('.ec-share'));
    await boxes.nth(1).uncheck();
    assert.equal(await slots.count(),0);
    await page.waitForFunction(original=>document.querySelector('.ec-share canvas').toDataURL()===original,original);
    const modes=find('.ec-story-modes button');
    assert.equal(await modes.count(),2);
    assert.equal(await modes.first().getAttribute('aria-pressed'),'true');
    await modes.last().press('Enter');
    await find('.mt-story canvas').waitFor({state:'visible'});
    assert.equal(await modes.last().getAttribute('aria-pressed'),'true');
    assert.equal(await find('.mt-themes button').count(),3);
    assert.ok(await fits('.ec-story-modes'));
    assert.ok(await fits('.mt-story'));
    await find('.mt-themes button').last().click();
    await find('.mt-story canvas').waitFor({state:'visible'});
    await shot('map');
    await modes.first().press('Enter');
    await page.waitForFunction(original=>document.querySelector('.ec-share canvas')?.toDataURL()===original,original);
    await page.keyboard.press('Escape');
    await find('.ec-share-sheet').waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
  });
});
