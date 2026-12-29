import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const cardLocales = realLocaleModule('../lib/locale');
const reservation = {};
vm.runInNewContext(ts.transpileModule(readFileSync('mobile/src/lib/reservationEmail.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, {exports:reservation,TextDecoder,atob});
await Promise.all(['sq','ro'].map(locale => cardLocales.loadLocaleMessages(locale)));

function setup() {
  const data = new Map(); let blocked = false, sequence = 0;
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key,value) => { if(blocked) throw Error('quota'); data.set(key,value); }, removeItem:key=>{if(blocked)throw Error('storage');data.delete(key);} };
  const output = { exports: {} };
  const code = ts.transpileModule(readFileSync('mobile/src/lib/personalTravelCards.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const window = new EventTarget();
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, {localStorage:storage,window,Event,Date,Set})(name => name === './id' ? { createId:()=>`card-${++sequence}` } : {},output,output.exports);
  return { api:output.exports, data, window, block:()=>{blocked=true;} };
}
const draft = {title:'Rome weekend',hotelName:'My hotel',address:'Via Roma 10',reservationNote:'Check-in after 15:00',tripId:'trip-1'};

test('Personal cards survive an offline reload and stay isolated between accounts and guests',()=>{
  const {api}=setup();
  assert.equal(api.savePersonalTravelCard('owner-a',draft).error,null);
  const persisted=api.readPersonalTravelCards('owner-a').items[0];
  assert.equal(persisted.address,draft.address);assert.equal(persisted.tripId,'trip-1');
  assert.equal(api.readPersonalTravelCards('owner-b').items.length,0);
  assert.equal(api.readPersonalTravelCards().items.length,0);
  api.savePersonalTravelCard(null,{...draft,title:'Guest'});
  assert.equal(api.readPersonalTravelCards('owner-a').items[0].title,draft.title);
});
test('Only explicit user card fields are stored; provider and flight data never hitchhike',()=>{
  const {api,data}=setup();
  api.savePersonalTravelCard('owner-a',{...draft,providerFlight:{airline:'SECRET_PROVIDER_COPY'},flightNumber:'SECRET_FLIGHT',departureAt:'SECRET_TIME',source:'SECRET_SOURCE'});
  const raw=[...data.values()].join('');
  assert.doesNotMatch(raw,/SECRET_|providerFlight|departureAt|flightNumber/);
  assert.deepEqual(Object.keys(api.readPersonalTravelCards('owner-a').items[0]).sort(),['address','createdAt','hotelName','id','reservationNote','title','tripId','updatedAt'].sort());
});
test('Editing preserves identity and creation date, and refuses a missing edit target',()=>{
  const {api}=setup();const first=api.savePersonalTravelCard('owner-a',draft).items[0];
  const edited=api.savePersonalTravelCard('owner-a',{...draft,address:'New address'},first.id);
  assert.equal(edited.error,null);assert.equal(edited.items.length,1);assert.equal(edited.items[0].id,first.id);assert.equal(edited.items[0].createdAt,first.createdAt);
  assert.equal(api.savePersonalTravelCard('owner-a',draft,'missing').error,'invalid');assert.equal(api.readPersonalTravelCards('owner-a').items[0].address,'New address');
});
test('Invalid and oversized input cannot destroy an existing card',()=>{
  const {api}=setup();api.savePersonalTravelCard('a',draft);
  for(const value of [{...draft,title:''},{...draft,address:'a'.repeat(401)},{...draft,hotelName:'',address:'',reservationNote:''},{...draft,tripId:'../owner-b'}]) assert.equal(api.savePersonalTravelCard('a',value).error,'invalid');
  assert.equal(api.readPersonalTravelCards('a').items.length,1);
});
test('Corrupt or future-version storage is preserved and rejects saves and deletions',()=>{
  const {api,data}=setup();const key=api.PERSONAL_TRAVEL_CARDS_PREFIX+'user-a';
  for(const raw of ['{bad',JSON.stringify({version:2,items:[]}),JSON.stringify({version:1,items:[{id:'broken'}]})]){
    data.set(key,raw);assert.equal(api.readPersonalTravelCards('a').error,'unreadable');
    assert.equal(api.savePersonalTravelCard('a',draft).error,'unreadable');assert.equal(api.removePersonalTravelCard('a','broken').error,'unreadable');assert.equal(data.get(key),raw);
  }
});
test('Quota failure does not report success or replace the existing card',()=>{
  const {api,block}=setup();const first=api.savePersonalTravelCard('a',draft).items[0];block();
  assert.equal(api.savePersonalTravelCard('a',{...draft,title:'Edited'},first.id).error,'storage');
  assert.equal(api.removePersonalTravelCard('a',first.id).error,'storage');
  assert.equal(api.readPersonalTravelCards('a').items[0].title,draft.title);
});
test('Remove and undo restore the exact card without overwriting later edits',()=>{
  const {api}=setup();const first=api.savePersonalTravelCard('a',draft).items[0];
  assert.equal(api.removePersonalTravelCard('a',first.id).items.length,0);
  assert.deepEqual(api.restorePersonalTravelCard('a',first).items[0],first);
  api.savePersonalTravelCard('a',{...draft,title:'Newer edit'},first.id);
  assert.equal(api.restorePersonalTravelCard('a',first).items[0].title,'Newer edit');
});
test('Card limit rejects an extra card without silently dropping earlier notes',()=>{
  const {api}=setup();for(let i=0;i<api.MAX_PERSONAL_CARDS;i++)assert.equal(api.savePersonalTravelCard('a',{...draft,title:`Card ${i}`}).error,null);
  assert.equal(api.savePersonalTravelCard('a',draft).error,'limit');
  assert.equal(api.readPersonalTravelCards('a').items.length,api.MAX_PERSONAL_CARDS);
  assert.equal(api.readPersonalTravelCards('a').items.at(-1).title,'Card 0');
});
test('Account deletion clears only that owner and never guest or another account; failures are explicit',()=>{
  const {api,block}=setup();for(const owner of ['a','b',null])api.savePersonalTravelCard(owner,draft);
  assert.equal(api.clearPersonalTravelCards('a'),true);
  assert.equal(api.readPersonalTravelCards('a').items.length,0);
  assert.equal(api.readPersonalTravelCards('b').items.length,1);assert.equal(api.readPersonalTravelCards().items.length,1);
  assert.equal(api.clearPersonalTravelCards(''),false);assert.equal(api.clearPersonalTravelCards('../b'),false);
  block();assert.equal(api.clearPersonalTravelCards('b'),false);assert.equal(api.readPersonalTravelCards('b').items.length,1);
});

const children = tree => [tree?.props?.children].flat(Infinity).filter(value => value != null);
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...children(tree).flatMap(nodes)] : [];
const text = tree => Array.isArray(tree) ? tree.map(text).join('') : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : tree?.props ? text(tree.props.children) : '';
const find = (tree, type, predicate = () => true) => nodes(tree).find(node => node.type === type && predicate(node.props));

function editor(locale = 'tr', panel) {
  let dates = 0;
  const store = setup();
  let slots = [], cursor = 0, pending = [], key, props = {};
  const react = {
    useState(initial) {
      const position = cursor++;
      if (!slots[position]) slots[position] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[position].value, next => { slots[position].value = typeof next === 'function' ? next(slots[position].value) : next; }];
    },
    useId: () => 'personal-card',
    useRef(initial) {
      const position = cursor++;
      if (!slots[position]) slots[position] = { current: initial };
      return slots[position];
    },
    useMemo(factory, deps) {
      const position = cursor++, previous = slots[position];
      if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) slots[position] = { value: factory(), deps };
      return slots[position].value;
    },
    useCallback(callback, deps) {
      const position = cursor++, previous = slots[position];
      if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) slots[position] = { value: callback, deps };
      return slots[position].value;
    },
    useEffect(effect, deps) {
      const position = cursor++, previous = slots[position];
      if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        slots[position] = { deps };
        pending.push(() => { previous?.cleanup?.(); slots[position].cleanup = effect(); });
      }
    },
  };
  react.useLayoutEffect = react.useEffect;
  const output = { exports: {} };
  const compiled = ts.transpileModule(readFileSync('mobile/src/components/PersonalTravelCards.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const jsx = (type, props, key) => ({ type, props, key });
  vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, { window: store.window, Date, Boolean }, { filename: 'PersonalTravelCards.tsx' })(name => ({
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx },
    './Icon': { Icon: 'Icon' },
    './TravelToolArtwork': { TravelToolArtwork: 'TravelToolArtwork' },
    '../lib/personalTravelCards': store.api,
    '../lib/reservationEmail': reservation,
    '../lib/i18n': { useI18n: () => ({ copy: (...args) => cardLocales.translateCopy(locale, ...args), dateLocale: ({tr:'tr-TR',en:'en-GB',sq:'sq-AL',ro:'ro-RO'})[locale] }) },
    '../lib/localeFormatting': { formatAppDate: (date, locale, options) => { dates++; return new Intl.DateTimeFormat(locale, options).format(date); } },
    './personal-travel-cards.css': {},
  })[name] ?? (() => { throw Error(`Unexpected import: ${name}`); })(), output, output.exports);
  const dispose = () => slots.forEach(slot => slot.cleanup?.());
  return {
    ...store,
    dates: () => dates,
    render(next) {
      if (next) props = { ...props, ...next };
      const child = output.exports.PersonalTravelCards(props);
      if (child.key !== key) { dispose(); slots = []; key = child.key; }
      cursor = 0; pending = [];
      const view = child.type(child.props);
      if (panel && view.props.ref) view.props.ref.current = panel;
      pending.forEach(effect => effect());
      return view;
    },
    dispose,
  };
}

const trips = [
  { id: 'rome-may', title: 'Roma', startDate: '2027-05-03' },
  { id: 'rome-june', title: 'Roma', startDate: '2027-06-14' },
];
const click = (view, label) => {
  const button = find(view, 'button', props => text(props.children) === label);
  assert.ok(button, `Missing button: ${label}`);
  button.props.onClick();
};
const change = (view, suffix, value) => {
  const field = nodes(view).find(node => node.props?.id === `personal-card-${suffix}`);
  assert.ok(field, `Missing field: ${suffix}`);
  field.props.onChange({ target: { value } });
};
const submit = view => find(view, 'form').props.onSubmit({ preventDefault() {} });

test('Stay import is local, requires review and preserves custom title and trip', async()=>{
  const h=editor('en');
  let view=h.render({ownerId:'a',tripId:'rome-may',trips});
  click(view,'Create my personal card');
  view=h.render();
  change(view,'name','Anniversary');
  view=h.render();
  const file=find(view,'input',p=>p.type==='file');
  const bytes=new TextEncoder().encode('Subject: Secret\r\nContent-Type: text/html\r\n\r\n<p>Hotel: Via Roma</p><div>Address: Via Milano 10</div><div>Check-in: 2027-05-03</div><div>Check-out: 2027-05-05</div><p>PIN: 9988</p>');
  file.props.ref.current={files:[{name:'booking.eml',size:bytes.length,arrayBuffer:async()=>bytes.buffer}]};
  await find(view,'button',p=>text(p.children)==='Fill draft').props.onClick();
  view=h.render();
  assert.match(text(view),/Review the hotel/);
  assert.equal(h.data.size,0);
  submit(view);
  const saved=h.api.readPersonalTravelCards('a').items[0];
  assert.equal(saved.tripId,'rome-may');assert.equal(saved.title,'Anniversary');
  assert.equal(saved.hotelName,'Via Roma');assert.equal(saved.address,'Via Milano 10');
  assert.equal(saved.reservationNote,'Check-in 2027-05-03 · Check-out 2027-05-05');
  assert.doesNotMatch(JSON.stringify([...h.data]),/9988|Secret|booking.eml/);
  h.dispose();
});

test('Only one explicit, unambiguous stay is accepted, in all four languages',()=>{
  assert.equal(reservation.hotelReservationFields('Hotel: Roma\nCheck-in: 2027-03-08 14:30').checkIn,'2027-03-08');
  for(const [name,address] of [['Otel adı','Adres'],['Hotel name','Address'],['Emri i hotelit','Adresa'],['Numele hotelului','Adresă']]){
    const parsed=reservation.hotelReservationFields(name+': Via Roma\n'+address+': Via Milano 10\nCheck-in: 03/04/2026');
    assert.equal(parsed.hotelName,'Via Roma');assert.equal(parsed.address,'Via Milano 10');assert.equal(parsed.checkIn,'');
  }
  for(const source of ['Hotel: A\nHotel: B','Hotel: A\nAddress: someone@example.org','Hotel: A\nCheck-in: 2027-02-30','Hotel: A\nCheck-in: 2027-06-10\nCheck-out: 2027-06-09','Hotel: Rome PIN 4224','Address: Via Roma','Hotel: A\nAddress: 1234 2345 6789 1234','Hotel: '+'a'.repeat(24000)]){
    assert.equal(reservation.hotelReservationFields(source),null);
  }
});

test('Hotel import handles Turkish uppercase and non-breaking hyphens without copying a PIN or password', () => {
  const upper = reservation.hotelReservationFields('OTEL ADI: Örnek Han\nOTEL ADRESİ: Örnek Yol 5\nGİRİŞ TARİHİ: 2027-03-21\nÇIKIŞ TARİHİ: 2027-03-24\nPİN: 0000');
  assert.equal(upper?.hotelName,'Örnek Han');
  assert.equal(upper.address,'Örnek Yol 5');
  assert.equal(upper.checkIn,'2027-03-21');
  assert.equal(upper.checkOut,'2027-03-24');
  const english = reservation.hotelReservationFields('Hotel: Example\nCheck‑in: 2027-03-21\nCheck‑out: 2027-03-24');
  assert.equal(english.checkIn,upper.checkIn);
  assert.equal(english.checkOut,upper.checkOut);
  for (const privateLabel of ['PİN','ŞİFRE','şifre','PIN','password','parolă','fjalëkalim']) {
    assert.equal(reservation.hotelReservationFields('Hotel: Example '+privateLabel+' 0000'),null,privateLabel);
    assert.equal(reservation.hotelReservationFields('Hotel: Example\nAdres: Sokak '+privateLabel+' 0000'),null,privateLabel);
  }
  assert.equal(reservation.hotelReservationFields('Hotel: Example PİN0000'),null);
  assert.equal(reservation.hotelReservationFields('OTEL ADI: A\nHotel: B'),null);
  assert.equal(reservation.hotelReservationFields('Hotel: A\nGİRİŞ: 2027-07-21\nÇIKIŞ: 2027-07-19'),null);
  assert.equal(reservation.hotelReservationFields('OTEL ADI: A\nGİRİŞ: 03/04/2027').checkIn,'');
});

test('Writing a note while preparing a hotel import keeps the source, title, trip and note until explicit save', async () => {
  const h = editor('en');
  try {
    let view = h.render({ownerId:'a',trips});
    click(view,'Create my personal card'); view=h.render();
    const paste = find(view,'textarea',p=>p.ref).props.ref;
    paste.current = {value:'Hotel: Example\nAddress: Example Road\nCheck-in: 2027-06-14\nCheck-out: 2027-06-16'};
    change(view,'name','Custom'); change(view,'trip','rome-june'); change(view,'note','Bring the map');
    view=h.render();
    const fill = find(view,'button',p=>text(p.children)==='Fill draft');
    assert.ok(fill,'manual notes must not discard a pasted confirmation');
    await fill.props.onClick(); view=h.render();
    assert.equal(paste.current.value,'');
    assert.equal(h.data.size,0);
    assert.ok(find(view,'small',p=>p.role==='status' && p.tabIndex===-1));
    submit(view);
    const saved=h.api.readPersonalTravelCards('a').items[0];
    assert.equal(saved.reservationNote,'Bring the map\nCheck-in 2027-06-14 · Check-out 2027-06-16');
    assert.equal(saved.title,'Custom');
    assert.equal(saved.tripId,'rome-june');
    assert.equal(saved.address,'Example Road');
  } finally { h.dispose(); }
});

test('A mismatched hotel, address or oversized note leaves the existing draft and source untouched', async () => {
  for (const [suffix,value] of [['hotel','Other hotel'],['address','Other address'],['note','n'.repeat(1000)]]) {
    const h = editor('en');
    try {
      let view=h.render({ownerId:'a'});
      click(view,'Create my personal card');view=h.render();
      const source='Hotel: Example\nAddress: Example Road\nCheck-in: 2027-06-14';
      const paste=find(view,'textarea',p=>p.ref).props.ref;
      paste.current={value:source};
      change(view,suffix,value);view=h.render();
      const fill=find(view,'button',p=>text(p.children)==='Fill draft');
      assert.ok(fill);
      await fill.props.onClick();view=h.render();
      assert.ok(find(view,'p',p=>p.role==='alert'));
      assert.equal(nodes(view).find(n=>n.props?.id==='personal-card-'+suffix).props.value,value);
      assert.equal(paste.current.value,source);
      assert.equal(h.data.size,0);
    } finally { h.dispose(); }
  }
});

test('When both sources are selected the attached file can be cleared without reading it or losing the paste', async () => {
  const h=editor('en');
  try {
    let view=h.render({ownerId:'a'});
    click(view,'Create my personal card');view=h.render();
    const field=find(view,'input',p=>p.type==='file').props.ref;
    const paste=find(view,'textarea',p=>p.ref).props.ref;
    let reads=0;
    field.current={files:[{name:'example.eml',size:12,arrayBuffer(){reads++;}}],set value(v){assert.equal(v,'');this.files=[];}};
    paste.current={value:'Hotel: Example'};
    await find(view,'button',p=>text(p.children)==='Fill draft').props.onClick();
    view=h.render();
    assert.ok(find(view,'p',p=>p.role==='alert'));
    click(view,'Remove file');view=h.render();
    assert.equal(field.current.files.length,0);
    assert.equal(paste.current.value,'Hotel: Example');
    await find(view,'button',p=>text(p.children)==='Fill draft').props.onClick();
    assert.equal(find(h.render(),'input',p=>p.id==='personal-card-hotel').props.value,'Example');
    assert.equal(reads,0);
    assert.equal(h.data.size,0);
  } finally { h.dispose(); }
});

test('A file that finishes reading after switching accounts cannot populate or save the new draft', async () => {
  const h=editor('en');
  try {
    let view=h.render({ownerId:'a'});
    click(view,'Create my personal card');view=h.render();
    const bytes=new TextEncoder().encode('Hotel: Example');
    let finish;
    const pending=new Promise(resolve=>{finish=resolve;});
    const field=find(view,'input',p=>p.type==='file').props.ref;
    field.current={files:[{name:'example.txt',size:bytes.length,arrayBuffer:()=>pending}]};
    const reading=find(view,'button',p=>text(p.children)==='Fill draft').props.onClick();
    view=h.render();
    assert.equal(find(view,'form').props.inert,true);
    submit(view);
    view=h.render({ownerId:'b'});
    click(view,'Create my personal card');view=h.render();
    change(view,'name','Second draft');
    finish(bytes.buffer);await reading;view=h.render();
    assert.equal(find(view,'input',p=>p.id==='personal-card-name').props.value,'Second draft');
    assert.equal(find(view,'input',p=>p.id==='personal-card-hotel').props.value,'');
    assert.equal(h.data.size,0);
  } finally { h.dispose(); }
});

test('A general card can link to an actual trip and change that link without duplicating its notes', () => {
  const h = editor();
  const original = h.api.savePersonalTravelCard('a', { ...draft, tripId: null }).items[0];
  let view = h.render({ ownerId: 'a', trips });
  assert.match(text(view), /Bir seyahate bağlı değil/);
  click(view, 'Düzenle'); view = h.render();
  const select = find(view, 'select');
  assert.equal(select.props.value, '');
  const options = nodes(select).filter(node => node.type === 'option');
  assert.deepEqual(options.map(option => option.props.value), ['', 'rome-may', 'rome-june']);
  assert.notEqual(text(options[1]), text(options[2]), 'Dates distinguish trips to the same city');
  assert.equal(text(options[1]).includes('2027'), true);
  change(view, 'trip', 'rome-may'); view = h.render(); submit(view); view = h.render();
  let saved = h.api.readPersonalTravelCards('a').items;
  assert.equal(saved.length, 1); assert.equal(saved[0].id, original.id);
  assert.equal(saved[0].tripId, 'rome-may'); assert.equal(saved[0].address, draft.address);
  assert.equal(saved[0].createdAt, original.createdAt); assert.match(text(view), /Roma/);
  click(view, 'Düzenle'); view = h.render();
  change(view, 'trip', 'rome-june'); submit(h.render());
  saved = h.api.readPersonalTravelCards('a').items;
  assert.equal(saved.length, 1); assert.equal(saved[0].tripId, 'rome-june');
  h.dispose();
});

test('Cockpit cards default to the current trip, preserve trip filtering and remain saved after unlinking', () => {
  const h = editor();
  h.api.savePersonalTravelCard('a', { ...draft, title: 'Unrelated card', tripId: 'rome-june' });
  let view = h.render({ ownerId: 'a', tripId: 'rome-may', trips });
  assert.doesNotMatch(text(view), /Unrelated card/);
  click(view, 'Kişisel kartımı oluştur'); view = h.render();
  assert.equal(find(view, 'select').props.value, 'rome-may');
  change(view, 'name', 'Current trip hotel'); change(view, 'hotel', 'Hotel in Rome');
  submit(h.render()); view = h.render();
  assert.match(text(view), /Current trip hotel/); assert.doesNotMatch(text(view), /Unrelated card/);
  click(view, 'Düzenle'); view = h.render(); change(view, 'trip', '');
  submit(h.render()); view = h.render();
  assert.doesNotMatch(text(view), /Current trip hotel/);
  assert.match(text(view), /Kart bu seyahatten ayrıldı/);
  const saved = h.api.readPersonalTravelCards('a').items;
  assert.equal(saved.length, 2); assert.equal(saved.find(card => card.title === 'Current trip hotel').tripId, null);
  view = h.render({ tripId: undefined });
  assert.match(text(view), /Current trip hotel/); assert.match(text(view), /Bir seyahate bağlı değil/);
  assert.match(text(view), /Unrelated card/);
  h.dispose();
});

test('Switching accounts or guest scope clears editor and undo state and never reassigns another owner card', () => {
  const h = editor();
  const card = h.api.savePersonalTravelCard('a', { ...draft, title: 'Private A', tripId: 'rome-may' }).items[0];
  h.api.savePersonalTravelCard('b', { ...draft, title: 'Private B', tripId: null });
  let view = h.render({ ownerId: 'a', trips });
  click(view, 'Düzenle'); view = h.render(); change(view, 'trip', 'rome-june');
  view = h.render({ ownerId: 'b', trips: [{ id: 'b-trip', title: 'Paris' }] });
  assert.equal(find(view, 'form'), undefined); assert.doesNotMatch(text(view), /Private A/);
  assert.match(text(view), /Private B/);
  click(view, 'Düzenle'); view = h.render();
  assert.deepEqual(nodes(find(view, 'select')).filter(node => node.type === 'option').map(node => node.props.value), ['', 'b-trip']);
  assert.equal(h.api.readPersonalTravelCards('a').items[0].tripId, 'rome-may');
  assert.equal(h.api.savePersonalTravelCard('b', { ...draft, tripId: 'b-trip' }, card.id).error, 'invalid');
  view = h.render({ ownerId: 'a', trips }); click(view, 'Kartı kaldır'); view = h.render();
  assert.match(text(view), /Geri al/);
  view = h.render({ ownerId: null, trips: [] });
  assert.equal(find(view, 'form'), undefined); assert.doesNotMatch(text(view), /Private A|Private B|Geri al/);
  assert.equal(h.api.readPersonalTravelCards('a').items.length, 0);
  assert.equal(h.api.readPersonalTravelCards('b').items.length, 1);
  h.dispose();
});

test('An unavailable trip is not silently unlinked offline; editing, unlinking, remove and undo preserve the card', () => {
  const h = editor();
  const original = h.api.savePersonalTravelCard('a', { ...draft, tripId: 'old-trip' }).items[0];
  let view = h.render({ ownerId: 'a', trips: [] });
  assert.match(text(view), /Bağlı seyahat şu anda listede yok/);
  click(view, 'Düzenle'); view = h.render();
  assert.equal(find(view, 'select').props.value, 'old-trip');
  assert.equal(find(view, 'option', props => props.value === 'old-trip') !== undefined, true);
  change(view, 'note', 'New offline note'); submit(h.render()); view = h.render();
  assert.equal(h.api.readPersonalTravelCards('a').items[0].tripId, 'old-trip');
  click(view, 'Düzenle'); view = h.render(); change(view, 'trip', ''); submit(h.render()); view = h.render();
  assert.equal(h.api.readPersonalTravelCards('a').items[0].tripId, null);
  click(view, 'Kartı kaldır'); view = h.render(); click(view, 'Geri al'); h.render();
  const restored = h.api.readPersonalTravelCards('a').items[0];
  assert.equal(restored.id, original.id); assert.equal(restored.tripId, null);
  assert.equal(restored.reservationNote, 'New offline note');
  h.dispose();
});

test('A read-only card retry recovers an initial read error in all four normal copy paths',()=>{
 for(const [locale,retry] of [['tr','Yeniden oku'],['en','Read again'],['sq','Lexo përsëri'],['ro','Citește din nou']]){
  const h=editor(locale);try{
   h.api.savePersonalTravelCard('a',{...draft,title:'Preserved hotel'});const before=JSON.stringify([...h.data]);const original=h.data.get.bind(h.data);let denied=true;
   h.data.get=key=>{if(denied)throw Error('transient read denial');return original(key);};
   let view=h.render({ownerId:'a'});const readAgain=find(view,'button',p=>text(p.children)===retry);assert.ok(readAgain,`${locale}: current read recovery is visible`);assert.notEqual(readAgain.props.disabled,true);
   readAgain.props.onClick();view=h.render();assert.ok(find(view,'button',p=>text(p.children)===retry));assert.equal(JSON.stringify([...h.data]),before);
   denied=false;click(view,retry);view=h.render();assert.match(text(view),/Preserved hotel/);assert.equal(find(view,'button',p=>text(p.children)===retry),undefined);assert.equal(JSON.stringify([...h.data]),before);
  }finally{h.dispose();}
 }
});

test('Card rereads preserve confirmed rows, current draft, action failure and undo state',()=>{
 const h=editor('en');try{
  h.api.savePersonalTravelCard('a',{...draft,title:'Saved card'});let view=h.render({ownerId:'a'});click(view,'Edit');view=h.render();change(view,'note','Unsaved reservation');view=h.render();
  const originalGet=h.data.get.bind(h.data),originalSet=h.data.set.bind(h.data);let readDenied=false,writeDenied=true;
  h.data.get=key=>{if(readDenied)throw Error('read denied');return originalGet(key);};h.data.set=(key,value)=>{if(writeDenied)throw Error('quota');return originalSet(key,value);};
  submit(view);view=h.render();assert.match(text(view),/Could not save/);const before=JSON.stringify([...h.data]);
  readDenied=true;h.window.dispatchEvent(new Event('storage'));view=h.render();assert.equal(find(view,'textarea',p=>p.id==='personal-card-note').props.value,'Unsaved reservation');assert.match(text(view),/Existing cards could not be read/);
  click(view,'Read again');view=h.render();assert.match(text(view),/Could not save/);assert.equal(find(view,'textarea',p=>p.id==='personal-card-note').props.value,'Unsaved reservation');
  readDenied=false;click(view,'Read again');view=h.render();assert.doesNotMatch(text(view),/Existing cards could not be read/);assert.match(text(view),/Could not save/);assert.equal(find(view,'textarea',p=>p.id==='personal-card-note').props.value,'Unsaved reservation');assert.equal(JSON.stringify([...h.data]),before);
  writeDenied=false;submit(view);view=h.render();assert.equal(h.api.readPersonalTravelCards('a').items[0].reservationNote,'Unsaved reservation');
  click(view,'Remove card');view=h.render();assert.ok(find(view,'button',p=>text(p.children)==='Undo'));
  readDenied=true;h.window.dispatchEvent(new Event(h.api.PERSONAL_TRAVEL_CARDS_EVENT));view=h.render();assert.ok(find(view,'button',p=>text(p.children)==='Undo'));
  readDenied=false;click(view,'Read again');view=h.render();assert.ok(find(view,'button',p=>text(p.children)==='Undo'));click(view,'Undo');view=h.render();assert.match(text(view),/Saved card/);assert.equal(h.api.readPersonalTravelCards('a').items[0].reservationNote,'Unsaved reservation');
 }finally{h.dispose();}
});

test('Failed card event rereads keep confirmed rows and owner remount never carries them to another account',()=>{
 const h=editor('en');try{
  h.api.savePersonalTravelCard('a',{...draft,title:'Owner A card'});h.api.savePersonalTravelCard('b',{...draft,title:'Owner B card'});let view=h.render({ownerId:'a'});
  const original=h.data.get.bind(h.data);let denied=true;h.data.get=key=>{if(denied)throw Error('read denied');return original(key);};h.window.dispatchEvent(new Event('storage'));view=h.render();assert.match(text(view),/Owner A card/);assert.match(text(view),/Existing cards could not be read/);
  view=h.render({ownerId:'b'});assert.doesNotMatch(text(view),/Owner A card/);denied=false;click(view,'Read again');view=h.render();assert.match(text(view),/Owner B card/);assert.doesNotMatch(text(view),/Owner A card/);
 }finally{h.dispose();}
});

test('A note edit reuses formatted trip labels and the options follow changed trips', () => {
  const h = editor('en');
  try {
    const rows = Array.from({length: 28}, (_,i) => ({ ...trips[0], id:'trip-'+i }));
    const view = h.render({ ownerId: 'a', trips: rows });
    click(view, 'Create my personal card');
    let form = h.render(); const before = h.dates();
    for (let i = 1; i <= 10; i++) {
      change(form, 'note', '0123456789'.slice(0,i));
      form = h.render();
    }
    assert.equal(h.dates() - before, 0);
    assert.equal(find(form,'textarea', p => p.id === 'personal-card-note').props.value, '0123456789');
    const updated = h.render({trips: [{...rows[0], title:'Lyon'}]});
    assert.match(text(find(updated, 'select')), /Lyon/);
    assert.equal(h.dates() - before, 1);
    const linked = h.render({tripId: 'upcoming', trips: rows});
    click(linked, 'Create my personal card');
    const select = find(h.render(), 'select');
    assert.equal(select.props.value, 'upcoming');
    const current = nodes(select).filter(item => item.type === 'option' && item.props.value === 'upcoming');
    assert.equal(current.length, 1);
    assert.equal(text(current), 'This trip');
  } finally { h.dispose(); }
});

test('The form opens on the title and returns to the same card action on cancel', () => {
  const requests = [];
  const h = editor('en', { querySelector(selector) {
    return { focus: () => { requests.push(selector); }, scrollIntoView() {} };
  } });
  try {
    const old = h.api.savePersonalTravelCard('a',{...draft,title:'Older card'}).items[0];
    h.api.savePersonalTravelCard('a',{...draft,title:'Newer card'});
    const view = h.render({ ownerId: 'a', trips });
    find(view,'button',p=>p['aria-label']==='Edit Older card').props.onClick();
    const form = h.render();
    assert.match(requests.at(-1) || '', /input/);
    change(form, 'note', 'Not saved');h.render();
    assert.equal(requests.length,1, 'Keystrokes never restart the transition');
    click(form,'Cancel');h.render();
    assert.equal(requests.length,2);
    assert.ok(requests.at(-1).includes(old.id));
    assert.equal(h.api.readPersonalTravelCards('a').items.map(row => row.title).join('|'), 'Newer card|Older card');
  } finally { h.dispose(); }
});

test('Failed card writes, save, removal and undo bring the matching feedback into focus', () => {
  const requests = [];
  const h = editor('en', { querySelector(selector) {
    return { focus: () => { requests.push(selector); }, scrollIntoView() {} };
  } });
  try {
    let view = h.render({ ownerId:'a', trips });
    click(view, 'Create my personal card');view=h.render();
    change(view, 'name', 'Lyon');submit(h.render());view=h.render();
    assert.match(requests.at(-1) || '', /error/);
    assert.ok(find(view, 'p', p => p.role === 'alert'));
    change(view, 'hotel', 'Stay');submit(h.render());view=h.render();
    assert.match(requests.at(-1), /message/);
    click(view,'Remove card');view=h.render();
    assert.match(requests.at(-1), /undo/);
    click(view,'Undo');view=h.render();
    assert.match(requests.at(-1), /message/);
    assert.equal(h.api.readPersonalTravelCards('a').items.length,1);
  } finally { h.dispose(); }
});
