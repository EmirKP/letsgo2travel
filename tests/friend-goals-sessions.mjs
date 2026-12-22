import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';

const engines=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');

// Keep each user's browser, storage, and connectivity independent. Only the
// realtime transport is replaced. The actual goal cards and messages are used.
const {outputFiles}=await build({
  bundle:true,write:false,jsx:'automatic',outdir:'out',loader:{'.webp':'empty'},
  define:{__L2T_CONFIG__:JSON.stringify({supabaseAnonKey:'test',supabaseUrl:'https://unavailable.invalid'})},
  plugins:[{name:'local-relay',setup(builder){
    builder.onResolve({filter:/^@supabase\/realtime-js$/},()=>({path:'relay',namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
      const rooms=new Map();
      window.deliver=(topic,packet)=>rooms.get(topic)?.receive(packet);
      export class RealtimeClient {
        channel(topic){
          rooms.set(topic,this);
          this.topic=topic;
          return {
            on:(_,opt,fn)=>{this.receive=fn;return {subscribe:cb=>cb('SUBSCRIBED')}},
            send:packet=>window.broadcast(topic,packet)
          };
        }
        async disconnect(){rooms.delete(this.topic)}
      }
    `}));
  }}],
  stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {ExplorerGoals} from './src/components/ExplorerGoals';
    import {I18nProvider} from './src/lib/i18n';
    import {localIsoDate} from './src/lib/dates';
    const root=createRoot(document.querySelector('main'));
    window.signIn=ownerId=>root.render(<I18nProvider><ExplorerGoals ownerId={ownerId} countries={[]}/></I18nProvider>);
    localStorage.setItem('l2t:city-stamps:v1:host',JSON.stringify([{key:'private',city:'Private City',date:localIsoDate()}]));
    window.signIn(location.pathname.slice(1));
  `},
});

async function sessions(browser,t){
  const pages=await Promise.all(['host','guest-b'].map(async owner=>{
    const page=await browser.newPage({viewport:{width:360,height:800},locale:'tr-TR'});
    t.after(()=>page.close());
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    t.after(()=>assert.deepEqual(errors,[]));
    page.setDefaultTimeout(9000);
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main>'}));
    await page.goto('https://comparison.invalid/'+owner);
    return page;
  }));
  const offline=new Set();
  return Promise.all(pages.map(async (page,index)=>{
    const peer=pages[1-index];
    await page.exposeFunction('broadcast',async (topic,packet)=>{
      // Simulate silent packet loss, including a lost revocation, before
      // either socket has received a disconnect acknowledgement.
      if(!offline.size)await peer.evaluate(([name,data])=>window.deliver?.(name,data),[topic,packet]);
      return 'ok';
    });
    for(const file of outputFiles)if(file.path.endsWith('.js'))await page.addScriptTag({content:file.text});
    const card=page.locator('.friend-goals');
    await card.locator('summary').click();
    return {
      page,card,
      async setOffline(value){
        if(value)offline.add(page);else offline.delete(page);
        await page.context().setOffline(value);
      },
      consent:card.getByRole('button',{name:/onaylıyorum|Agree/}),
      status:card.getByText(/^(Arkadaşım|Friend) · /),
      idle:card.locator('select'),
    };
  }));
}

async function pair(a,b){
  await a.card.locator('button').first().click();
  const code=await a.card.locator('input[readonly]').inputValue();
  await b.card.locator('input').fill(code);
  await b.card.locator('button').last().click();
  await a.consent.click();
  await b.consent.waitFor();
  for(const user of [a,b])assert.equal(await user.status.count(),0);
}
async function share(a,b){
  await pair(a,b);
  await b.consent.click();
  await Promise.all([a.status.waitFor(),b.status.waitFor()]);
  assert.match(await a.status.textContent(),/Devam ediyor|In progress/);
  assert.match(await b.status.textContent(),/Tamamlandı|Complete/);
  assert.doesNotMatch(await b.card.innerText(),/Private City/);
}

for(const name of ['chromium','webkit'])test('Independent friend sessions in '+name,async t=>{
  const browser=await engines[name].launch();
  t.after(()=>browser.close());
  await t.test('native app inactivity closes a shared result even if WebView stays visible',async t=>{
    const [a,b]=await sessions(browser,t);
    await b.page.evaluate(()=>{
      window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>'ios',Plugins:{App:{
        addListener:async (event,fn)=>{
          if(event!=='appStateChange')throw Error('Unexpected event');
          window.appSignal=fn;
          return {remove:async()=>{window.appSignal=null;}};
        }
      }}};
    });
    // A host still needs to be able to paste the invitation into another app.
    await b.card.locator('button').first().click();
    await b.page.waitForFunction(()=>typeof window.appSignal==='function');
    const code = await b.card.locator('input[readonly]').inputValue();
    await b.page.evaluate(()=>window.appSignal({isActive:false}));
    await b.page.evaluate(()=>window.appSignal({isActive:true}));
    assert.equal(await b.card.locator('input[readonly]').inputValue(),code);
    await b.card.locator('button').last().click();
    await b.idle.waitFor();
    await share(a,b);
    await b.page.evaluate(()=>window.appSignal?.({isActive:false}));
    await Promise.all([a.idle.waitFor({timeout:1500}),b.idle.waitFor({timeout:1500})]);
    for(const user of [a,b])assert.equal(await user.status.count(),0);
    assert.equal(await b.page.evaluate(()=>window.appSignal),null);
  });
  await t.test('no stale status after offline revocation and reconnect',async t=>{
    const [a,b]=await sessions(browser,t);
    await share(a,b);
    await b.setOffline(true);
    await a.card.locator('button').last().click();
    await a.idle.waitFor();
    await b.idle.waitFor({timeout:1200});
    await b.card.locator('button').first().click();
    await b.card.getByRole('alert').waitFor({timeout:1200});
    assert.equal(await b.card.locator('input[readonly]').count(),0);
    await b.setOffline(false);
    assert.equal(await b.status.count(),0,'friend status survived offline revocation');
    await b.idle.waitFor({timeout:1200});
    await pair(a,b);
  });
  await t.test('switching accounts clears the comparison on both screens',async t=>{
    const [a,b]=await sessions(browser,t);
    await share(a,b);
    await b.page.evaluate(()=>window.signIn('another-user'));
    await a.idle.waitFor({timeout:1500});
    assert.equal(await b.status.count(),0);
    await b.card.locator('summary').click();
    assert.equal(await b.card.locator('input').inputValue(),'');
    await pair(a,b);
  });
  await t.test('delayed approval cannot outlive the silent peer timeout',async t=>{
    const [a,b]=await sessions(browser,t);
    await pair(a,b);
    await b.consent.evaluate(button=>{
      const current=Date.now();
      Date.now=()=>current+14000;
      button.click();
    });
    await Promise.all([a.idle.waitFor({timeout:1500}),b.idle.waitFor({timeout:1500})]);
    assert.equal(await a.status.count(),0);
  });
  await t.test('a late status message cannot revive a stalled session',async t=>{
    const [a,b]=await sessions(browser,t);
    await pair(a,b);
    await a.page.evaluate(()=>{
      const current=Date.now();
      Date.now=()=>current+14000;
    });
    await b.consent.click();
    await Promise.all([a.idle.waitFor({timeout:1500}),b.idle.waitFor({timeout:1500})]);
    for(const user of [a,b])assert.equal(await user.status.count(),0);
  });
});
