import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import postcss from 'postcss';
import { mobileTextScaling } from '../../scripts/mobile-text-scaling.mjs';

const pw=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://notification-screen.invalid';
const proof=process.env.INBOX_PROOF;
const {outputFiles}=await build({
  bundle:true,write:false,outdir:'out',jsx:'automatic',loader:{'.webp':'dataurl','.png':'dataurl','.svg':'dataurl','.jpg':'dataurl'},
  define:{'process.env.NODE_ENV':'"production"',__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin,appVersion:'1.4.4'})},
  plugins:[{name:'local-notifications',setup(build){
    build.onResolve({filter:/^\.\.\/lib\/(api|storage|social)$/},args=>{
      if(!/Notification(Center|Preferences)\.tsx$/.test(args.importer))return;
      return {path:'cache',namespace:'demo'};
    });
    build.onLoad({filter:/.*/,namespace:'demo'},()=>({contents:`
      export const getReadNotificationIds=()=>[], getSavedRoutePlans=()=>[],hasSeenRelease=()=>true,markNotificationsRead=ids=>ids;
      export const getVisaAppointmentNotifications=async()=>[], listAlerts=async()=>[],markVisaAppointmentNotificationRead=async()=>{throw Error('unexpected visa')};
      export const socialRead=async params=>{
        window.count++;
        if(window.network==='down')throw Error('temporary');
        const older=params.offset===20;
        return {items:Array.from({length:older?2:4},(_,i)=>{
          const n=i+(older?4:0);
          return {id:'sample-'+n,author:{username:['yolculuk.notlari','bisikletli_bir_gezginin_gunlugu','rota.defteri','deniz','durak','atlas'][n],key:'sample'+n},
            createdAt:new Date(Date.UTC(2026,11,27,12-n,35)).toISOString(),kind:['reply','follow','comment'][i%3],postId:'post',commentId:'sample',readAt:n>1?'2026-12-27T13:00:00Z':null};
        }),nextOffset:older?null:20,unreadCount:2};
      };
      export const socialWrite=async(_,value)=>{window.reads.push(value)};
      let values={comments:true,replies:true,follows:true,price_alert_email:false,price_alert_push:false};
      export const requestJson=async(_,options)=>{
        if(!options.method)window.fetches++;
        if(options.method==='PATCH'){
          window.attempts++;
          await new Promise((resolve,reject)=>{window.finish=ok=>ok?resolve():reject(Error('offline'))});
          values={...values,...options.body};
        }
        return {data:values};
      };
    `}));
  }}],
  stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { I18nProvider } from './src/lib/i18n';
    import './src/index.css';
    import './src/App.css';
    import './src/editorial.css';
    import './src/reference-theme.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/screens/reference-community-profile.css';
    import './src/text-size.css';
    import './src/interaction-motion.css';
    import { NotificationCenter } from './src/components/NotificationCenter';
    import { NotificationPreferences } from './src/components/NotificationPreferences';
    import { markNotificationsRead, getReadNotificationIds } from './src/lib/storage';
    window.readStorage={ markNotificationsRead, getReadNotificationIds };
    const root=createRoot(document.getElementById('root'));
    window.count=0;window.reads=[];window.attempts=0;window.fetches=0;
    window.screenMode=preferences=>flushSync(()=>root.render(<I18nProvider>
      {preferences ? <div className="editorial-app"><main className="screen reference-profile" style={{padding:'15px'}}>
        {preferences==='collapsed' ?
          <details><summary>Notifications</summary><NotificationPreferences accessToken="sample"/></details>
          : <NotificationPreferences accessToken="sample"/>}
        <button id="other">OK</button>
      </main></div> :
      <NotificationCenter open ownerId="synthetic" accessToken="sample" online onClose={()=>{}} onNavigate={()=>{}} onOpenRelease={()=>{}} onUnreadChange={n=>{window.unread=n}}/>}
    </I18nProvider>));
    window.screenMode(false);
  `},
});
const file=ext=>outputFiles.find(item=>item.path.endsWith(ext)).text;
const css=(await postcss([mobileTextScaling()]).process(file('.css'),{from:resolve('mobile/src/main.css')})).css;
for(const engine of ['chromium','webkit'])test(engine+' notification sheets',async t=>{
  const browser=await pw[engine].launch();t.after(()=>browser.close());
  const run=async(name,fn,{lang='tr',width=320,theme='dark',large=true,network='up'}={})=>t.test(name,async()=>{
    const page=await browser.newPage({viewport:{width,height:640},serviceWorkers:'block',locale:lang,isMobile:true,hasTouch:true,
      colorScheme:theme,reducedMotion:large?'reduce':'no-preference'});
    const errors=[],blocked=[];page.setDefaultTimeout(3500);
    page.on('pageerror',e=>errors.push(e.message));
    try {
      await page.route('**/*',r=>{
        if(r.request().url()===origin+'/')return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div>'});
        blocked.push(r.request().resourceType());return r.abort();
      });
      await page.goto(origin);
      await page.evaluate(({lang,theme,large,network})=>{
        document.documentElement.dataset.theme=theme;
        document.documentElement.dataset.textSize=large?'large':'normal';
        localStorage.setItem('l2t-language-v1',lang);
        window.network=network;
      },{lang,theme,large,network});
      await page.addStyleTag({content:css});
      await page.addScriptTag({content:file('.js')});
      assert.deepEqual(errors,[]);
      await page.waitForFunction(()=>window.count>0);
      if(network==='up')await page.waitForFunction(()=>window.unread===2);
      await page.locator('.notification-list[aria-busy=false]').waitFor();
      const snap=async tag=>{if(proof)await page.screenshot({path:resolve(proof,engine+'-'+lang+'-'+tag+'.png'),animations:'disabled',fullPage:true});};
      await fn(page,snap);
      assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
    } finally {await page.close();}
  });
  for(const [lang,width,theme,large] of [['tr',320,'dark',true],['en',390,'light',false],['ro',320,'light',true],['sq',360,'dark',false]]){
    await run(lang+' readable names, timestamps, targets and unread states',async(page,snap)=>{
      const rows=page.locator('button.notification-item');assert.equal(await rows.count(),5);
      const longName=page.locator('.notification-item strong').filter({hasText:'bisikletli'});
      assert.equal(await longName.textContent(),'@bisikletli_bir_gezginin_gunlugu');
      assert.equal(await longName.locator('wbr').count(),3);
      await snap('inbox');
      const sizes=await page.evaluate(()=>{
        const select=s=>document.querySelector(s);
        const font=s=>parseFloat(getComputedStyle(select(s)).fontSize);
        return {title:font('.notification-item strong'),body:font('.notification-item small'),date:font('.notification-item em'),
          toolbar:select('.notification-toolbar button').offsetHeight,overflow:[...document.querySelectorAll('.sheet-body,.notification-item,.notification-item strong')].filter(el=>el.scrollWidth-el.clientWidth>1).length};
      });
      t.diagnostic(lang+' '+JSON.stringify(sizes));
      assert.equal(sizes.overflow,0);assert.ok(sizes.title>=15&&sizes.body>=14&&sizes.date>=12);assert.ok(sizes.toolbar>=44);
      const unread=page.locator('.notification-item.unread');
      assert.equal(await unread.count(),2);
      assert.equal(await unread.first().locator('.sr-only').count(),1);
      await page.locator('.notification-toolbar button').press('Enter');
      await page.waitForFunction(()=>window.unread===0);
      assert.equal(await unread.count(),0);assert.equal(await page.evaluate(()=>window.reads.length),1);
      assert.equal(await page.locator('.notification-toolbar [role=status]').evaluate(el=>document.activeElement===el),true);
    },{lang,width,theme,large});
  }
  await run('older rows stay in place on focus, older action moves keyboard to the new page',async page=>{
    const load=page.locator('.notification-center .secondary-wide');
    await load.press('Enter');await page.waitForFunction(()=>window.count===2);
    await page.locator('.notification-item').filter({hasText:'@atlas'}).waitFor();
    assert.match(await page.evaluate(()=>document.activeElement.querySelector('strong')?.textContent||''),/@durak/);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(()=>document.querySelector('.notification-list').getAttribute('aria-busy')==='false');
    assert.equal(await page.evaluate(()=>window.count),2);
    assert.equal(await page.locator('.notification-item').count(),7);
  });
  await run('status and focus recover from a failed refresh with no change to read state',async(page,snap)=>{
    await snap('error');
    const retry=page.locator('.notification-center [role=alert] button');
    assert.equal(await retry.count(),1);
    await page.evaluate(()=>window.network='up');
    await retry.press('Enter');await page.locator('.notification-item.unread').first().waitFor();
    assert.equal(await retry.count(),0);
    assert.equal(await page.evaluate(()=>window.reads.length),0);
    assert.ok(await page.locator('.notification-toolbar [role=status]').evaluate(el=>document.activeElement===el));
  },{network:'down'});
  await run('profile defers settings until the user opens them and folding does not cancel a save',async page=>{
    await page.evaluate(()=>window.screenMode('collapsed'));
    const summary=page.locator('summary');
    await summary.waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(()=>window.fetches),0);
    await summary.press('Enter');
    const input=page.locator('input[name="price_alert_push"]');
    await input.press('Space');await page.waitForFunction(()=>window.attempts===1);
    await summary.press('Enter');await page.evaluate(()=>window.finish(true));
    await page.waitForFunction(()=>document.querySelector('input[name=price_alert_push]:checked:enabled'));
    assert.ok(await summary.evaluate(el=>el===document.activeElement));
    await summary.press('Enter');
    assert.ok(await input.isChecked());
    assert.equal(await page.evaluate(()=>window.fetches),1);
    assert.equal(await page.evaluate(()=>window.attempts),1);
  });
  await run('keyboard focus returns to the edited setting only when no other control was chosen',async(page,snap)=>{
    await page.evaluate(()=>window.screenMode(true));
    const input=page.locator('input[name="price_alert_push"]');
    // Edit as soon as the controls appear. Waiting for a screenshot here
    // masked a lost-focus race in WebKit's first interactive frame.
    await input.waitFor();
    await input.press('Space');await page.waitForFunction(()=>window.attempts===1);
    await page.waitForFunction(()=>document.querySelector('[name=price_alert_push]').disabled);
    await page.evaluate(()=>window.finish(true));await page.waitForFunction(()=>document.querySelector('[name=price_alert_push]').checked);
    await page.waitForFunction(()=>document.activeElement.name==='price_alert_push');
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    await snap('settings');
    await input.press('Space');await page.waitForFunction(()=>window.attempts===2);
    await page.locator('#other').focus();await page.evaluate(()=>window.finish(false));
    await page.locator('[role=alert]').waitFor();
    assert.ok(await page.locator('#other').evaluate(el=>el===document.activeElement));
    const retry=page.locator('[role=alert] button');await retry.press('Enter');
    await retry.waitFor({state:'detached'});
    await page.waitForFunction(()=>document.activeElement.name==='price_alert_push');
    assert.ok(await input.isChecked());
    assert.ok(await input.evaluate(el=>el===document.activeElement));
    assert.equal(await page.evaluate(()=>window.attempts),2);
  });
  await run('read history evicts the least recent entry, never the one just opened',async page=>{
    const result=await page.evaluate(()=>{
      const {markNotificationsRead:mark,getReadNotificationIds:read}=window.readStorage;
      mark(Array.from({length:120},(_,index)=>'local-'+index),'one');
      mark(['local-119','latest'],'one');
      return {records:read('one'),other:read('two'),guest:read(null)};
    });
    assert.equal(result.records.length,120);
    assert.ok(result.records.includes('latest'));
    assert.ok(result.records.includes('local-119'));
    assert.deepEqual(result.other,[]);assert.deepEqual(result.guest,[]);
  });
});
