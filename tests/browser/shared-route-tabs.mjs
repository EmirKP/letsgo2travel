// Run from the project root with PLAYWRIGHT_MODULE set if Playwright is external.
// Both real mobile panels share a synthetic trip. All traffic is intercepted.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const { chromium, webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1';
const api = '/api/trip-collaboration';
const trip = { id: '00000000-1111-4222-8333-000000000000', title: 'Paris', memberCount: 2,
  destinationCountry: 'Fransa', destinationCity: 'Paris', startDate: '2027-06-10', endDate: '2027-06-12' };

test('Shared route survives switching tabs, checks concurrent edits and rechecks access before resuming', async t => {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: resolve('mobile'), contents: `
      import { createRoot } from 'react-dom/client';
      import { TripCollaborationHub } from './src/components/TripCollaborationHub';
      import { I18nProvider } from './src/lib/i18n';
      import './src/index.css';
      import './src/App.css';
      const who = location.search.slice(1);
      createRoot(document.getElementById('root')).render(<I18nProvider>
        <TripCollaborationHub accessToken={'fixture-' + who} userId={who} refreshKey="" onNotice={()=>{}} />
      </I18nProvider>);` },
    bundle: true, write: false, outdir: '.', jsx: 'automatic', target: 'es2022', minify:true,
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.png':'dataurl', '.webp':'dataurl', '.jpg':'dataurl', '.svg':'dataurl', '.woff2':'dataurl' },
  });
  const files = ext => bundle.outputFiles.find(f => f.path.endsWith(ext)).contents;
  const errors = [], writes = [];
  const roles = { owner:'owner', editor:'editor' };
  let revision = 1, stops = [{ id:'s1', title:'Louvre', day:trip.startDate }], editorReads = 0;
  let pendingRead, pendingSave, unavailable = false, loseReply = false;
  async function open(engine, who) {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ locale:'tr-TR', viewport:{width:390,height:844}, serviceWorkers:'block', reducedMotion:'reduce' });
    await context.route('**/*', async r => {
      const req = r.request(), url = new URL(req.url());
      const path = url.pathname;
      const data = value => r.fulfill({json:{data:value}});
      const fail = status => r.fulfill({status,json:{error:'fixture'}});
      if (url.origin !== origin) { errors.push(url.origin); return r.abort(); }
      if (path === '/') return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>'});
      if (path === '/app.css') return r.fulfill({contentType:'text/css',body:Buffer.from(files('.css'))});
      if (path === '/app.js') return r.fulfill({contentType:'text/javascript',body:Buffer.from(files('.js'))});
      if (!path.startsWith(api) || req.headers().authorization !== 'Bearer fixture-' + who) {
        errors.push('Unexpected request ' + path);
        return fail(401);
      }
      if (path === api && !url.search) return data([{...trip,role:roles[who]}]);
      if (path === api && url.searchParams.get('tripId') === trip.id) {
        if (unavailable) return fail(503);
        return data({trip,myRole:roles[who],itineraryAvailable:true,options:[],expenses:[],balances:[],budget:{currency:'EUR'},
          members:Object.entries(roles).map(([userId,role])=>({userId,role,name:userId}))});
      }
      if (path !== api+'/itinerary') return fail(404);
      if (who === 'editor' && req.method() === 'GET') {
        editorReads++;
        if (pendingRead) await pendingRead.promise;
      }
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        writes.push({who,revision:body.revision});
        if (!roles[who] || roles[who] === 'viewer') return fail(403);
        if (body.tripId !== trip.id || body.revision !== revision) return fail(409);
        stops = body.stops;
        revision++;
        // The change has been accepted, but its response can arrive after
        // a demotion. The old role must never re-enable editing on return.
        const accepted = {role:roles[who],revision,stops};
        if (pendingSave) await pendingSave.promise;
        if (loseReply) { loseReply = false; return fail(503); }
        return data(accepted);
      }
      return roles[who] ? data({role:roles[who],revision,stops}) : fail(403);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin + '/?' + who,{waitUntil:'domcontentloaded',timeout:9000});
    await page.locator('.trip-collaboration-open').click();
    await page.locator('.shared-itinerary button').first().click();
    await page.getByRole('button',{name:'Düzenle Louvre'}).click();
    return page;
  }
  const [owner,editor] = await Promise.all([open(webkit,'owner'),open(chromium,'editor')]);
  const tab = name => editor.getByRole('tab',{name,exact:true}).click();
  const title = page => page.getByLabel('Durak adı');
  const save = page => page.getByRole('button',{name:'Rotaya kaydet'});
  const panel = editor.locator('.shared-itinerary');
  await title(editor).fill('Editörün taslağı');
  const visibility = mode => editor.evaluate(value => {
    Object.defineProperty(document,'visibilityState',{configurable:true, value});
    document.dispatchEvent(new Event('visibilitychange'));
  }, mode);
  await visibility('hidden');
  pendingRead = Promise.withResolvers();
  try {
    const reading = editor.waitForRequest(r => r.url().includes(api+'/itinerary') && r.method()==='GET');
    await visibility('visible');
    await reading;
    assert.equal(await save(editor).count(),0,'Returning from background must confirm access before editing');
    assert.equal(await panel.locator('.shared-route-stop').count(),0);
  } finally { pendingRead.resolve(); }
  assert.equal(await title(editor).inputValue(),'Editörün taslağı');
  await editor.context().setOffline(true);
  await panel.getByText('Rota yüklenemedi. Tekrar dene.').waitFor();
  assert.equal(await save(editor).count(),0);
  await editor.context().setOffline(false);
  assert.equal(await title(editor).inputValue(),'Editörün taslağı');
  assert.equal(writes.length,0);
  t.diagnostic('Background and offline transitions hide shared data until access is confirmed and preserve local drafts.');
  await tab('Liste');
  assert.equal(await panel.isVisible(),false);
  await title(owner).fill('Louvre • sabah');
  await save(owner).click();
  await owner.getByText('Louvre • sabah',{exact:true}).waitFor();
  await tab('Ekip');
  assert.equal(await panel.locator('button').first().getAttribute('aria-expanded'),'true','The draft was discarded on tab change');
  await panel.getByRole('alert').waitFor();
  assert.equal(await title(editor).inputValue(),'Editörün taslağı');
  assert.equal(await title(editor).isEditable(),false);
  assert.equal(await save(editor).count(),0);
  assert.equal(stops[0].title,'Louvre • sabah');
  t.diagnostic('Concurrent edit retained as a read-only draft across Ekip → Liste → Ekip.');
  await panel.getByRole('button',{name:'Taslağı düzenlemeye devam et'}).click();
  await tab('Liste');
  await editor.getByRole('button',{name:'Listeyi yenile'}).click();
  await editor.getByRole('tab',{name:'Ekip'}).waitFor();
  await tab('Ekip');
  assert.equal(await title(editor).inputValue(),'Editörün taslağı');
  assert.equal(await title(editor).isEditable(),true);
  assert.deepEqual(writes,[{who:'owner',revision:1}]);
  t.diagnostic('A list refresh preserved the reviewed draft without sending it.');
  await tab('Liste');
  unavailable = true;
  await editor.getByRole('button',{name:'Listeyi yenile'}).click();
  const retry = editor.getByRole('button',{name:'Yeniden dene'});
  await retry.waitFor();
  assert.equal(await panel.isVisible(),false);
  unavailable = false;
  await retry.click();
  await tab('Ekip');
  assert.equal(await title(editor).inputValue(),'Editörün taslağı');
  t.diagnostic('A temporary workspace outage hid stale controls and preserved the draft through retry.');
  await tab('Oylama');
  const beforeDisconnect = editorReads;
  await editor.context().setOffline(true);
  await editor.waitForFunction(() => !navigator.onLine);
  await tab('Ekip');
  await panel.getByText('Rota yüklenemedi. Tekrar dene.').waitFor();
  assert.equal(await save(editor).count(),0);
  assert.equal(editorReads,beforeDisconnect);
  await editor.context().setOffline(false);
  assert.equal(await title(editor).inputValue(),'Editörün taslağı');
  assert.equal(editorReads,beforeDisconnect+1);
  t.diagnostic('Offline reopening showed no cached controls. Reconnection revalidated the draft once.');
  await tab('Bütçe');
  const readsBefore = editorReads;
  delete roles.editor;
  pendingRead = Promise.withResolvers();
  try {
    const read = editor.waitForRequest(r => r.url().includes(api+'/itinerary') && r.method()==='GET');
    await tab('Ekip');
    await read;
    assert.equal(await save(editor).count(),0,'No stale edit controls during membership recheck');
    assert.equal(await panel.locator('.shared-route-stop').count(),0);
  } finally { pendingRead.resolve(); }
  await panel.getByText('Erişimini kontrol et.').waitFor();
  assert.equal(editorReads,readsBefore+1);
  assert.equal(await title(editor).count(),0);
  assert.equal(await save(editor).count(),0);
  assert.equal(await owner.getByText('Louvre • sabah',{exact:true}).isVisible(),true);
  roles.editor = 'editor';
  await panel.getByRole('button',{name:'Yenile'}).click();
  await panel.getByRole('button',{name:'Düzenle Louvre • sabah'}).waitFor();
  assert.equal(await title(editor).count(),0,'A revoked draft must not reappear after readmission');
  assert.deepEqual(writes,[{who:'owner',revision:1}]);
  t.diagnostic('Revocation while inactive prevented stale edits and cleared the draft, even after readmission.');
  await panel.getByRole('button',{name:'Düzenle Louvre • sabah'}).click();
  await title(editor).fill('Louvre • öğle');
  pendingSave = Promise.withResolvers();
  try {
    const write = editor.waitForRequest(r => r.url().endsWith(api+'/itinerary') && r.method()==='POST');
    await save(editor).click();
    await write;
    await tab('Liste');
    assert.equal(stops[0].title,'Louvre • öğle');
    roles.editor = 'viewer';
    await tab('Ekip');
    assert.equal(await save(editor).count(),0);
  } finally { pendingSave.resolve(); }
  await panel.getByText('Louvre • öğle',{exact:true}).waitFor();
  assert.equal(await panel.getByRole('button',{name:/Düzenle|Durak ekle/}).count(),0);
  assert.deepEqual(writes,[{who:'owner',revision:1},{who:'editor',revision:2}]);
  assert.deepEqual(errors,[]);
  t.diagnostic('One delayed save across a tab change respected the latest viewer role. No external requests or page errors.');
  const ownerPanel = owner.locator('.shared-itinerary');
  const refreshOwner = () => ownerPanel.getByRole('button',{name:'Yenile'}).click();
  await refreshOwner();
  await ownerPanel.getByText('Louvre • öğle',{exact:true}).waitFor();
  await ownerPanel.getByRole('button',{name:'Durak ekle'}).click();
  await title(owner).fill('Orsay');
  loseReply = true;
  await save(owner).click();
  await ownerPanel.getByText('Kaydı doğrulayamadık. Yenileyip kontrol et.').waitFor();
  await refreshOwner();
  await ownerPanel.getByText('Orsay',{exact:true}).waitFor();
  if (await save(owner).isVisible()) {
    await save(owner).click();
    await owner.waitForFunction(() => document.querySelectorAll('.shared-route-stop').length === 3);
  }
  t.diagnostic('Accepted Orsay entries after response loss and refresh: ' + stops.filter(stop=>stop.title==='Orsay').length);
  assert.equal(stops.filter(stop=>stop.title==='Orsay').length,1);
  assert.equal(await title(owner).count(),0);
  assert.equal(await ownerPanel.getByRole('alert').count(),0);
  assert.deepEqual(writes,[{who:'owner',revision:1},{who:'editor',revision:2},{who:'owner',revision:3}]);
  assert.deepEqual(errors,[]);
});

test('A token refresh keeps the local draft private, and switching trips or accounts discards it', async t => {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: resolve('mobile'), contents: `
      import { createRoot } from 'react-dom/client';
      import { SharedItinerary } from './src/components/SharedItinerary';
      import { I18nProvider } from './src/lib/i18n';
      const root = createRoot(document.getElementById('root'));
      window.openFixture = ({user,token,id}) => root.render(<I18nProvider>
        <SharedItinerary key={user} accessToken={token} trip={{id,startDate:'2027-06-10',endDate:'2027-06-12'}}
          label={(_,en)=>en} dateText={day=>day} />
      </I18nProvider>);
    ` },
    bundle:true, write:false, jsx:'automatic', target:'es2022', minify:true, loader:{'.css':'empty'},
    define:{'process.env.NODE_ENV':'"production"'},
  });
  const other = '00000000-1111-4222-8333-000000000001';
  for (const engine of [webkit,chromium]) {
    const browser=await engine.launch();
    try {
      const page=await browser.newPage({viewport:{width:320,height:720},serviceWorkers:'block',reducedMotion:'reduce'});
      const errors=[],reads=[];
      let pause;
      page.setDefaultTimeout(6000);
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',async route=>{
        const request=route.request(),url=new URL(request.url());
        if(url.href===origin+'/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
        const token=request.headers().authorization,id=url.searchParams.get('tripId');
        if(url.origin!==origin||url.pathname!==api+'/itinerary'||request.method()!=='GET'||
           !['Bearer a1','Bearer a2','Bearer b1'].includes(token)||![trip.id,other].includes(id)){
          errors.push('Unexpected '+request.method()+' '+url.pathname);
          return route.abort();
        }
        reads.push([token,id]);
        if(pause)await pause.promise;
        const title=token==='Bearer b1'?'Viewer route':id===trip.id?'Paris':'Berlin';
        return route.fulfill({json:{data:{role:token==='Bearer b1'?'viewer':'editor',revision:1,
          stops:[{id:'s1',title,day:trip.startDate}]}}});
      });
      await page.goto(origin);
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      const render=(user,token,id)=>page.evaluate(props=>window.openFixture(props),{user,token,id});
      const expand=()=>page.getByRole('button',{name:'Shared route +'}).click();
      const input=page.getByLabel('Stop name');
      await render('first','a1',trip.id);
      await expand();
      await page.getByRole('button',{name:'Edit Paris'}).click();
      await input.fill('Unsent local change');
      pause=Promise.withResolvers();
      try {
        const check=page.waitForRequest(req=>req.headers().authorization==='Bearer a2');
        await render('first','a2',trip.id);await check;
        assert.equal(await input.count(),0,'Do not show a stale draft until the new session confirms permissions');
        assert.equal(await page.locator('.shared-route-stop').count(),0);
      } finally {pause.resolve();pause=null;}
      assert.equal(await input.inputValue(),'Unsent local change');
      await render('first','a2',other);
      await expand();
      await page.getByRole('button',{name:'Edit Berlin'}).click();
      assert.equal(await input.inputValue(),'Berlin');
      await input.fill('For the first account only');
      await render('second','b1',other);
      await expand();
      await page.getByText('Viewer route',{exact:true}).waitFor();
      assert.equal(await input.count(),0);
      assert.equal(await page.getByRole('button',{name:/Edit|Add stop/}).count(),0);
      assert.deepEqual(reads,[['Bearer a1',trip.id],['Bearer a2',trip.id],['Bearer a2',other],['Bearer b1',other]]);
      assert.deepEqual(errors,[]);
      t.diagnostic(engine.name()+': user and trip transitions isolated, four reads, zero writes.');
    } finally {await browser.close();}
  }
});
