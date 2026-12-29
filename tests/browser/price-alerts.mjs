// Real price-alert screen, HTTP parser and NotificationCenter, synthetic local responses only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {basename,resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const engines=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://prices.invalid';
const proof=process.env.PRICE_PROOF;
const large=process.env.PRICE_LARGE==='1';
const bundle=await build({
  bundle:true,write:false,outdir:'out',jsx:'automatic',
  loader:{'.jpg':'file','.jpeg':'file','.webp':'file','.png':'file','.svg':'file','.woff2':'file'},
  define:{'process.env.NODE_ENV':'"production"',__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin})},
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {flushSync} from 'react-dom';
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
    import {PriceAlertsScreen} from './src/screens/PriceAlertsScreen';
    import {NotificationCenter} from './src/components/NotificationCenter';
    const root=createRoot(document.getElementById('root')), user={id:'synthetic'},noop=()=>{};
    window.showPrices=(online,mode='alerts')=>flushSync(()=>root.render(<I18nProvider>
      <div className="app-shell editorial-app shared-shell view-alerts">
        <main className="app-content">
          {mode==='alerts'?<PriceAlertsScreen online={online} accessToken="sample" user={user} onOpenAccount={noop} onNotice={noop}/>
            :<NotificationCenter open online={online} ownerId={user.id} accessToken="sample" onClose={noop} onNavigate={noop} onOpenRelease={noop} onUnreadChange={noop}/>}
        </main>
      </div>
    </I18nProvider>));
  `},
});
const files=new Map(bundle.outputFiles.map(file=>['/'+basename(file.path),file.contents]));
const asset=extension=>bundle.outputFiles.find(file=>file.path.endsWith(extension)).text;
const css=(await postcss([mobileTextScaling()]).process(asset('.css'),{from:resolve('mobile/src/main.css')})).css;
function localResponses({theme,large}){
  document.documentElement.dataset.theme=theme;
  if(large)document.documentElement.dataset.textSize='large';
  window.issues=[];window.reads=[];window.failure='invalid';window.preferenceFailure=true;
  const item={id:'local',origin_label:'İstanbul',origin_code:'IST',destination_label:'London Heathrow',destination_code:'LHR',
    departure_date:'2099-01-01',return_date:'2099-02-10',status:'triggered',is_active:true,notify_email:true,
    notify_push:false,last_checked_price:12490,last_checked_at:'2026-07-12T12:00:00Z',last_notified_at:'2026-07-12T12:00:00Z'};
  window.fetch=async (url,options)=>{
    const path=new URL(url).pathname;
    if(options.method!=='GET'||new URL(url).origin!==location.origin){
      window.issues.push('Unexpected method or host');throw Error('No external calls');
    }
    window.reads.push(path);
    const reply=(value,status=200)=>new Response(JSON.stringify(value),{status});
    if(path==='/api/country-community/social/preferences')return window.preferenceFailure?reply({},503)
      :reply({data:{price_alert_email:true,price_alert_push:true,comments:true,replies:true,follows:true}});
    if(path==='/api/flight-alerts'){
      if(window.failure==='delay'){
        await new Promise(resolve=>window.releasePrice=resolve);
        return reply({data:[{...item,destination_label:'Stale city'}]});
      }
      if(window.failure==='invalid')return reply({data:null});
      return reply({data:window.failure==='empty'?[]:[item],supportsReturnDates:true});
    }
    if(path==='/api/visa-appointments')return reply({notifications:[]});
    if(path==='/api/country-community/social')return reply({data:{items:[],nextOffset:null,unreadCount:0}});
    window.issues.push(path);throw Error('Unexpected API route');
  };
}
const variants=[
  ['tr',320,'dark','Çevrimdışısın'],['en',390,'light',"You're offline"],
  ['sq',360,'light','Je jashtë linje'],['ro',320,'dark','Ești offline'],
];
for(const engine of process.env.PRICE_BROWSER?[process.env.PRICE_BROWSER]:['chromium','webkit']){
  test(engine+' price alerts · offline recovery and keyboard',async t=>{
    const browser=await engines[engine].launch();
    t.after(()=>browser.close());
    for(const [locale,width,theme,offline] of variants)await t.test(locale+' '+(large?'320px 118%':width+'px')+' '+theme,async()=>{
      const page=await browser.newPage({locale,viewport:{width:large?320:width,height:640},serviceWorkers:'block',
        reducedMotion:large?'reduce':'no-preference',colorScheme:theme});
      page.setDefaultTimeout(4000);
      const failures=[];
      page.on('pageerror',error=>failures.push(error.message));
      try{
        await page.route('**/*',route=>{
          const url=new URL(route.request().url());
          if(url.href===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'});
          if(url.origin===origin&&files.has(url.pathname))return route.fulfill({body:Buffer.from(files.get(url.pathname))});
          failures.push('Unexpected request '+url.pathname);return route.abort();
        });
        await page.goto(origin);
        await page.evaluate(localResponses,{theme,large});
        await page.addStyleTag({content:css});
        await page.addScriptTag({content:asset('.js')});
        const shot=async name=>{
          await page.evaluate(()=>document.fonts.ready);
          if(proof)await page.screenshot({animations:'disabled',path:resolve(proof,[engine,locale,large?'large':'regular',name].join('-')+'.png')});
          const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll(
            '.alerts-screen,.alerts-toolbar,.alerts-toolbar button,.alert-form,.alert-form fieldset,.alert-card,.alert-metrics,.alert-channels,.alerts-screen .info-box,.alert-history,.alert-history summary,.alerts-screen .secondary-wide'
          )].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className||el.tagName,el.scrollWidth,el.clientWidth]));
          if(overflow.length)failures.push([name,...overflow]);
          for(const retryButton of await page.locator('.alerts-screen .info-box button').all()){
            const lines=await retryButton.evaluate(el=>{
              const range=document.createRange();
              const node=Array.from(el.childNodes).find(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim());
              if(!node)return 0;
              range.selectNodeContents(node);return range.getClientRects().length;
            });
            if(lines>1)failures.push([name,'Retry text is split across lines',lines]);
          }
        };
        const toolbar=page.locator('.alerts-toolbar');
        const form=page.locator('.alert-form'),target=form.locator('input[type=number]');
        const card=page.locator('.alert-card');
        await page.evaluate(()=>window.showPrices(false));
        assert.ok((await page.locator('.alert-refresh-help').innerText()).includes(offline));
        if(large){
          const ratio=await page.locator('.alerts-toolbar .primary-button').evaluate(el=>{
            const size=()=>parseFloat(getComputedStyle(el).fontSize);
            const largeSize=size();
            document.documentElement.dataset.textSize='normal';
            const normal=size();
            document.documentElement.dataset.textSize='large';
            return largeSize/normal;
          });
          assert.ok(Math.abs(ratio-1.18)<.01,'Actual mobile text scaling');
        }
        assert.deepEqual(await page.evaluate(()=>window.reads),[]);
        await toolbar.locator('.primary-button').press('Enter');
        await target.fill('3280');
        if(/\.[\p{L}]/u.test(await form.locator('.alert-push-note').innerText()))failures.push('Missing sentence space');
        assert.ok(await form.locator('button[type=submit]').isDisabled());
        await page.evaluate(()=>window.showPrices(true));
        const preferencesRetry=page.locator('.alert-preferences-error button'),retry=page.locator('.alert-load-error button');
        await preferencesRetry.waitFor();await retry.waitFor();
        await preferencesRetry.scrollIntoViewIfNeeded();
        await shot('preferences');
        await page.evaluate(()=>window.preferenceFailure=false);
        await preferencesRetry.press('Enter');
        await preferencesRetry.waitFor({state:'detached'});
        if(!await page.evaluate(()=>!!document.activeElement.closest('.alerts-screen')))failures.push('Preferences retry lost keyboard focus');
        await retry.scrollIntoViewIfNeeded();
        await shot('failure');
        await page.evaluate(()=>window.failure='ok');
        await retry.press('Enter');
        await card.waitFor();
        assert.equal(await target.inputValue(),'3280');
        const focus=await page.evaluate(()=>document.activeElement.matches('.alerts-toolbar .secondary-button,.alert-card button,.alert-card summary,.alert-list'));
        if(!focus)failures.push('Retry lost keyboard focus');
        await toolbar.locator('.primary-button').press('Enter');
        await card.scrollIntoViewIfNeeded();
        await card.locator('summary').press('Enter');
        await shot('loaded');
        assert.ok((await card.innerText()).includes('London Heathrow'));
        const route=await card.locator('.saved-card-head strong').evaluate(el=>[el.scrollWidth,el.clientWidth]);
        if(route[0]>route[1]+1)failures.push(['Hidden airport or city',...route]);
        const history=()=>page.evaluate(()=>localStorage.getItem('l2t:observed-fares:v1:synthetic'));
        const confirmed=await history();
        assert.match(confirmed,/12490/);
        await page.evaluate(()=>window.failure='invalid');
        await toolbar.locator('.secondary-button').press('Enter');
        await retry.waitFor();
        if(!await page.evaluate(()=>!!document.activeElement.closest('.alerts-screen')))failures.push('Refresh lost keyboard focus');
        assert.equal(await history(),confirmed);
        assert.ok((await card.innerText()).includes('London Heathrow'));
        await page.evaluate(()=>window.failure='ok');
        await retry.press('Enter');
        await retry.waitFor({state:'detached'});
        await page.locator('.alert-list[aria-busy=false]').waitFor();
        await page.evaluate(()=>window.failure='delay');
        await toolbar.locator('.secondary-button').press('Enter');
        await page.waitForFunction(()=>!!window.releasePrice);
        await page.evaluate(()=>window.showPrices(false));
        assert.ok(await card.locator('button.secondary-wide').isDisabled());
        await page.evaluate(()=>{window.failure='ok';window.showPrices(true);});
        await page.locator('.alert-list[aria-busy=false]').waitFor();
        await page.evaluate(()=>window.releasePrice());
        assert.ok((await card.innerText()).includes('London Heathrow'));
        assert.equal(await page.evaluate(()=>window.reads.filter(path=>path==='/api/flight-alerts').length),6);
        await page.evaluate(()=>window.showPrices(true,'notifications'));
        const notification=page.locator('.notification-list').getByText(/IST.*LHR/).first();
        await notification.waitFor();
        await page.evaluate(()=>{window.failure='invalid';window.dispatchEvent(new Event('focus'));});
        await page.locator('.notification-error').waitFor();
        assert.ok(await notification.isVisible());
        if(locale==='tr')await shot('retained-notification');
        await page.evaluate(()=>{window.failure='empty';window.dispatchEvent(new Event('focus'));});
        await notification.waitFor({state:'detached'});
        await page.evaluate(()=>window.showPrices(true));
        const first=page.locator('.empty-state .primary-wide');
        await first.press('Enter');
        await form.waitFor();
        assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('role')),'combobox');
        assert.equal(await first.count(),0);
        assert.deepEqual(await page.evaluate(()=>window.issues),[]);
        assert.deepEqual(failures,[]);
      }finally{await page.close();}
    });
  });
}
