import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {realLocaleModule} from './fixtures/real-locale-modules.mjs';

// Exercise the real controls, with no account, network, map store or downloads.
function mount(name, props, dependencies) {
  const source = readFileSync(`mobile/src/components/${name}.tsx`, 'utf8');
  const code = ts.transpileModule(source, {compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  }}).outputText;
  const slots = [], exports = {};
  let index;
  const jsx = (type, props, key) => ({type, props, key});
  const modules = {
    react: {
      useMemo: fn => fn(), useCallback: fn => fn, useEffect() {},
      useState(initial) {
        const i = index++;
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
        return [slots[i], value => { slots[i] = value; }];
      },
      useRef(initial) { return slots[index++] ??= {current: initial}; },
    },
    'react/jsx-runtime': {jsx, jsxs: jsx, Fragment: 'fragment'},
    '../lib/i18n': {useI18n: () => ({copy: tr => tr, locale: 'tr'})},
    '../data/countries': {ISO_3166: JSON.parse(readFileSync('mobile/src/data/iso3166.json','utf8'))},
    '../lib/localeFormatting': realLocaleModule('localeFormatting'),
    './Sheet': {Sheet: 'Sheet'}, './Icon': {Icon: 'Icon'}, ...dependencies,
  };
  vm.runInNewContext(code, {exports, require: id => modules[id] ?? {}});
  function flatten(node) {
    if (Array.isArray(node)) return node.flatMap(flatten);
    return node?.props ? [node, ...flatten(node.props.children)] : [];
  }
  return () => { index = 0; return flatten(exports[name](props)); };
}

test('a new query resets only the result list and both clear actions return to search', () => {
  const changes = [], focus = [];
  const view = mount('CountryPicker', {
    value: 'FR', options: [{name: 'Fransa', code: 'FR'}, {name: 'Japonya', code: 'JP'}],
    onChange: code => changes.push(code), label: 'Gidilecek ülke',
  }, {'../lib/searchText': {normalizeSearchText: text => text.trim().toLowerCase()}});
  const find = type => view().find(n => n.type === type);
  find('button').props.onClick();
  assert.equal(find('Sheet').props.className, 'country-picker-dialog');
  const input = find('input').props;
  input.ref.current = {focus: options => focus.push(options.preventScroll)};
  const list = {scrollTop: 300};
  view().find(n => n.props.role === 'listbox').props.ref.current = list;
  for (const [query, clear] of [['zzzzz', p => p.className === 'secondary-button'], ['jp', p => p['aria-label'] === 'Aramayı temizle']]) {
    input.onChange({target: {value: query}});
    assert.equal(list.scrollTop, 0);
    list.scrollTop = 72;
    view().find(n => n.type === 'button' && clear(n.props)).props.onClick();
    assert.equal(list.scrollTop, 0);
    assert.equal(find('input').props.value, '');
    assert.equal(view().filter(n => n.props.role === 'option').length, 2);
  }
  assert.deepEqual(focus, [true, true]);
  assert.deepEqual(changes, []);
  input.onChange({target: {value: 'jp'}});
  assert.equal(view().find(n => n.props.role === 'status').props.children, '1 ülke');
  view().find(n => n.props.role === 'option').props.onClick();
  assert.deepEqual(changes, ['JP']);
  assert.equal(find('Sheet').props.open, false);
});

test('country picker ranks exact ISO matches, accepts aliases and returns the form’s own code only on confirmation', () => {
  for (const useThreeLetters of [true, false]) {
    const changes = [];
    const options = [['AU','AUS','Avustralya'],['AT','AUT','Avusturya'],['JP','JPN','Japonya'],['TR','TUR','Türkiye'],['XK','XKK','Kosova']]
      .map(([alpha2,alpha3,name]) => ({name,code:useThreeLetters ? alpha3 : alpha2}));
    const view = mount('CountryPicker', {
      value: '', options, onChange: code => changes.push(code), includeWorldwide: true, label: 'Gidilecek ülke',
    }, {'../lib/searchText': {normalizeSearchText: text => text.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase()}});
    const field = () => view().find(n => n.type === 'input').props;
    const enter = composing => field().onKeyDown({key:'Enter',target:null,nativeEvent:{isComposing:composing},preventDefault() {}});
    view().find(n => n.type === 'button').props.onClick();
    for (const [term, first] of [['Japan','Japonya'],['Japonia','Japonya'],['XKK','Kosova'],['JPN','Japonya'],['TR','Türkiye']]) {
      field().onChange({target:{value:term}});
      assert.equal(view().find(n => n.props?.role === 'option').key, options.find(option => option.name === first).code);
    }
    enter(true);
    assert.deepEqual(changes, []);
    field().onChange({target:{value:'no such country'}});
    enter(false);
    assert.deepEqual(changes, []);
    field().onChange({target:{value:useThreeLetters ? 'TR' : 'TUR'}});
    enter(false);
    assert.deepEqual(changes, [useThreeLetters ? 'TUR' : 'TR']);
    assert.equal(view().find(n => n.type === 'Sheet').props.open, false);
  }
});

test('country picker navigates the displayed rows without changing the draft or overriding text editing', () => {
  const changes = [];
  const render = mount('CountryPicker', {
    value: 'JP', options: [{code:'AT',name:'Austria'},{code:'AU',name:'Australia'},{code:'JP',name:'Japan'}],
    onChange: code => changes.push(code), label: 'Country',
  }, {'../lib/searchText': {normalizeSearchText: value => value.trim().toLowerCase()}});
  render().find(n => n.type === 'button').props.onClick();
  render().find(n => n.type === 'input').props.onChange({target:{value:'austr'}});
  const view = render();
  const field = view.find(n => n.type === 'input').props;
  const list = view.find(n => n.props?.role === 'listbox').props;
  let active;
  const control = code => {
    const item = {code,focus(){ active = item; }};
    return item;
  };
  const rows = view.filter(n => n.props?.role === 'option').map(n => control(n.key));
  field.ref.current = control('search');
  field.ref.current.focus();
  list.ref.current = {querySelectorAll: () => rows,querySelector: () => rows[0]};
  function press(key, expected, handled = true) {
    let prevented = false;
    const handler = active === field.ref.current ? field.onKeyDown : list.onKeyDown;
    handler({key,target:active,nativeEvent:{},preventDefault(){ prevented = true; }});
    assert.equal(prevented, handled, key);
    assert.equal(active.code, expected, key);
  }
  press('End','search',false);
  press('ArrowDown','AT');
  press('End','AU');
  press('Home','AT');
  press('ArrowUp','search');
  press('Enter','AT');
  press('ArrowDown','AU');
  press('Tab','AU',false);
  assert.deepEqual(changes, []);
});

test('changing days replaces the itinerary content without remounting the sheet or disclosure', () => {
  const view = mount('TravelPack', {owner: null, request: {}}, {
    '../data/countries': {COUNTRY_LIST: []},
    '../lib/mapJourneyStorage': {readMapJourneys: () => ({items: []})},
    '../lib/offlineTrips': {readOfflineItineraries: () => [{
      trip: {id: 'mock', destinationCity: 'Paris', destinationCode: 'FR'},
      route: {dailyPlan: ['Louvre', 'Orsay']},
    }]},
    '../lib/savedPlaces': {readSavedPlaces: () => ({items: []})},
    './CountryPicker': {CountryPicker: 'CountryPicker'},
  });
  const first = view();
  const trip = tree => tree.find(n => n.type === 'select').props.value;
  const day = tree => tree.find(n => n.type === 'p');
  assert.equal(first[0].props.className, 'travel-pack-sheet');
  assert.equal(day(first).props.children, 'Louvre');
  first.filter(n => n.type === 'select')[1].props.onChange({target: {value: '2'}});
  const second = view();
  assert.equal(trip(second), trip(first));
  assert.equal(day(second).props.children, 'Orsay');
  assert.notEqual(day(second).key, day(first).key);
  for (const type of ['Sheet', 'details']) {
    assert.equal(first.find(n => n.type === type).key, second.find(n => n.type === type).key);
  }
});

test('Travel pack chooses a standalone plan or its independent trip copy according to the request', () => {
  const local = {id:'same',title:'Paris',updatedAt:'2026-12-15',dayCount:2};
  const attached = {...local,title:'London',updatedAt:'2026-12-10'};
  const open = request => mount('TravelPack',{owner:'fixture',request},{
    '../data/countries': {COUNTRY_LIST: []},
    '../data/cityDestinations': {cityNameIndex:()=>[]},
    '../lib/mapJourneyStorage': {readMapJourneys:()=>({items:[local]})},
    '../lib/mapJourney': {journeyDayStops:()=>[]},
    '../lib/travelPack': {routeCountry:plan=>plan.title==='Paris'?'FR':'GB'},
    '../lib/offlineTrips': {readOfflineItineraries:()=>[{
      trip:{id:'visit',destinationCity:'London',destinationCode:'GB'},route:{mapJourney:attached},
    }]},
    '../lib/savedPlaces': {readSavedPlaces:()=>({items:[]})},
    './CountryPicker': {CountryPicker:'CountryPicker'},
    './TravelPackDownloads': {TravelPackDownloads:'Downloads'},
  });
  const selected = tree => tree.find(n=>n.type==='select').props;
  const pack = tree => tree.find(n=>n.type==='Downloads').props;
  const picker = tree => tree.find(n=>n.type==='CountryPicker').props;
  const standalone=open({journeyId:'same',day:2});
  assert.equal(selected(standalone()).value,'plan:same');
  assert.equal(pack(standalone()).plan,local);
  assert.equal(pack(standalone()).country,'FR');
  picker(standalone()).onChange('DE');
  assert.equal(pack(standalone()).country,'DE');
  selected(standalone()).onChange({target:{value:'trip:visit'}});
  assert.equal(pack(standalone()).country,'GB');
  assert.equal(standalone().filter(n=>n.type==='select')[1].props.value,1);
  const exact=open({journeyId:'same',tripId:'visit',day:2});
  assert.equal(pack(exact()).plan,attached);
  assert.equal(pack(exact()).country,'GB');
  for (const query of [{tripId:'not-present',journeyId:'same'}, {tripId:'visit',journeyId:'other'}]) {
    const missing=open(query);
    assert.equal(selected(missing()).value,'');
    assert.equal(pack(missing()).plan,undefined);
    assert.equal(pack(missing()).country,'');
  }
});

test('Travel pack distinguishes two trips to the same destination by their local calendar dates', () => {
  const view=mount('TravelPack',{owner:'fixture',request:{tripId:'later'}},{
    '../data/countries':{COUNTRY_LIST:[]},
    '../lib/mapJourneyStorage':{readMapJourneys:()=>({items:[]})},
    '../lib/offlineTrips':{readOfflineItineraries:()=>['earlier','later'].map((id,index)=>({
      trip:{id,destinationCity:'Paris',destinationCode:'FR',startDate:index?'2027-03-25':'2027-03-14'},
      route:{dailyPlan:['Test']},
    }))},
    '../lib/savedPlaces':{readSavedPlaces:()=>({items:[]})},
    './CountryPicker':{CountryPicker:'CountryPicker'},
  });
  const options=view().filter(n=>n.type==='option').map(n=>[n.props.children].flat().join(''));
  assert.equal(new Set(options).size,2);
  assert.match(options[0],/Paris.*14 Mart 2027/);
  assert.match(options[1],/Paris.*25 Mart 2027/);
});
