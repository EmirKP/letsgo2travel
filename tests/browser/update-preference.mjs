// Real React control, request queue and Capacitor adapter. All device events,
// permissions and JSON replies live in the isolated page, including writes.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import postcss from 'postcss';
import { mobileTextScaling } from '../../scripts/mobile-text-scaling.mjs';

const pw=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://preferences.invalid';
const proof=process.env.PREFERENCE_PROOF;
const {outputFiles}=await build({
  bundle:true,write:false,outdir:'out',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"',__L2T_CONFIG__:JSON.stringify({apiBaseUrl:origin,appVersion:'1.4.4'})},
  loader:{'.png':'dataurl','.webp':'dataurl','.jpg':'dataurl','.svg':'dataurl'},
  stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import './src/index.css';
    import './src/App.css';
    import './src/editorial.css';
    import './src/reference-theme.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/screens/reference-community-profile.css';
    import './src/screens/profile-passport-polish.css';
    import './src/screens/profile-motion.css';
    import './src/text-size.css';
    import './src/interaction-motion.css';
    import { I18nProvider } from './src/lib/i18n';
    import { UpdateAnnouncementPreference } from './src/components/UpdateAnnouncementPreference';
    const root=createRoot(document.getElementById('root'));
    const props={accessToken:'account-A',pushEnabled:window.permission,pushBusy:false};
    window.render=(next={})=>flushSync(()=>root.render(<I18nProvider>
      <div className="editorial-app"><main className="screen profile-screen reference-profile profile-polished" style={{padding:'14px'}}>
        <section className="profile-section profile-settings">
          <details className="profile-preference-group" open={!window.collapsed}>
            <summary><strong>🔔</strong></summary>
            <div className="settings-card">
              <UpdateAnnouncementPreference {...Object.assign(props,next)}/>
            </div>
          </details>
        </section>
        <button id="other">OK</button>
      </main></div>
    </I18nProvider>));
    window.render();
  `},
});
const source=ext=>outputFiles.find(f=>f.path.endsWith(ext)).text;
const css=(await postcss([mobileTextScaling()]).process(source('.css'),{from:resolve('mobile/src/main.css')})).css;
const labels={tr:'Güncelleme duyuruları',en:'App update notifications',sq:'Njoftime për përditësimet e aplikacionit',ro:'Notificări despre actualizările aplicației'};
for(const engine of ['chromium','webkit'])test(engine+' update consent',async t=>{
  const browser=await pw[engine].launch();t.after(()=>browser.close());
  const run=(name,fn,options={})=>t.test(name,async()=>{
    const {language='tr',width=320,theme='dark',large=true,connected=true,phone=true,registered=true,collapsed=false}=options;
    const page=await browser.newPage({viewport:{width,height:610},serviceWorkers:'block',isMobile:true,hasTouch:true,locale:language,
      colorScheme:theme,reducedMotion:large?'reduce':'no-preference'});
    page.setDefaultTimeout(2800);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    try{
      await page.route('**/*',route=>{
        if(route.request().url()===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div>'});
        errors.push('Unexpected external request');return route.abort();
      });
      await page.goto(origin);
      await page.evaluate(({language,theme,large,connected,phone,registered,collapsed})=>{
        window.collapsed=collapsed;
        document.documentElement.dataset.theme=theme;
        document.documentElement.dataset.textSize=large?'large':'normal';
        localStorage.setItem('l2t-language-v1',language);
        if(registered)localStorage.setItem('l2t_push_device_id','11111111-aaaa-4aaa-8aaa-000000000001');
        window.network=next=>{
          Object.defineProperty(navigator,'onLine',{get:()=>next,configurable:true});
          window.dispatchEvent(new Event(next?'online':'offline'));
        };
        window.network(connected);
        window.permission=phone;window.calls=[];window.forbidden=[];
        window.Capacitor={isNativePlatform:()=>true,getPlatform:()=> 'ios',Plugins:{
          App:{addListener:async(_,fn)=>{window.resume=()=>fn({isActive:true});return {remove:async()=>{}};}},
          PushNotifications:{checkPermissions:async()=>({receive:window.permission?'granted':'denied'}),
            requestPermissions:async()=>window.forbidden.push('permission'),register:async()=>window.forbidden.push('registration')},
          CapacitorHttp:{request:args=>new Promise(done=>{
            if(new URL(args.url).pathname!=='/api/push-devices/updates'||!['GET','PATCH'].includes(args.method))window.forbidden.push('unrelated operation');
            window.calls.push({method:args.method,body:args.data,owner:args.headers.Authorization.endsWith('account-A')?'A':'B',done});
          })},
        }};
      },{language,theme,large,connected,phone,registered,collapsed});
      await page.addStyleTag({content:css});
      await page.addScriptTag({content:source('.js')});
      const toggle=page.getByRole('switch');
      const retry=page.locator('.settings-card button');
      const wait=n=>page.waitForFunction(count=>window.calls.length>=count,n);
      const calls=()=>page.evaluate(()=>window.calls.map(c=>[c.method,c.owner,c.body?.enabled??null]));
      const finish=(i,enabled,status=200)=>page.evaluate(({i,enabled,status})=>window.calls[i].done({status,data:{enabled}}),{i,enabled,status});
      const ready=()=>page.locator('.settings-card label[aria-busy="false"]').waitFor();
      const snap=async tag=>{if(proof)await page.screenshot({path:resolve(proof,engine+'-'+language+'-'+tag+'.png'),animations:'disabled',fullPage:true});};
      await fn({page,toggle,retry,wait,calls,finish,ready,snap});
      assert.deepEqual(errors,[]);
      assert.deepEqual(await page.evaluate(()=>window.forbidden),[]);
    }finally{await page.close();}
  });
  for(const [language,width,theme,large] of [['tr',320,'dark',true],['sq',320,'light',true],['ro',375,'dark',false],['en',430,'light',false]]){
    await run(language+' · explicit confirmation, accessible name, large text and focus',async({page,wait,calls,finish,ready,toggle,snap})=>{
      await wait(1);await finish(0,false);await ready();
      await snap('off');
      assert.equal(await toggle.getAttribute('aria-label'),labels[language]);
      const box=await toggle.evaluate(el=>{
        const label=el.closest('label'),hint=label.querySelector('small'),title=label.querySelector('strong');
        return {label:label.offsetHeight,overflow:document.documentElement.scrollWidth-window.innerWidth,
          hint:hint.scrollWidth-hint.clientWidth,title:title.scrollWidth-title.clientWidth,
          described:el.getAttribute('aria-describedby')===hint.id};
      });
      assert.ok(box.label>=44&&box.overflow===0&&box.described&&box.hint<=1&&box.title<=1,JSON.stringify(box));
      assert.deepEqual(await calls(),[['GET','A',null]]);
      await toggle.press('Space');await wait(2);
      assert.ok(await toggle.isDisabled());assert.ok(!await toggle.isChecked());
      assert.equal(await page.evaluate(()=>window.calls[1].body.language),language);
      await finish(1,true);await ready();await snap('on');
      assert.ok(await toggle.isChecked());
      assert.deepEqual(await calls(),[['GET','A',null],['PATCH','A',true]]);
      await page.waitForFunction(()=>document.activeElement===document.querySelector('[role=switch]'));
      await toggle.press('Space');await wait(3);
      await page.locator('#other').focus();await finish(2,false);await ready();
      assert.ok(!await toggle.isChecked());
      assert.equal(await page.evaluate(()=>document.activeElement.id),'other');
    },{language,width,theme,large});
  }
  await run('closed preference groups defer reads until opened and refresh only when visible',async({page,wait,calls,finish,ready})=>{
    const summary=page.locator('summary');
    await summary.waitFor();
    await page.evaluate(()=>window.network(true));
    await page.waitForTimeout(120);
    assert.deepEqual(await calls(),[]);
    await summary.press('Enter');await wait(1);await finish(0,true);await ready();
    await summary.press('Enter');
    await page.evaluate(()=>window.network(true));
    await page.waitForTimeout(120);
    assert.deepEqual(await calls(),[['GET','A',null]]);
    await summary.press('Enter');await wait(2);await finish(1,false);await ready();
    assert.deepEqual(await calls(),[['GET','A',null],['GET','A',null]]);
  },{collapsed:true});
  await run('no offline read, one check on reconnect and no blind write replay',async({page,wait,calls,finish,ready,toggle,retry,snap})=>{
    await toggle.waitFor();await snap('offline');
    assert.ok(await toggle.isDisabled());
    assert.deepEqual(await calls(),[]);
    await page.evaluate(()=>{window.network(true);window.network(true);});
    await wait(1);await finish(0,true);await ready();
    // An offline row is also idle. Require the confirmed, interactive
    // result before trying to withdraw the permission.
    await page.locator('[role="switch"]:checked:enabled').waitFor();
    await toggle.press('Space');await wait(2);
    await page.evaluate(()=>window.network(false));
    await finish(1,undefined,503);
    await page.evaluate(()=>window.network(true));
    await wait(3);await finish(2,true);await ready();
    await page.locator('[role="switch"]:checked:enabled').waitFor();
    assert.deepEqual(await calls(),[['GET','A',null],['PATCH','A',false],['GET','A',null]]);
    assert.ok(await toggle.isChecked());
    assert.equal(await retry.count(),0);
  },{connected:false});
  await run('lost read on suspend cannot block recovery after reconnect',async({page,wait,calls,finish,ready,toggle})=>{
    await wait(1);
    await page.evaluate(()=>{window.network(false);window.network(true);});
    await wait(2);
    await finish(1,true);await ready();
    await page.locator('[role="switch"]:checked:enabled').waitFor();
    await finish(0,false);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(await toggle.isChecked());
    assert.deepEqual(await calls(),[['GET','A',null],['GET','A',null]]);
  });
  await run('withdrawal remains available after device permission is turned off',async({page,wait,calls,finish,ready,toggle,snap})=>{
    await wait(1);await finish(0,true);await ready();await snap('withdraw');
    assert.ok(await toggle.isEnabled());
    await toggle.press('Space');await wait(2);await finish(1,false);await ready();
    assert.deepEqual(await calls(),[['GET','A',null],['PATCH','A',false]]);
    assert.ok(await toggle.isDisabled());assert.ok(!await toggle.isChecked());
    await page.waitForFunction(()=>document.querySelector('.settings-card').contains(document.activeElement));
  },{phone:false});
  await run('a failed write offers a focused read-only retry with no extra grant',async({page,wait,calls,finish,ready,toggle,retry,snap})=>{
    await wait(1);await finish(0,false);await ready();
    await toggle.press('Space');await wait(2);await finish(1,undefined,503);
    await retry.waitFor();await snap('error');
    assert.ok(await retry.evaluate(el=>el===document.activeElement));
    await retry.press('Enter');await wait(3);await finish(2,true);await ready();
    await page.waitForFunction(()=>document.activeElement===document.querySelector('[role=switch]'));
    assert.deepEqual(await calls(),[['GET','A',null],['PATCH','A',true],['GET','A',null]]);
    assert.ok(await toggle.isChecked());
  });
  await run('a different session never borrows the previous answer, even if refresh fails',async({page,wait,calls,finish,ready,toggle,retry})=>{
    await wait(1);await finish(0,true);await ready();
    assert.ok(await toggle.isChecked());
    await page.evaluate(()=>window.render({accessToken:'account-B'}));
    await wait(2);await finish(1,undefined,503);await retry.waitFor();
    assert.ok(!await toggle.isChecked());
    assert.deepEqual(await calls(),[['GET','A',null],['GET','B',null]]);
  });
  await run('missing registration and off permission are distinguishable without re-registering',async({page,toggle,calls,snap})=>{
    await toggle.waitFor();await snap('no-device');
    assert.ok(await toggle.isDisabled());
    const text=await page.locator('.settings-card small').innerText();
    assert.doesNotMatch(text,/önce telefon bildirimlerini aç/i);
    assert.ok(text.length>0);
    assert.deepEqual(await calls(),[]);
  },{registered:false});
});
