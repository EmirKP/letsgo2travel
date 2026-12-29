// No real account, network calls, permissions or device route data.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {basename, resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import postcss from 'postcss';
import {mobileTextScaling} from '../../scripts/mobile-text-scaling.mjs';

const playwright=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin='https://guide.invalid';
const {outputFiles}=await build({
  bundle:true,write:false,outdir:'.',jsx:'automatic',minify:true,
  loader:{'.woff2':'dataurl','.webp':'file','.jpg':'file','.svg':'file','.png':'file','.mp4':'empty','.avif':'file'},
  define:{'process.env.NODE_ENV':'"production"','__L2T_CONFIG__':JSON.stringify({apiBaseUrl:origin})},
  plugins:[{name:'mobile-css',setup(builder){
    builder.onLoad({filter:/\.css$/},async({path})=>{
      const {css}=await postcss([mobileTextScaling()]).process(readFileSync(path,'utf8'),{from:path});
      return {contents:css,loader:'css',resolveDir:resolve(path,'..')};
    });
  }}],
  stdin:{loader:'tsx',resolveDir:resolve('mobile'),contents:`
    import {createRoot} from 'react-dom/client';
    import {useState} from 'react';
    import {I18nProvider} from './src/lib/i18n';
    import './src/index.css';
    import './src/App.css';
    import './src/fonts.css';
    import './src/editorial.css';
    import './src/merged-functional.css';
    import './src/unified.css';
    import './src/journey.css';
    import './src/reference-theme.css';
    import './src/shared-shell.css';
    import './src/dark-theme.css';
    import './src/text-size.css';
    import './src/interaction-motion.css';
    import {GuideMenu} from './src/components/GuideMenu';
    import {GuidedRouteExampleLesson} from './src/components/GuidedRouteExampleLesson';
    function Fixture(){
      const [mode,set]=useState('menu');
      if(mode==='menu')return <GuideMenu open onChoose={()=>set('practice')} onClose={()=>set('exit')}/>;
      if(mode==='practice')return <GuidedRouteExampleLesson open onPlanOwn={()=>set('own')} onOpenSaved={()=>set('saved')} onClose={()=>set('menu')}/>;
      return <div id="result">{mode}</div>;
    }
    createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);
  `},
});
const assets=new Map(outputFiles.map(file=>['/'+basename(file.path),file]));
const labels={tr:'Rotayı başlat',ro:'Pornește pe traseu',sq:'Nis rrugën',en:'Start route'};
for(const engine of ['chromium','webkit'])test('Local practice route · '+engine,async t=>{
  const browser=await playwright[engine].launch();
  t.after(()=>browser.close());
  for (const [index,locale] of Object.keys(labels).entries()) await t.test(locale,async ()=>{
    const reduced=index%2===1;
    const theme=index<2?'dark':'light';
    const page=await browser.newPage({locale,viewport:reduced?{width:320,height:620}:{width:390,height:844},colorScheme:theme,
      reducedMotion:reduced?'reduce':'no-preference', serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin){
        if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>'});
        const file=assets.get(url.pathname);
        if(file)return route.fulfill({body:Buffer.from(file.contents),contentType:url.pathname.endsWith('.svg')?'image/svg+xml':'image/webp'});
      }
      errors.push(url.pathname);return route.abort();
    });
    await page.goto(origin);
    await page.evaluate(({locale,theme,reduced})=>{
      document.documentElement.dataset.theme=theme;
      document.documentElement.dataset.textSize=reduced?'large':'normal';
      localStorage.setItem('l2t-language-v1',locale);
      localStorage.setItem('test-draft','unchanged');
    },{locale,theme,reduced});
    await page.addStyleTag({content:outputFiles.find(file=>file.path.endsWith('.css')).text});
    await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text});
    const run=page.locator('[aria-labelledby="guide-route-title"]');
    const storage=()=>page.evaluate(()=>JSON.stringify(localStorage));
    const before=await storage();
    await run.click();
    const next=page.locator('.practice-primary');
    const stage=async n=>{
      const box=page.locator('.route-practice[data-stage="'+n+'"]');
      await box.waitFor();
      assert.equal(await box.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      if(process.env.GUIDE_IMAGES && locale==='tr' && engine==='webkit'){
        await page.waitForTimeout(900);
        await page.screenshot({path:resolve(process.env.GUIDE_IMAGES,'step-'+n+'.png')});
      }
    };
    await stage(0);
    const cover=page.locator('.practice-cover img');
    const firstPhoto=await cover.getAttribute('src');
    await page.locator('.practice-options button').last().click();
    await cover.evaluate(image=>image.decode());
    assert.notEqual(await cover.getAttribute('src'),firstPhoto);
    assert.ok(await cover.evaluate(image=>image.naturalWidth>0));
    await next.press('Enter'); await stage(1);
    assert.equal(await next.innerText(),labels[locale]);
    assert.equal(await page.locator('.practice-stops li').first().innerText().then(s=>s.includes('Pantheon')),true);
    const animation=await page.locator('.practice-route').evaluate(el=>getComputedStyle(el).animationName);
    assert.equal(animation,reduced?'none':'practice-draw');
    await page.locator('.practice-days button').first().click();
    await next.press('Enter'); await stage(2);
    await page.locator('.practice-back').click();
    await stage(1);
    await page.locator('.practice-days button').last().click();
    await next.press('Enter'); await stage(2);
    await next.press('Enter'); await stage(3);
    assert.match(await page.locator('.practice-stops [aria-current]').innerText(),/Piazza Navona/);
    assert.equal(await storage(),before);
    await page.keyboard.press('Escape');
    const opt=page.locator('.local-step-counts input');
    await page.locator('.local-step-counts summary').click();
    assert.equal(await opt.isChecked(),false);
    await opt.check();
    await run.click(); await next.press('Enter');
    await page.keyboard.press('Escape');
    await page.locator('.local-step-counts summary').click();
    assert.equal(await page.locator('.local-step-counts li').count(),2);
    await opt.uncheck();
    assert.equal(await storage(),before);
    await run.click();
    await next.press('Enter');await next.press('Enter');await next.press('Enter');
    await page.locator('.practice-link').click();
    await page.locator('.guide-example').waitFor();
    assert.equal(await storage(),before);
    await page.locator('.guide-example-own').click();
    assert.equal(await page.locator('#result').innerText(),'own');
    assert.equal(await storage(),before);
    assert.deepEqual(errors,[]);
    await page.close();
  });
});
