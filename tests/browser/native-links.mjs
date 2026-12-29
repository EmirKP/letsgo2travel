// Run from the project root after the mobile build. All network requests
// are intercepted. No live account, maps or native device is involved.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const engines = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
require('ts-node').register({transpileOnly:true, moduleTypes:{'**':'cjs'}, compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const { createMapJourney, addJourneyStop, mapJourneyToSavedRoute } = require('../../mobile/src/lib/mapJourney.ts');
const release = require('../../release-manifest.json');
const version = release.appVersion + '-' + (release.nativeBuildNumber || release.buildNumber);
const dist = resolve('mobile/dist');
const origin = 'http://127.0.0.1:61749';
const qr = 'letsgo2travel://cockpit?tripId=10000000-0000-4000-8000-000000000001&open=itinerary';
const day = 'letsgo2travel://journey?journeyId=fixture-route&day=1';
const city = 'letsgo2travel://open/#city/CDG';
const key = 'l2t.mobile.saved-routes.v1.guest';

function fixture() {
  const center = { latitude:48.86, longitude:2.35 };
  let route = { ...createMapJourney({city:'Paris',title:'Paris',center,dayCount:1}), id:'fixture-route' };
  for (const [index,name] of ['Rive Gauche','Jardin'].entries()) {
    const id = 'node/' + (502 + index);
    route = addJourneyStop(route, { id,name,category:'museum',hours:null,address:null,free:null,accessible:null,
      website:null,description:null,representedCountry:null,sourceUrl:'https://www.openstreetmap.org/' + id,
      fetchedAt:new Date().toISOString(),...center,latitude:center.latitude+index*0.004 },1);
  }
  return mapJourneyToSavedRoute(route);
}

for (const engine of ['chromium','webkit']) {
  test(engine + ' • new native links in the built app', async t => {
    assert.ok(existsSync(resolve(dist,'index.html')), 'Build the mobile app first');
    const browser = await engines[engine].launch({headless:true});
    t.after(()=>browser.close());

    async function start(t, launch, fresh = false) {
      const context = await browser.newContext({ serviceWorkers:'block', viewport:{width:320,height:690},
        hasTouch:true, isMobile:true, locale:'en', reducedMotion:'reduce', colorScheme:fresh?'light':'dark' });
      t.after(()=>context.close());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.name));
      page.setDefaultTimeout(8000);
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin && route.request().method() === 'GET') {
          const file = resolve(dist,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));
          if (file.startsWith(dist+sep) && existsSync(file) && statSync(file).isFile()) return route.fulfill({path:file});
        }
        return route.abort();
      });
      await context.addInitScript(({engine,fresh,launch,plan,version,key})=>{
        localStorage.setItem('l2t-language-v1','en');
        if (!fresh) localStorage.setItem('l2t.mobile.onboarding.v2','done');
        localStorage.setItem('l2t.mobile.release-seen',version);
        localStorage.setItem(key,JSON.stringify([plan]));
        const listeners = new Set();
        window.openFixture = url => { for(const fn of listeners) fn({url}); };
        const App = {
          addListener:async(name,fn)=>{
            if(name==='appUrlOpen') listeners.add(fn);
            return {remove:async()=>listeners.delete(fn)};
          },
          getLaunchUrl:async()=>({url:launch}),
        };
        const AndroidDeviceStorage = {load:async({legacy})=>({locale:null,onboarding:null,translations:null,releaseSeen:null,...legacy}),write:async()=>{}};
        window.Capacitor = {isNativePlatform:()=>true,getPlatform:()=>engine==='webkit'?'ios':'android',Plugins:{App,AndroidDeviceStorage}};
      },{engine,fresh,launch,plan:fixture(),version,key});
      await page.goto(origin+'/#home',{waitUntil:'domcontentloaded'});
      await page.locator('.app-shell').first().waitFor({state:'attached'});
      await page.locator('.animated-splash').waitFor({state:'detached'});
      const openCity = () => page.evaluate(url=>window.openFixture(url),city);
      async function checkCity() {
        await page.waitForURL('**/#city/CDG');
        await page.locator('.city-heart-button').first().waitFor();
        await page.locator('[role="dialog"],[role="alertdialog"]').first().waitFor({state:'detached'});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
        assert.deepEqual(errors,[]);
      }
      return {page,openCity,checkCity};
    }

    for(const launch of [day,qr]) await t.test('A newer city wins during first setup over a '+(launch===day?'local plan':'QR'),async t=>{
      const {page,openCity,checkCity}=await start(t,launch,true);
      await page.locator('.welcome-guest').waitFor();
      await openCity();
      await page.locator('.welcome-guest').click();
      await page.locator('.welcome-setup').waitFor({state:'detached'});
      await checkCity();
    });

    for(const touched of [false,true]) await t.test('QR sign-in, '+(touched?'draft retained':'empty prompt dismissed'),async t=>{
      const {page,openCity,checkCity}=await start(t,qr);
      const input=page.locator('.account-access-sheet input[type=email]');
      await input.waitFor();
      if(touched) await input.fill('demo@example.invalid');
      await openCity();
      await page.waitForURL('**/#city/CDG');
      if(touched) {
        assert.equal(await input.inputValue(),'demo@example.invalid');
        await page.keyboard.press('Escape');
      }
      await checkCity();
    });

    for(const save of [true,false]) await t.test('Escape keeps edits, then '+(save?'save':'discard')+' continues to city',async t=>{
      const {page,openCity,checkCity}=await start(t,day);
      await page.locator('.mj-stop-actions').first().locator('button').nth(1).click();
      await openCity();
      await page.locator('.mj-close-confirm').waitFor();
      assert.equal(new URL(page.url()).hash,'#home');
      await page.keyboard.press('Escape');
      await page.locator('.mj-close-confirm').waitFor({state:'detached'});
      assert.equal(await page.locator('.mj-stop-main strong').first().innerText(),'Jardin');
      await openCity();
      await page.locator('.mj-close-confirm '+(save?'.mj-primary':'.mj-discard')).click();
      await checkCity();
      const plans = await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
      assert.equal(plans.length,1);
      assert.equal(plans[0].id,'fixture-route');
      const text=plans[0].plan.routes[0].dailyPlan[0];
      assert.ok(text.includes('Jardin')&&text.includes('Rive Gauche'));
      assert.equal(text.indexOf('Jardin') < text.indexOf('Rive Gauche'), save);
    });
  });
}
