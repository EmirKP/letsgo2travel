// All responses and location readings are synthetic. Nothing leaves this context.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const browsers = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://passport.invalid';
const result = await build({
  bundle:true, write:false, outdir:'.', jsx:'automatic', minify:true, loader:{'.webp':'file'},
  define:{ 'process.env.NODE_ENV':'"production"' },
  stdin:{ loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import { createRoot } from 'react-dom/client';
    import { useState } from 'react';
    import { I18nProvider } from './src/lib/i18n';
    import { VisitProofPanel } from './src/components/VisitProofPanel';
    import { useVisitProof } from './src/lib/useVisitProof';
    import { explorerCollection } from './src/lib/explorerCollection';
    window.reads=0;
    Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition(done){
      window.reads++;
      done({coords:{latitude:50.85,longitude:4.35,accuracy:22},timestamp:Date.now()});
    }}});
    function Fixture({owner}) {
      const proof = useVisitProof(owner,owner);
      const [awards,set] = useState([]);
      // A local souvenir and a server verification of the same country count once.
      const card = explorerCollection([],[],proof.seals,[{code:'BEL',date:'2026-01-01'}],[]);
      return <><output data-error={proof.error} data-ready={proof.enabled&&!proof.busy}
        data-source={card.countries[0].source} data-awards={awards.length} data-stamps={card.stamps}/>
        {proof.enabled && <VisitProofPanel proof={proof} onAward={row=>set(prev=>[...prev,row.code])}/>}</>;
    }
    const root = createRoot(document.getElementById('root'));
    window.switchUser=owner=>root.render(<I18nProvider><Fixture key={owner} owner={owner}/></I18nProvider>);
    window.switchUser('first');
  `},
});
const script=result.outputFiles.find(f=>f.path.endsWith('.js')).text;

for (const engine of ['chromium','webkit']) test(engine+' · lost visit acknowledgement and reopening', async t=>{
  const browser=await browsers[engine].launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({locale:'en',serviceWorkers:'block',reducedMotion:'reduce'});
  const errors=[];
  let writes=0;
  const rows=[];
  let interrupted;
  const received=new Promise(resolve=>{interrupted=resolve;});
  let failure='lost';
  await context.route('**/*',async route=>{
    const req=route.request();
    if(req.url()===origin+'/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id=root></div>'});
    if(req.resourceType()==='image')return route.abort();
    if(req.url()!==origin+'/api/visit-proofs'){ errors.push(req.url()); return route.abort(); }
    const owner=req.headers().authorization;
    if(req.method()==='GET')return route.fulfill({json:{data:owner==='Bearer first'?rows:[]}});
    const body=req.postDataJSON();
    if(body.action==='start')return route.fulfill({json:{challenge:'sample'}});
    if(body.action!=='verify'||owner!=='Bearer first'||body.code!=='BEL'){
      errors.push('Unexpected action'); return route.abort();
    }
    writes++;
    const created=!rows.length;
    if(failure==='unsaved')return route.fulfill({status:503,json:{error:'Unconfirmed'}});
    if(created)rows.push({code:'BEL',date:'2026-01-10',visible:false});
    if(failure==='interrupted'){ interrupted(); return; } // close before receiving any reply
    if(failure==='lost')return route.abort('connectionreset');
    if(failure==='timeout')return route.fulfill({status:504,json:{error:'timeout'}});
    return route.fulfill({json:{data:rows,created}});
  });
  const open=async()=>{
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4500);
    await page.goto(origin);
    await page.evaluate(()=>localStorage.setItem('l2t-language-v1','en'));
    await page.addScriptTag({content:script});
    await page.waitForSelector('output[data-ready=true]',{state:'attached'});
    return page;
  };
  let page=await open();
  const verify=async()=>{
    const prior=writes;
    const reads=await page.evaluate(()=>window.reads);
    await page.locator('.visit-proof .primary-wide').click();
    await page.waitForFunction(n=>window.reads===n,reads+1);
    await page.waitForSelector('output[data-ready=true]',{state:'attached'});
    assert.equal(writes,prior+1);
    return page.locator('output').evaluate(e=>[e.dataset.stamps,e.dataset.awards,e.dataset.source]);
  };
  assert.deepEqual(await verify(),['1','1','server']);
  failure='ok';
  assert.deepEqual(await verify(),['1','1','server']);
  assert.equal(await page.evaluate(()=>window.reads),2);
  assert.ok(!await page.evaluate(()=>JSON.stringify(localStorage).includes('50.85')));
  await page.close();
  page=await open();
  assert.equal(await page.locator('output').getAttribute('data-source'),'server');
  assert.equal(await page.locator('output').getAttribute('data-awards'),'0');
  assert.equal(await page.evaluate(()=>window.reads),0);
  await page.evaluate(()=>window.switchUser('other'));
  await page.waitForSelector('output[data-source=local][data-ready=true]',{state:'attached'});
  await page.close();
  rows.length=0;
  page=await open();
  failure='unsaved';
  assert.deepEqual(await verify(),['1','0','local']);
  failure='timeout';
  assert.deepEqual(await verify(),['1','1','server']);
  await page.close();
  rows.length=0;
  page=await open();
  failure='interrupted';
  await page.locator('.visit-proof .primary-wide').click();
  await received;
  await page.close();
  const before=writes;
  page=await open();
  assert.deepEqual(await page.locator('output').evaluate(e=>[e.dataset.stamps,e.dataset.awards,e.dataset.source]),
    ['1','0','server']);
  assert.equal(writes,before);
  assert.equal(await page.evaluate(()=>window.reads),0);
  assert.deepEqual(errors,[]);
});
