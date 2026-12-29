import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { outputFiles } = await build({
  bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"', __L2T_CONFIG__: JSON.stringify({ apiBaseUrl: 'https://fixture.invalid' }) },
  stdin: { loader: 'tsx', resolveDir: resolve('mobile'), contents: `
    import { createRoot } from 'react-dom/client';
    import { I18nProvider } from './src/lib/i18n';
    import { NativeJourneyMap } from './src/components/NativeJourneyMap';
    import { useTourPlayback, useTourLocation } from './src/lib/journeyTour';
    localStorage.setItem('l2t-language-v1','tr');
    const listeners = new Set(), watches = new Set();
    const stats = window.stats = { shows: 0, hides: 0, samples: 0, labels: 0, updates: 0 };
    const addListener = async (event, callback) => {
      const item = { event, callback };
      listeners.add(item);
      return { remove: async () => listeners.delete(item) };
    };
    window.counts = () => ({
      app: [...listeners].filter(entry => entry.event === 'appStateChange').length,
      total: listeners.size, watches: watches.size,
    });
    window.active = isActive => {
      for (const entry of listeners) if (entry.event === 'appStateChange') entry.callback({ isActive });
    };
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      watchPosition(callback) { watches.add(callback); return 1; },
      clearWatch() { watches.clear(); },
    }});
    window.Capacitor = { getPlatform: () => 'ios', isNativePlatform: () => true, Plugins: {
      App: { addListener }, AppleJourneyMap: {
        addListener, show: async () => { stats.shows++; return { applied: true, walkers: true }; },
        hide: async () => { stats.hides++; return { applied: true }; },
        preview: async () => { stats.samples++; return { applied: true }; },
        update: async () => { stats.updates++; return { applied: true }; },
        updateWalkers: async () => { stats.updates++; return { applied: true }; },
      },
    }};
    const center = { latitude: 41, longitude: 29 };
    const stops = Array.from({length:20}, (_,i) => ({ ...center, day:1, id:'item-'+i, name:'Stop '+i, order:i+1 }));
    const labels = { map:'Map', cluster:n=>String(n), place:n=>n, stop:(_order,_day,name)=>{stats.labels++;return name;} };
    function Guide({walk}) {
      const play = useTourPlayback(!walk, true, false, walk);
      const gps = useTourLocation(walk, play.visible, 'day-1', 'run');
      const tour = { mode:walk?'active':'preview', location:gps.location, progress:play.progress,
        clock:play.clock, focusKey:0, tilt:false, completedIds:[] };
      return <>
        <button onClick={gps.toggle} data-visible={String(play.visible)}>GPS</button>
        <NativeJourneyMap center={center} activeDay={1} stops={stops} labels={labels} tour={tour}
          onMapReady={play.setMapReady} onMapLoading={()=>play.setMapReady(undefined)} />
      </>;
    }
    const root = createRoot(document.querySelector('#root'));
    window.mount = key => root.render(<I18nProvider><Guide key={key} walk={key !== 0}/></I18nProvider>);
    window.closeGuide = () => root.unmount();
    window.mount(0);
  ` },
});

for (const name of ['chromium', 'webkit']) test(name + ' · one map listener across app pause, page restoration, GPS and remounts', async t => {
  const browser = await engines[name].launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 393, height: 852 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.request().url() === 'https://fixture.invalid/'
    ? route.fulfill({ contentType: 'text/html', body: '<style>.journey-map-canvas{height:640px}</style><div id="root"></div>' })
    : route.abort());
  await page.goto('https://fixture.invalid/');
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.waitForFunction(() => stats.samples >= 2);
  const counts = () => page.evaluate(() => window.counts());
  assert.equal((await counts()).app, 1);
  await page.evaluate(() => window.active(false));
  await page.waitForFunction(() => stats.hides === 1);
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  assert.equal(await page.getByRole('button').getAttribute('data-visible'), 'false');
  assert.equal(await page.evaluate(() => stats.shows), 1);
  await page.evaluate(() => window.active(true));
  await page.waitForFunction(() => stats.shows === 2);
  for (let i = 1; i <= 10; i++) {
    await page.evaluate(key => window.mount(key), i);
    await page.waitForFunction(expected => stats.shows === expected, i * 2 + 1);
    assert.equal((await counts()).app, 1);
    await page.getByRole('button').click();
    await page.waitForFunction(() => window.counts().watches === 1);
    await page.evaluate(() => window.active(false));
    await page.waitForFunction(() => window.counts().watches === 0);
    assert.deepEqual(await counts(), { app:1, total:1, watches:0 });
    await page.evaluate(() => window.active(true));
    await page.waitForFunction(expected => stats.shows === expected, i * 2 + 2);
    assert.equal((await counts()).watches, 0);
  }
  await page.evaluate(() => window.closeGuide());
  await page.waitForFunction(() => stats.hides === stats.shows);
  assert.deepEqual(await counts(), { app:0, total:0, watches:0 });
  assert.deepEqual(errors, []);
  t.diagnostic(JSON.stringify(await page.evaluate(() => ({ ...stats, ...window.counts() }))));
});
