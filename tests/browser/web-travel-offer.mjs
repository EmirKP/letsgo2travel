// Run from the root with PLAYWRIGHT_MODULE if Playwright is installed externally.
// Real contextual offer, preference storage and React lifecycle. No partner is contacted.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const { chromium, webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'https://guide.invalid/';
const bundle = await build({
  write: false, bundle: true, outdir: '.', jsx: 'automatic', loader: { '.css': 'local-css' },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'local-settings', setup(builder) {
    builder.onResolve({ filter: /^(next\/image|@\/lib\/affiliate)$/ }, ({path}) => ({namespace: 'fixture', path}));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
      contents: 'export const siteSettings={}; export default ()=>null;',
    }));
  }}],
  stdin: { loader: 'tsx', resolveDir: resolve('.'), contents: `
    import {createRoot} from 'react-dom/client';
    import {flushSync} from 'react-dom';
    import TravelOffer from './app/components/TravelOffer';
    const root=createRoot(document.querySelector('main'));
    window.show=placement=>flushSync(()=>root.render(<>
      <button id="other">Önceki alan</button>
      {placement && <TravelOffer placement={placement} returnFocusId="guide"/>}
      <a id="guide" href="#tips">Rehber</a>
    </>));
    window.show("web-home");
  ` },
});
const script = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
const applied = page => page.evaluate(() => document.activeElement.id);
const ad = page => page.locator('aside[aria-label^="Reklam · "]');
const close = page => ad(page).getByRole('button', {name:'Reklamı 7 gün gizle'}).press('Enter');
const settle = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));

for (const engine of [chromium, webkit]) test(engine.name() + ' · contextual web offers', async suite => {
  const browser = await engine.launch();
  suite.after(() => browser.close());
  async function scenario(name, run) {
    await suite.test(name, async t => {
      const context = await browser.newContext({ serviceWorkers:'block', viewport:{ width:320, height:720 }, reducedMotion:'reduce' });
      t.after(() => context.close());
      const issues = [];
      await context.route('**/*', route => {
        if (route.request().url() === origin && route.request().resourceType() === 'document') {
          return route.fulfill({contentType:'text/html', body:'<!doctype html><meta charset="utf-8"><main></main>'});
        }
        issues.push('Unexpected request: ' + route.request().resourceType());
        return route.abort();
      });
      const open = async init => {
        const page = await context.newPage();
        page.setDefaultTimeout(3000);
        page.on('pageerror', error => issues.push(error.message));
        await page.goto(origin);
        if (init) await page.evaluate(init);
        await page.addScriptTag({content:script});
        await page.locator('#guide').waitFor();
        return page;
      };
      await run(open, context);
      assert.deepEqual(issues, []);
    });
  }

  await scenario('dismiss in another tab returns keyboard focus only when the removed card owned it', async open => {
    const source = await open(), other = await open(), reading = await open();
    await reading.locator('#other').focus();
    await other.locator('summary').press('Enter');
    await other.locator('details[open]').waitFor();
    await close(source);
    await ad(other).waitFor({state:'detached'});
    await ad(reading).waitFor({state:'detached'});
    assert.equal(await applied(source), 'guide');
    assert.equal(await applied(reading), 'other');
    assert.equal(await applied(other), 'guide');
    assert.equal(await ad(await open()).count(), 0);
  });

  await scenario('offline hides the contextual card, preserves guide navigation and restores it without stealing focus', async (open, context) => {
    const page = await open();
    // A real guide may have a fixed storage warning and a tall photo above its link.
    await page.addStyleTag({content:`
      main { padding:520px 0 1200px; }
      #other { position:fixed; inset:60px 0 auto; width:100%; height:145px; }
      aside { height:660px; }
      #guide { display:block; height:44px; }
    `});
    const exposed = () => page.locator('#guide').evaluate(el => {
      const {left, right, top, bottom} = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint((left + right)/2, (top + bottom)/2));
    });
    await ad(page).locator('summary').focus();
    await page.evaluate(() => window.scrollTo(0, 420));
    await context.setOffline(true);
    await page.waitForFunction(() => navigator.onLine === false);
    await settle(page);
    assert.equal(await ad(page).count(), 0);
    assert.equal(await applied(page), 'guide');
    assert.equal(await exposed(), true, 'focus is visible below the fixed warning');
    await context.setOffline(false);
    await ad(page).waitFor();
    assert.equal(await applied(page), 'guide');
    assert.equal(await exposed(), true, 'the restored card keeps focus on screen');
    assert.equal(await page.evaluate(() => localStorage.length), 0);
  });

  await scenario('a previously dismissed card expires on page restore including the tab which closed it', async open => {
    const page = await open();
    await close(page);
    await ad(page).waitFor({state:'detached'});
    await page.evaluate(() => {
      const now = Date.now();
      Date.now = () => now + 7 * 86400000;
      window.dispatchEvent(new Event('pageshow'));
    });
    await settle(page);
    assert.equal(await ad(page).count(), 1);
    assert.equal(await applied(page), 'guide');
  });

  await scenario('visibility alone rechecks preferences after a missed storage event', async open => {
    const page = await open();
    await page.locator('#other').focus();
    await page.evaluate(() => {
      localStorage.setItem('l2t.offer.hidden.v1:web-home', String(Date.now() + 86400000));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle(page);
    assert.equal(await ad(page).count(), 0);
    assert.equal(await applied(page), 'other');
  });

  await scenario('offline initial render and offline return respect a new preference in another tab', async (open, context) => {
    const other = await open();
    const page = await open(() => { Object.defineProperty(navigator, 'onLine', {value:false, configurable:true}); });
    assert.equal(await ad(page).count(), 0);
    await close(other);
    await ad(other).waitFor({state:'detached'});
    await page.evaluate(() => {
      delete navigator.onLine;
      window.dispatchEvent(new Event('online'));
    });
    await settle(page);
    assert.equal(await ad(page).count(), 0);
    await context.setOffline(true);
    await other.evaluate(() => localStorage.clear());
    await settle(page);
    assert.equal(await ad(page).count(), 0);
    await context.setOffline(false);
    await ad(page).waitFor();
  });

  const unavailable = {
    blocked: () => { Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('', 'SecurityError'); }}); },
    quota: () => { Storage.prototype.setItem = () => { throw new DOMException('', 'QuotaExceededError'); }; },
    silent: () => { Storage.prototype.setItem = () => {}; },
  };
  for (const [mode, init] of Object.entries(unavailable)) await scenario(mode + ' storage preserves the choice through same-document route changes', async open => {
    const page = await open(init);
    await close(page);
    await ad(page).waitFor({state:'detached'});
    await page.evaluate(() => window.show('web-country'));
    assert.equal(await ad(page).count(), 1);
    await page.evaluate(() => window.show('web-home'));
    assert.equal(await ad(page).count(), 0);
    await page.evaluate(() => {
      const now = Date.now();
      Date.now = () => now + 7 * 86400000;
      window.dispatchEvent(new Event('pageshow'));
    });
    await ad(page).waitFor();
  });
});
