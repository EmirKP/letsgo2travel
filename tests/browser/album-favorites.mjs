// Run from the project root with PLAYWRIGHT_MODULE set if Playwright is external.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://album.invalid';
const owner = '11111111-aaaa-4111-8111-111111111111';
// Generated solid-colour HEIC, no personal media.
const heic = Buffer.from('AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAVdtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABewABAAAAAAAAAFMAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA12lwcnAAAAC4aXBjbwAAAHlodmNDAQNwAAAAkAAAAAAAPPAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAPLoCQGEAAQAsQgEBA3AAAAMAkAAAAwAAAwA8oAgIBAWW6kkprm4CGgwIAAADAMgAAAMACEBiAAEAB0QBwXKwYkAAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAABAAAAAQAAAAAQcGl4aQAAAAADCAgIAAAAF2lwbWEAAAAAAAAAAQABBIECAwQAAABbbWRhdAAAAE8oAa8TIXzWQOaocNP//AZRX8TZ4ez3S0nm9kO5rs7ZgRS2lAAAPiCjAiltKAAARoAAlAAKyJMAAMcABzAAAAMAtICHAAADAAADAAADAAaU', 'base64');
const { outputFiles } = await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true,
  define:{ __L2T_CONFIG__:JSON.stringify({supabaseUrl:origin,supabaseAnonKey:'local-only'}), 'process.env.NODE_ENV':'"production"' },
  stdin:{ loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import { createRoot } from 'react-dom/client';
    import { I18nProvider } from './src/lib/i18n';
    import { PrivateAlbum } from './src/components/PrivateAlbum';
    import { flushFavorites } from './src/lib/favoriteSync';
    import { readSavedLibrarySnapshot, setFavoriteDestinations, toggleFavoriteDestination } from './src/lib/storage';
    const owner = '${owner}';
    const france = {alpha3:'FRA',name:'France',createdAt:'2026-12-19'};
    window.qa = {
      seed() { setFavoriteDestinations([france], owner); setFavoriteDestinations([france], 'other'); },
      remove(country=france) { toggleFavoriteDestination(country, owner, false); },
      sync() { return flushFavorites(owner,'local-only'); },
      state() {
        const {items,pending,unavailable} = readSavedLibrarySnapshot(owner).favorites;
        const other = readSavedLibrarySnapshot('other').favorites;
        return {codes:items.map(i=>i.alpha3),pending:!!pending,unavailable,other:other.items.map(i=>i.alpha3)};
      }
    };
    const journeys = [{id:'p',title:'Paris',startDate:'2026-12-01'},{id:'r',title:'Roma',startDate:null}];
    createRoot(document.getElementById('root')).render(<I18nProvider><PrivateAlbum owner={owner} journeys={journeys}/></I18nProvider>);
  `},
});
const script = outputFiles.find(f=>f.path.endsWith('.js')).text;

for (const engine of ['chromium','webkit']) test(engine + ' · isolated mobile storage', async t => {
  const browser = await engines[engine].launch();
  t.after(()=>browser.close());
  const context = await browser.newContext({locale:'en',serviceWorkers:'block',viewport:{width:375,height:812},reducedMotion:'reduce'});
  const errors = [];
  let offline = false, writes = 0, countries = ['250','380','legacy'];
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.protocol === 'blob:' && url.origin === origin) return route.continue();
    if (req.url() === origin + '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id=root></div><input id=picker type=file>'});
    if (url.origin !== origin || url.pathname !== '/rest/v1/profiles' || url.searchParams.get('id') !== 'eq.'+owner ||
        req.headers().authorization !== 'Bearer local-only' || !['GET','PATCH'].includes(req.method())) {
      errors.push('Unexpected request ' + url.pathname);
      return route.abort();
    }
    if (offline) return route.abort('internetdisconnected');
    if (req.method()==='GET') return route.fulfill({json:[{id:owner,wishlist_countries:countries}]});
    if (++writes > 1) return route.fulfill({status:403,json:{error:'fixture denied retry'}});
    countries = req.postDataJSON().wishlist_countries;
    return route.abort('connectionreset'); // Accepted remotely, but the acknowledgement was lost.
  });
  async function open(locale='en') {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', e=>errors.push(e.message));
    await page.goto(origin);
    await page.evaluate(language=>localStorage.setItem('l2t-language-v1',language),locale);
    await page.addScriptTag({content:script});
    await page.locator('.mt-private-header button:enabled').waitFor();
    return page;
  }
  await t.test('Offline removal survives a lost response, a refused retry and a second relaunch',async()=>{
    let page = await open();
    await page.evaluate(()=>qa.seed());
    offline = true; await context.setOffline(true);
    await page.evaluate(()=>qa.remove());
    await page.close();
    page = await open();
    assert.equal(await page.evaluate(()=>navigator.onLine),false);
    const initial = {codes:[],pending:true,unavailable:false,other:['FRA']};
    assert.deepEqual(await page.evaluate(()=>qa.state()),initial);
    assert.equal(await page.evaluate(()=>qa.sync()),'pending');
    offline = false; await context.setOffline(false);
    assert.equal(await page.evaluate(()=>qa.sync()),'pending');
    assert.deepEqual([...countries].sort(),['380','legacy']);
    await page.close();
    page = await open();
    assert.deepEqual(await page.evaluate(()=>qa.state()),initial);
    const result = await page.evaluate(()=>qa.sync());
    await page.close();
    page = await open();
    assert.deepEqual(await page.evaluate(()=>qa.state()),{...initial,codes:['ITA'],pending:false});
    assert.deepEqual(result,{saved:countries});
    assert.equal(await page.evaluate(()=>qa.sync()),'idle');
    // A refusal really is a rollback if the country was still on the server.
    await page.evaluate(()=>qa.remove({alpha3:'ITA',name:'Italy'}));
    assert.equal(await page.evaluate(()=>qa.sync()),'rejected');
    assert.deepEqual(await page.evaluate(()=>qa.state()),{...initial,codes:['ITA'],pending:false});
    await page.close();
  });
  const messages = {en:/access.*select/i,tr:/erişilemedi.*yeniden seç/,sq:/Zgjidhi përsëri/,ro:/Alege-le din nou/};
  await t.test('An unavailable cloud original cannot be mistaken for a codec problem',async()=>{
    const page=await open();
    try {
      await page.evaluate(()=>{
        const original = File.prototype.slice;
        File.prototype.slice=function(start,end,...args){
          if(this.name==='cloud.HEIC' && start===0 && end===1){
            return {arrayBuffer:()=>new Promise(()=>{})};
          }
          return original.call(this,start,end,...args);
        };
      });
      await page.locator('.mt-private input').setInputFiles({name:'cloud.HEIC',mimeType:'image/heic',buffer:Buffer.from('unavailable')});
      const warning=await page.getByRole('alert').innerText();
      assert.match(warning,messages.en);
      assert.doesNotMatch(warning,/HEIC|storage/);
      assert.equal(await page.locator('.mt-private-grid button').count(),0);
      assert.ok(await page.locator('.mt-private-header button').isEnabled());
    } finally { await page.close(); }
  });
  await t.test('A local copy belongs to one selected trip across relaunch, reassignment and deletion',async()=>{
    const page=await open();
    const select=page.locator('.mt-private select').first();
    const tiles=page.locator('.mt-private-grid button');
    await select.selectOption('p');
    await page.locator('.mt-private-header button:enabled').waitFor();
    await page.locator('.mt-private input').evaluate(node=>{
      const data=new DataTransfer(),canvas=document.createElement('canvas');
      const bytes=Uint8Array.from(atob(canvas.toDataURL('image/jpeg').split(',')[1]),c=>c.charCodeAt(0));
      data.items.add(new File([bytes],'test.jpg',{type:'image/jpeg'}));
      node.files=data.files; node.dispatchEvent(new Event('change',{bubbles:true}));
    });
    await tiles.first().click();
    await page.locator('[role=dialog] select').selectOption('r');
    await tiles.first().waitFor({state:'detached'});
    await page.close();
    const second=await open();
    assert.equal(await second.locator('.mt-private-grid button').count(),1);
    await second.locator('.mt-private select').selectOption('r');
    await second.locator('.mt-private-header button:enabled').waitFor();
    assert.equal(await second.locator('.mt-private-clear').count(),0);
    await second.locator('.mt-private-grid button').click();
    await second.locator('[role=dialog] .mt-private-delete').click();
    await second.locator('[role=alertdialog] .mt-private-delete').click();
    await second.locator('.mt-private-grid button').waitFor({state:'detached'});
    await second.close();
  });
  for (const [locale,access] of Object.entries(messages)) await t.test(locale + ' · unavailable selection, HEIC retry, copy removal and original bytes',async()=>{
    const page = await open(locale), picker = page.locator('#picker'), input = page.locator('.mt-private input');
    const directory = mkdtempSync(join(tmpdir(),'l2t-album-'));
    const source = join(directory,'selected.HEIC');
    try {
      // Remove only our temporary fixture after selection, before sending it to the album.
      writeFileSync(source,heic);
      try { await picker.setInputFiles(source); } finally { unlinkSync(source); }
      await input.evaluate(node=>{
        node.files = document.getElementById('picker').files;
        node.dispatchEvent(new Event('change',{bubbles:true}));
      });
      const warning = page.getByRole('alert'), tiles = page.locator('.mt-private-grid button');
      assert.match(await warning.innerText(),access);
      assert.doesNotMatch(await warning.innerText(),/HEIC|storage/);
      assert.equal(await tiles.count(),0);
      writeFileSync(source,heic);
      try {
        await input.setInputFiles(source);
        await page.waitForFunction(()=>document.querySelector('.mt-private-grid button') || document.querySelector('[role=alert]')?.innerText.includes('HEIC'));
        if (!await tiles.count()) {
          assert.match(await warning.innerText(),/HEIC.*JPEG/);
          await input.evaluate(node=>{
            const canvas = document.createElement('canvas'), data = new DataTransfer();
            const bytes = Uint8Array.from(atob(canvas.toDataURL('image/jpeg').split(',')[1]),c=>c.charCodeAt(0));
            window.original = new File([bytes],'converted.jpg',{type:'image/jpeg'});
            window.expectedBytes = bytes;
            data.items.add(window.original);
            node.files = data.files;
            node.dispatchEvent(new Event('change',{bubbles:true}));
          });
          t.diagnostic('HEIC unsupported in this browser. Retried with a generated JPEG.');
        }
        await tiles.first().click();
        assert.equal(await warning.count(),0);
        await page.locator('[role=dialog] .mt-private-delete').click();
        await page.locator('[role=alertdialog] .mt-private-delete').click();
        await tiles.first().waitFor({state:'detached'});
        assert.deepEqual(readFileSync(source),heic);
        assert.ok(await page.evaluate(async()=>{
          if (!window.original) return true;
          const bytes = new Uint8Array(await window.original.arrayBuffer());
          return bytes.length === window.expectedBytes.length && bytes.every((b,i)=>b===window.expectedBytes[i]);
        }));
      } finally { unlinkSync(source); }
    } finally { rmdirSync(directory); await page.close(); }
    const reopened = await open(locale);
    assert.equal(await reopened.locator('.mt-private-grid button').count(),0);
    await reopened.close();
  });
  assert.deepEqual(errors,[]);
});
