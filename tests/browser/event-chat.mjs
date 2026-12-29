// Real React chat sheets with isolated, deliberately delayed fixtures only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const engine = process.env.CHAT_BROWSER || 'chromium';
const origin = 'https://chat.invalid';
const adapters = [
  'export const getEventCommunity=(...args)=>window.fakeRead(...args);',
  'export const actOnEventCommunity=(...args)=>window.fakeWrite(...args);',
  'export const listEventParticipants=()=>{throw Error("unexpected participant lookup")};',
  'export const listJoinedEventChats=()=>{throw Error("unexpected inbox lookup")};',
].join('\n');

function browserFixture({theme,sample}) {
  document.documentElement.dataset.theme=theme;
  const owners=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'];
  window.owners=owners;
  window.writes=[];
  window.historySignals=[];
  window.fakeRead=async (id,token,signal,cursor)=>{
    const account=token.slice(0,1), room=id.split(':')[1];
    const event={id,title:'Paris · '+room,status:'scheduled',startsAt:'2027-06-10T12:00:00Z'};
    const messages=Array.from({length:5},(_,i)=>({
      id:'20000000-0000-4000-8000-00000000000'+i,
      createdAt:'2026-12-29T12:0'+i+':00Z',
      body:cursor?'Foreign history':i===0?'#'.repeat(95):i===4?'Paris · '+room+' / '+account:sample[i-1],
      author:{username:'test'+(i+1),userId:i===2?owners[Number(account)]:'sample',key:'fixture',avatarUrl:null},
    }));
    if(cursor){
      window.historySignals.push(signal);
      await new Promise(resolve=>window.releaseHistory=resolve);
    }
    return {data:{event,eventKey:id,attendees:[],messages,joined:true,memberCount:6,nextBefore:messages[0]},verification:'current'};
  };
  window.fakeWrite=async(id,token,action)=>{
    if(action.action!=='message')throw Error('Unexpected action');
    window.writes.push({id,token,body:action.body});
    await new Promise(resolve=>window.releaseWrite=resolve);
    return {success:true};
  };
}

test('Event chat · token renewal, delayed history, room change and session loss',async t=>{
  const {outputFiles} = await build({
    bundle:true,write:false,jsx:'automatic',outdir:'out',loader:{'.webp':'dataurl'},
    plugins:[{name:'fake-chat',setup(api){
      api.onLoad({filter:/[\\/]eventCommunity\.ts$/},()=>({contents:adapters,loader:'ts'}));
    }}],
    stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
      import {createRoot} from 'react-dom/client';
      import {I18nProvider} from './src/lib/i18n';
      import './src/index.css';
      import './src/App.css';
      import './src/reference-theme.css';
      import './src/shared-shell.css';
      import './src/dark-theme.css';
      import {EventCompanionsPanel} from './src/components/EventCompanionsPanel';
      const root=createRoot(document.getElementById('root'));
      window.renderRoom=(room,account,token)=>{
        const props={event:{id:'ticketmaster:'+room,title:'Paris · '+room},ownerId:window.owners[account],
          accessToken:token,initialChatOpen:true,onOpenAccount(){},onNotice(){}};
        root.render(<I18nProvider><div className="editorial-app"><EventCompanionsPanel {...props}/></div></I18nProvider>);
      };
    `},
  });
  const browser=await engines[engine].launch();
  t.after(()=>browser.close());
  for(const [locale,theme,send,sample] of [
    ['tr','dark','Gönder',['Nerede buluşalım?', 'Müzenin girişinde.', 'Harika, görüşürüz!']],
    ['en','light','Send',['Where should we meet?', 'At the museum entrance.', 'Great, see you there!']],
    ['sq','light','Dërgo',['Ku takohemi?', 'Në hyrje të muzeut.', 'Shihemi atje!']],
    ['ro','dark','Trimite',['Unde ne întâlnim?', 'La intrarea muzeului.', 'Ne vedem acolo!']],
  ])await t.test(locale+' 320×568 · '+theme, async()=>{
    const page=await browser.newPage({locale,viewport:{width:320,height:568},serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(3500);
    const errors=[];
    try{
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        if(route.request().url()===origin+'/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'});
        errors.push('Unexpected network request');return route.abort();
      });
      await page.goto(origin);
      await page.evaluate(browserFixture,{theme,sample});
      await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});
      await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
      const room=(name,account,token)=>page.evaluate(args=>window.renderRoom(...args),[name,account,token]);
      const sheet=page.locator('.event-chat-sheet'), input=sheet.locator('textarea');
      const button=sheet.locator('.event-chat-send');
      const verify=async (name,account)=>{
        await sheet.getByText('Paris · '+name+' / '+account,{exact:true}).waitFor();
        assert.equal(await input.inputValue(),'');
        assert.equal(await button.getAttribute('aria-label'),send);
        assert.doesNotMatch(await sheet.innerText(),/Foreign history/);
      };
      await room('Musee',0,'0-reader');
      await verify('Musee',0);
      await input.focus();
      await page.keyboard.type('Sample');
      await page.keyboard.press('Enter');
      await page.keyboard.type('draft');
      assert.equal(await input.inputValue(),'Sample\ndraft');
      assert.equal(await page.evaluate(()=>window.writes.length),0);
      await page.keyboard.press('Tab');
      assert.ok(await button.evaluate(node=>node===document.activeElement));
      assert.deepEqual(await sheet.evaluate(element=>[element,...element.querySelectorAll('.event-chat-topbar,.event-chat-thread,.event-chat-compose,.event-chat-message')]
        .filter(node=>node.scrollWidth>node.clientWidth+1).map(node=>[node.className,node.scrollWidth,node.clientWidth])),[]);
      if(process.env.CHAT_EVIDENCE)await page.screenshot({path:resolve(process.env.CHAT_EVIDENCE,engine+'-'+locale+'.png'),animations:'disabled'});
      await room('Musee',0,'0-refreshed');
      assert.equal(await input.inputValue(),'Sample\ndraft');
      await sheet.locator('.event-chat-earlier').press('Enter');
      await page.waitForFunction(()=>!!window.releaseHistory);
      await page.keyboard.press('Escape');
      await sheet.waitFor({state:'detached'});
      await page.locator('.event-companions-actions .primary-wide').press('Enter');
      await input.waitFor();
      assert.equal(await input.inputValue(),'Sample\ndraft');
      assert.equal(await button.isEnabled(),true);
      assert.equal(await page.evaluate(()=>{window.releaseHistory();window.releaseHistory=null;return window.historySignals[0].aborted;}),true);
      await sheet.locator('.event-chat-earlier').press('Enter');
      await page.waitForFunction(()=>!!window.releaseHistory);
      await room('Jardin',0,'0-refreshed');
      await verify('Jardin',0);
      assert.equal(await page.evaluate(()=>{window.releaseHistory();return window.historySignals[1].aborted;}),true);
      assert.doesNotMatch(await sheet.innerText(),/Foreign history/);
      await input.fill('In progress');
      await button.press('Enter');
      await page.waitForFunction(()=>!!window.releaseWrite);
      await room('Jardin',1,'1-reader');
      await verify('Jardin',1);
      await input.fill('Local draft');
      await page.evaluate(()=>window.releaseWrite());
      assert.deepEqual(await page.evaluate(()=>window.writes),[{id:'ticketmaster:Jardin',token:'0-refreshed',body:'In progress'}]);
      assert.equal(await input.inputValue(),'Local draft');
      await room('Jardin',1,undefined);
      await sheet.waitFor({state:'detached'});
      assert.doesNotMatch(await page.locator('body').innerText(),/Local draft|Paris · Jardin/);
      assert.equal(await page.evaluate(()=>Object.values(localStorage).some(value=>/draft|progress|Jardin|history/.test(value))),false);
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  });
});
