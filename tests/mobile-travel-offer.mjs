import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// The same catalogue and button handlers run here as on-device. Simulate
// connectivity and the browser hand-off without ever contacting a partner.
function device({ denied = false, open = async () => true, settings } = {}) {
  const saved = new Map(), attempts = [], navigator = { onLine: true };
  const localStorage = {
    getItem(key) { if (denied) throw Error('Storage blocked'); return saved.get(key) ?? null; },
    setItem(key, value) { if (denied) throw Error('Storage blocked'); saved.set(key, value); },
  };
  const window = new EventTarget(), document = new EventTarget();
  class HTMLElement {}
  class HTMLButtonElement extends HTMLElement {}
  function load(path, imports = {}) {
    const exports = {};
    const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 }
    });
    vm.runInNewContext('(function(exports, require){' + outputText + '\n})',
      { URL, window, document, Event, navigator, localStorage, HTMLElement, HTMLButtonElement, ...(settings && { __L2T_CONFIG__: { travelOffers: settings } }) },
      { filename: path })(exports, key => {
      assert.ok(Object.hasOwn(imports, key), 'Unexpected dependency ' + key);
      return imports[key];
    });
    return exports;
  }
  const offers = load('lib/travelOffers.ts');
  function mount(placement, locale) {
    let i = 0, slots = [], tree, dispose;
    const jsx = (type, props) => typeof type === 'function' ? type(props) : { type, props };
    const { TravelOfferCard } = load('mobile/src/components/TravelOfferCard.tsx', {
      '../../../lib/travelOffers': offers,
      '../lib/native': { openExternal(url) { attempts.push(url); return open(); } },
      './Icon': { Icon: 'Icon' }, './TravelToolArtwork': { TravelToolArtwork: 'Art' },
      './travel-offer-card.css': {}, 'react/jsx-runtime': { jsx, jsxs: jsx },
      react: {
        useId: () => 'notice',
        useSyncExternalStore(subscribe, read) {
          dispose ??= subscribe(render);
          return read();
        },
        useState(initial) {
          const key = i++;
          if (!(key in slots)) slots[key] = typeof initial === 'function' ? initial() : initial;
          return [slots[key], value => { slots[key] = value; render(); }];
        },
        useRef(value) { return slots[i++] ??= { current: value }; },
      },
    });
    function render() {
      i = 0;
      tree = TravelOfferCard({ placement, locale });
      if (!navigator.onLine) slots = [];
    }
    function find(name, node = tree) {
      if (!node?.props) return;
      if (node.props.className === name) return node.props;
      for (const child of [node.props.children].flat()) {
        if (!child?.props) continue;
        const found = find(name, child);
        if (found) return found;
      }
    }
    render();
    return { visible: () => Boolean(tree), find, dispose: () => dispose() };
  }
  return { mount, attempts, saved, offers, window, document, HTMLElement, HTMLButtonElement, online(value) {
    navigator.onLine = value;
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  } };
}

for (const locale of ['tr', 'en', 'sq', 'ro']) {
  test(locale + ' · local disclosure and explicit external action on each placement', () => {
    const d = device();
    for (const placement of ['mobile-home', 'mobile-city']) {
      const count = d.attempts.length;
      const view = d.mount(placement, locale);
      const offer = d.offers.getTravelOffer(placement, locale);
      assert.ok(view.visible());
      const info = view.find('travel-offer-info');
      assert.equal(info['aria-controls'], view.find('travel-offer-note').id);
      assert.equal(info.children[0].props.children, offer.label);
      assert.equal(view.find('travel-offer-note').hidden, true);
      info.onClick();
      assert.equal(view.find('travel-offer-note').hidden, false);
      assert.equal(view.find('travel-offer-note').children, offer.disclosure);
      assert.equal(view.find('travel-offer-close')['aria-label'], offer.closeLabel);
      assert.equal(d.attempts.length, count);
      assert.equal(d.saved.size, 0);
      const action = view.find('travel-offer-action');
      action.onClick(); action.onClick();
      assert.equal(d.attempts.length, count + 1);
      assert.equal(d.attempts.at(-1), placement === 'mobile-home' ? 'https://www.airalo.com/' : 'https://www.getyourguide.com/');
      assert.equal(view.find('travel-offer-action').disabled, true);
      view.dispose();
    }
  });
}

test('Build settings show a commission notice for approved affiliate links and suppress invalid offers', () => {
  const href = 'https://www.airalo.com/?ref=travel';
  const d = device({ settings: { airaloAffiliateUrl: href, getYourGuideAffiliateUrl: 'https://invalid.example/' } });
  const view = d.mount('mobile-home', 'tr');
  assert.equal(d.mount('mobile-city', 'tr').visible(), false);
  view.find('travel-offer-info').onClick();
  assert.match(view.find('travel-offer-note').children, /komisyon/);
  assert.deepEqual(d.attempts, []);
  view.find('travel-offer-action').onClick();
  assert.deepEqual(d.attempts, [href]);
});

test('Dismissal is local to the placement, survives reopening and tolerates unavailable storage', () => {
  for (const denied of [true, false]) {
    const d = device({ denied });
    const view = d.mount('mobile-city', 'tr');
    view.find('travel-offer-close').onClick();
    assert.equal(view.visible(), false);
    view.dispose();
    assert.equal(d.mount('mobile-city', 'ro').visible(), false, 'A route change must not undo dismissal even when storage is blocked');
    if (denied) {
      assert.equal(d.saved.size, 0);
      assert.equal(device({denied}).mount('mobile-city', 'ro').visible(), true, 'A new document has no persisted record');
    }
    assert.equal(d.mount('mobile-home', 'tr').visible(), true);
    assert.deepEqual(d.attempts, []);
  }
});

test('The dismissing page and its peers use the current preference after a visibility change', () => {
  const d = device();
  const a = d.mount('mobile-home', 'tr'), b = d.mount('mobile-home', 'en');
  a.find('travel-offer-close').onClick();
  assert.equal(a.visible(), false);
  assert.equal(b.visible(), false);
  d.saved.clear();
  d.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(a.visible(), true);
  assert.equal(b.visible(), true);
  a.dispose(); b.dispose();
  assert.deepEqual(d.attempts, []);
});

test('Dismissing in a second window and returning from suspension refreshes only this placement', () => {
  const d = device();
  const city = d.mount('mobile-city', 'ro');
  const home = d.mount('mobile-home', 'ro');
  d.offers.hideOffer('mobile-city');
  d.window.dispatchEvent(new Event('storage'));
  assert.equal(city.visible(), false);
  assert.equal(home.visible(), true);
  d.saved.clear();
  d.window.dispatchEvent(new Event('pageshow'));
  assert.equal(city.visible(), true);
  city.dispose();
  home.dispose();
  assert.deepEqual(d.attempts, []);
});

test('Keyboard dismissal moves to the credits or the preceding local control without jumping the page', () => {
  for (const credits of [true,false]) {
    const d = device();
    const view = d.mount('mobile-city', 'tr');
    const focus = [];
    const card = {
      nextElementSibling: credits ? { querySelector: () => ({ focus: options => focus.push(['credits', options.preventScroll]) }) } : null,
      previousElementSibling: { querySelectorAll: () => [{ focus: options => focus.push(['back',options.preventScroll]) }] },
    };
    view.find('travel-offer-close').onClick({ detail: 0, currentTarget: { closest: () => card } });
    assert.deepEqual(focus, [[credits ? 'credits' : 'back', true]]);
    assert.equal(view.visible(), false);
    assert.deepEqual(d.attempts, []);
    view.dispose();
  }
});

test('Native removal moves keyboard focus once and reconnect keeps the credits above fixed controls', () => {
  const d = device(), view = d.mount('mobile-city', 'tr');
  const ref = view.find('travel-offer').ref;
  let top = 410, moves = 0;
  d.window.requestAnimationFrame = callback => callback();
  d.document.querySelector = selector => ({getBoundingClientRect: () => selector === '.bottom-nav' ? {top:490} : {bottom:76}});
  const credits = Object.assign(new d.HTMLElement(), {
    isConnected:true, matches:name=>name==='summary',
    focus(){ d.document.activeElement=this; },
    getBoundingClientRect:()=>({top,bottom:top+44}),
    scrollIntoView(options){ assert.equal(options.behavior,'instant'); moves++; },
  });
  const button = Object.assign(new d.HTMLButtonElement(), {
    matches: selector => selector === ':focus-visible', closest: () => card,
  });
  const card = {
    offsetHeight:214, contains:el=>el===button,
    nextElementSibling:{querySelector:()=>credits,contains:el=>el===credits},
  };
  const remove = ref(card);
  d.document.activeElement = button;
  remove();
  assert.equal(d.document.activeElement, credits);
  assert.equal(moves,0);
  top=624;
  const again=ref(card);
  assert.equal(moves,1);
  again();
  top=1600;
  ref(card)();
  assert.equal(moves,1,'Do not move the page when the user has scrolled away');
  const elsewhere = new d.HTMLElement();
  elsewhere.matches=()=>false;
  d.document.activeElement=elsewhere;
  ref(card)();
  assert.equal(d.document.activeElement,elsewhere);
  assert.deepEqual(d.attempts,[]);
  view.dispose();
});

test('Offline placements collapse without external navigation and return when connected', () => {
  const d = device();
  const view = d.mount('mobile-city', 'ro');
  const staleClick = view.find('travel-offer-action').onClick;
  d.online(false);
  assert.equal(view.visible(), false);
  staleClick();
  assert.deepEqual(d.attempts, []);
  d.online(true);
  assert.ok(view.visible());
  assert.equal(d.saved.size, 0);
});

test('Failed hand-off stays on the current screen and needs an explicit retry', async () => {
  let attempts = 0;
  const d = device({ open: async () => ++attempts > 1 });
  const view = d.mount('mobile-home', 'tr');
  view.find('travel-offer-action').onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.find('travel-offer-action').disabled, false);
  assert.equal(attempts, 1);
  assert.equal(view.find('travel-offer')['children'].at(-1).props.role, 'alert');
  view.find('travel-offer-action').onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 2);
  assert.equal(view.find('travel-offer')['children'].at(-1), false);
});
