import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { outputFiles } = await build({
  bundle:true, write:false, jsx:'automatic', define:{'process.env.NODE_ENV':'"production"'},
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import { createRoot } from 'react-dom/client';
    import { useState } from 'react';
    import { TourExtras } from './src/components/TourExtras';
    window.exportsSeen=[];
    window.Capacitor={Plugins:{JourneyMovie:{shareWalk:async ({rows})=>window.exportsSeen.push(rows)}}};
    function Guide({visible,failed,testing}) {
      const [enabled,set]=useState(false);
      return <>
        <button id="gps" onClick={()=>set(!enabled)}>{enabled?'on':'off'}</button>
        <TourExtras menu active t={(_,en)=>en} visible={visible} enabled={enabled}
          failed={failed} accuracy={window.accuracy??15} measuredAt={window.fixTime??10000} testing={testing}
          location={enabled?{latitude:window.latitude??41.0123456,longitude:28.978035}:undefined}
          toggle={()=>set(!enabled)}/>
      </>;
    }
    const root=createRoot(document.querySelector('#root'));
    window.show=(key,visible=true,failed=false,testing=false)=>root.render(<Guide key={key} visible={visible} failed={failed} testing={testing}/>);
    window.show('a');
  `},
});
for(const name of ['chromium','webkit'])test(name+' · GPS ownership, minimisation, background stop and voluntary GPX export', async t=>{
  const browser=await engines[name].launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:outputFiles[0].text});
  const button=name=>page.getByRole('button',{name});
  const gps=page.locator('#gps');
  const start=async()=>{
    await page.locator('details:not([open]) summary').click();
    await button('Start GPS recording').click();
    await page.getByRole('button',{name:'Stop walk recording · 1 point',exact:true}).waitFor();
    assert.equal(await gps.textContent(),'on');
  };
  assert.equal(await gps.textContent(),'off');
  assert.equal(await button(/Measure UI FPS/).count(),0);
  await start();
  await page.evaluate(()=>window.show('a',false));
  await page.waitForFunction(()=>document.querySelector('#gps').textContent==='off');
  await page.evaluate(()=>window.show('a'));
  await page.locator('summary').click();
  assert.deepEqual(await page.evaluate(()=>window.exportsSeen),[]);
  await button('Save GPX').click();
  assert.deepEqual(await page.evaluate(()=>window.exportsSeen),['1,41.0123,28.9780']);
  await button('Erase track').click();
  await page.evaluate(()=>window.show('b'));
  await page.waitForFunction(()=>!!document.querySelector('details:not([open])'));
  await gps.click();
  await start();
  await button(/Stop walk/).click();
  assert.equal(await gps.textContent(),'on');
  await page.evaluate(()=>window.show('c',true,false,true));
  await button(/Measure UI FPS/).waitFor();
  await start();
  await page.evaluate(()=>window.show('c',true,true,true));
  await page.waitForFunction(()=>document.querySelector('#gps').textContent==='off');
  await page.evaluate(()=>window.show('d'));
  await page.locator('summary').click();
  await button('Start GPS recording').waitFor();
  assert.equal(await button('Save GPX').count(),0);
  assert.deepEqual(errors,[]);
});

for(const name of ['chromium','webkit'])test(name+' · recording permission, fresh fixes, export cancellation, retry and erasure', async t=>{
  const browser=await engines[name].launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:outputFiles[0].text});
  await page.evaluate(()=>{
    Date.now=()=>window.clock??10000;
    window.Capacitor.Plugins.JourneyMovie.shareWalk=({rows})=>new Promise((resolve,reject)=>{
      window.exportsSeen.push(rows);
      window.finish=state=>state==='fail'?reject(new Error('File unavailable')):resolve({completed:false});
    });
  });
  const toggle=page.locator('summary');
  const button=name=>page.getByRole('button',{name,exact:true});
  const begin=async()=>{
    if(!await button('Start GPS recording').isVisible())await toggle.click();
    await button('Start GPS recording').click();
  };
  const stop=async()=>{
    await page.locator('.jt-live').click();
    if(!await button('Save GPX').isVisible())await toggle.click();
  };
  await begin();
  await button('Stop walk recording · 1 point').waitFor();
  await page.evaluate(()=>window.show('a',true,true));
  await page.getByRole('alert').filter({hasText:'Recording stopped'}).waitFor();
  assert.equal(await page.locator('#gps').textContent(),'off');
  // A good point from before the failure remains exportable.
  await toggle.click();await button('Save GPX').waitFor();
  await button('Erase track').click();
  await page.evaluate(()=>{window.accuracy=95;window.show('a');});
  await begin();
  await page.getByRole('status').filter({hasText:'accurate position'}).waitFor();
  await button('Stop walk recording · 0 points').waitFor();
  await page.evaluate(()=>{window.accuracy=15;window.show('a');});
  await button('Stop walk recording · 1 point').waitFor();
  await page.evaluate(()=>{window.clock=11000;window.latitude=41.0126456;window.fixTime=11000;window.show('a');});
  await page.evaluate(()=>{window.clock=18000;window.show('a');});
  await page.evaluate(()=>{window.clock=24000;window.latitude=41.0129456;window.fixTime=24000;window.show('a');});
  await button('Stop walk recording · 2 points').waitFor();
  await stop();
  const before=await button('Save GPX').boundingBox();
  await button('Save GPX').evaluate(el=>{el.click();el.click();});
  assert.equal(await button('Preparing…').isDisabled(),true);
  assert.deepEqual(await button('Preparing…').boundingBox(),before);
  const expected='1,41.0123,28.9780\n0,41.0129,28.9780';
  assert.deepEqual(await page.evaluate(()=>window.exportsSeen),[expected]);
  await page.evaluate(()=>window.show('a',false));
  await toggle.waitFor({state:'detached'});
  await page.evaluate(()=>{window.finish('fail');window.show('a');});
  await page.getByRole('alert').filter({hasText:'GPX'}).waitFor();
  await button('Save GPX').click();
  await page.evaluate(()=>window.finish('cancel'));
  await button('Save GPX').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.exportsSeen),[expected,expected]);
  assert.equal(await page.getByRole('alert').count(),0);
  await button('Save GPX').click();
  await button('Erase track').click();
  await begin();
  await button('Stop walk recording · 1 point').waitFor();
  await stop();
  await page.evaluate(()=>window.finish('fail'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.getByRole('alert').count(),0);
  await button('Save GPX').click();
  assert.equal(await page.evaluate(()=>window.exportsSeen.at(-1)),'1,41.0129,28.9780');
  await page.evaluate(()=>window.finish('cancel'));
  assert.deepEqual(errors,[]);
});

for(const name of ['chromium','webkit'])test(name+' · browser GPX fallback keeps the same file for retry and releases failed download URLs',async t=>{
  const browser=await engines[name].launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({content:outputFiles[0].text});
  await page.evaluate(()=>{
    window.Capacitor.Plugins.JourneyMovie={};
    window.files=[];
    window.action='NotAllowedError';
    Object.defineProperty(navigator,'canShare',{value:()=>window.action!=='download'});
    Object.defineProperty(navigator,'share',{value:async ({files:[file]})=>{
      window.files.push({type:file.type,name:file.name,xml:await file.text()});
      if(window.action!=='ok')throw new DOMException('Mock sharing failure',window.action);
    }});
  });
  const summary=page.locator('summary');
  const button=name=>page.getByRole('button',{name,exact:true});
  await summary.click();await button('Start GPS recording').click();
  await button('Stop walk recording · 1 point').click();
  await summary.click();
  await button('Save GPX').click();await page.getByRole('alert').waitFor();
  const file=await page.evaluate(()=>window.files[0]);
  assert.equal(file.type,'application/gpx+xml');
  assert.equal(file.name,'walk.gpx');
  assert.match(file.xml,/<trkpt lat="41\.0123" lon="28\.9780"\/>/);
  assert.doesNotMatch(file.xml,/41\.0123456|<time>|owner|10000/);
  for(const [i,action] of ['AbortError','ok'].entries()){
    await page.evaluate(value=>{window.action=value;},action);
    await button('Save GPX').click();
    await page.waitForFunction(count=>window.files.length===count,i+2);
    await button('Save GPX').waitFor();
    assert.equal(await page.getByRole('alert').count(),0);
    assert.deepEqual(await page.evaluate(()=>window.files.at(-1)),file);
  }
  await page.evaluate(()=>{
    window.action='download';
    const schedule=window.setTimeout.bind(window);
    window.setTimeout=(callback,ms,...args)=>schedule(callback,ms===30000?0:ms,...args);
    URL.createObjectURL=()=> 'blob:fixture';
    URL.revokeObjectURL=url=>{window.revoked=url;};
    HTMLAnchorElement.prototype.click=()=>{throw new Error('Mock download unavailable');};
  });
  await button('Save GPX').click();
  await page.getByRole('alert').waitFor();
  await page.waitForFunction(()=>window.revoked==='blob:fixture');
  assert.equal(await button('Save GPX').isEnabled(),true);
  assert.deepEqual(errors,[]);
});
