import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {build} from 'esbuild';
const engines=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');

test('Two goal cards require two confirmations, and either user can end the session', async t=>{
  const {outputFiles}=await build({
    bundle:true,write:false,jsx:'automatic',outdir:'out',define:{__L2T_CONFIG__:JSON.stringify({supabaseAnonKey:'test',supabaseUrl:'https://unavailable.invalid'})},
    plugins:[{name:'local-relay',setup(builder){
      builder.onResolve({filter:/^@supabase\/realtime-js$/},()=>({path:'relay',namespace:'mock'}));
      builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
        const rooms=new Map();
        export class RealtimeClient{
          channel(name){
            const peers=rooms.get(name)||new Set();rooms.set(name,peers);peers.add(this);this.peers=peers;
            return {on:(_,opt,fn)=>{this.receive=fn;return {subscribe:cb=>cb('SUBSCRIBED')}},
              send:async data=>{window.packets.push(data.payload);for(const p of peers)if(p!==this)p.receive(data);return 'ok'}};
          }
          async disconnect(){this.peers.delete(this)}
        }
      `}));
    }}],
    stdin:{resolveDir:resolve('mobile'),loader:'tsx',contents:`
      import { createRoot } from 'react-dom/client';
      import { FriendGoals } from './src/components/FriendGoals';
      import { I18nProvider } from './src/lib/i18n';
      import './src/App.css';
      import './src/shared-shell.css';
      window.packets=[];
      createRoot(document.querySelector('main')).render(<I18nProvider>
        {['local-owner-a','local-owner-b'].map(ownerId=><div className="dp-goals" key={ownerId}><FriendGoals ownerId={ownerId}/></div>)}
      </I18nProvider>);
    `},
  });
  for(const name of ['chromium','webkit'])await t.test(name,async t=>{
    const browser=await engines[name].launch();t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:350,height:850},locale:'tr-TR'});
    page.setDefaultTimeout(13500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main>'}));
    await page.goto('https://comparison.invalid/');
    for(const file of outputFiles)if(file.path.endsWith('.js'))await page.addScriptTag({content:file.text});else await page.addStyleTag({content:file.text});
    const a=page.locator('.friend-goals').first(),b=page.locator('.friend-goals').last();
    for(const card of [a,b])await card.locator('summary').click();
    await a.locator('select').selectOption('1');
    await a.locator('button').first().click();
    const code=await a.locator('input[readonly]').inputValue();
    await b.locator('input').fill(code);
    await b.locator('button').last().click();
    await a.locator('.goal-actions button').first().filter({hasText:/onaylıyorum|Agree/}).click();
    await b.locator('.goal-actions button').first().filter({hasText:/onaylıyorum|Agree/}).waitFor();
    assert.equal(await a.getByText(/^(Arkadaşım|Friend) · /).count(),0);
    await b.locator('.goal-actions button').first().click();
    for(const card of [a,b])await card.getByText(/^(Arkadaşım|Friend) · /).waitFor();
    await b.locator('button').last().click();
    for(const card of [a,b])await card.locator('select').waitFor();
    const packets=await page.evaluate(()=>window.packets);
    assert.ok(packets.length>=4);
    assert.ok(packets.every(p=>Object.keys(p).join()==='body' && !p.body.includes(code)));
    // When a suspended tab wakes after the deadline, a click can beat the
    // throttled timer. Reject late consent synchronously, even in that window.
    await a.locator('button').first().click();
    const lateCode=await a.locator('input[readonly]').inputValue();
    await b.locator('input').fill(lateCode);
    await b.locator('button').last().click();
    const consent=a.locator('.goal-actions button').first().filter({hasText:/onaylıyorum|Agree/});
    await consent.waitFor();
    await consent.evaluate(button=>{
      const now=Date.now();
      Date.now=()=>now+610000;
      button.click();
    });
    await a.locator('select').waitFor({timeout:750});
    assert.equal(await a.getByText(/^(Arkadaşım|Friend) · /).count(),0);
    assert.deepEqual(errors,[]);
  });
});
