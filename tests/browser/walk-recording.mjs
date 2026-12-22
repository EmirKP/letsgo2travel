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
          failed={failed} accuracy={15} testing={testing}
          location={enabled?{latitude:41.0123456,longitude:28.978035}:undefined}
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
    await button(/Stop walk recording.*1 points/).waitFor();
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
