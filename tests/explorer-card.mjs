import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function fixture() {
  const entries = new Map();
  const storage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
  function load(path, imports = {}) {
    const {outputText} = ts.transpileModule(readFileSync(path,'utf8'),{
      compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
    });
    const exports = {};
    new Function('require','exports','localStorage','window',outputText)(id=>{
      if (Object.hasOwn(imports,id)) return imports[id];
      if (id.endsWith('.webp')) return id;
      throw Error('Unexpected import ' + id);
    }, exports, storage, new EventTarget());
    return exports;
  }
  const iso=JSON.parse(readFileSync('mobile/src/data/iso3166.json','utf8'));
  const countries=load('mobile/src/data/countries.ts',{'./iso3166.json':{default:iso}});
  const card=load('mobile/src/lib/explorerCollection.ts',{
    '../data/countryIso':load('mobile/src/data/countryIso.ts',{'./countries':countries}),
    '../data/communityDiscovery':load('mobile/src/data/communityDiscovery.ts',{'./countries':countries,'../lib/locale':{}}),
    '../../../lib/leaderboard/countries':load('lib/leaderboard/countries.ts',{'../countries/isoSource':{ISO_COUNTRIES:iso}}),
  });
  const keys=load('mobile/src/lib/guestPassportKeys.ts');
  const goals=load('mobile/src/lib/explorerMilestones.ts',{
    '../data/countries':countries,'./explorerCollection':card,'./guestPassportKeys':keys,
  });
  const visits=load('mobile/src/lib/pastVisits.ts',{
    '../data/countryIso':load('mobile/src/data/countryIso.ts',{'./countries':countries}),
    './dates':load('mobile/src/lib/dates.ts'),'./guestPassportKeys':keys,
  });
  const groups=load('mobile/src/lib/countryGroups.ts',{
    '../data/countries':countries,'./guestPassportKeys':keys,'./searchText':load('mobile/src/lib/searchText.ts'),
  });
  return { entries, card, keys, goals, iso, visits, groups };
}

test('Private country collections are isolated, checked before overwriting, and erased with only their own account',()=>{
  const {entries,keys,groups:{readCountryGroups:read,writeCountryGroups:write}}=fixture();
  const route={name:'  Ege    kıyıları  ',codes:['GRC','TUR'],secret:'ignored'};
  const saved=write('owner',[],[route]);
  assert.deepEqual(saved,[{name:'Ege kıyıları',codes:['GRC','TUR']}]);
  assert.deepEqual(read('owner'),saved);
  assert.deepEqual(read(),[]);
  assert.deepEqual(read('other'),[]);
  assert.throws(()=>write('owner',[],[]));
  for (const bad of [{name:' '},{codes:['TUR','TUR']},{codes:[]},{codes:['ZZZ']},{codes:['TR']},{name:'a'.repeat(49)}])
    assert.throws(()=>write('owner',saved,[{...route,...bad}]));
  assert.throws(()=>write('owner',saved,[route,{...route,name:'EGE KIYILARI'}]));
  assert.deepEqual(read('owner'),saved);
  write(null,[],[route]); write('other',[],[route]);
  assert.equal(keys.clearDevicePassport('owner'),true);
  assert.deepEqual(read('owner'),[]);
  assert.deepEqual(read('other'),saved);
  assert.deepEqual(read(null),saved);
  entries.set(keys.countryGroupsKey('owner'),'broken');
  assert.throws(()=>write('owner',[],[route]));
  assert.equal(entries.get(keys.countryGroupsKey('owner')),'broken');
});

test('Manual visits remember dates locally and never become earned stamps or verified visits',()=>{
  const {entries,card,keys,visits}=fixture();
  const row={code:'TUR',city:'İzmir',date:'2024-02-29'};
  assert.equal(visits.updatePastVisit('a',{...row,latitude:20}),'saved');
  assert.equal(visits.updatePastVisit('a',{...row,city:' izmir '}),'duplicate');
  for (const value of [{city:' '},{date:'2025-02-29'},{date:'2999-01-01'},{code:'ZZZ'}])
    assert.equal(visits.updatePastVisit('a',{...row,...value}),'invalid');
  assert.deepEqual(visits.readPastVisits('a'),[row]);
  assert.deepEqual(visits.readPastVisits('b'),[]);
  assert.deepEqual(visits.readPastVisits(null),[]);
  const collection=card.explorerCollection([],[],[],[],[],visits.readPastVisits('a'));
  assert.equal(collection.stamps,0);
  assert.equal(collection.cities[0].manual,true);
  assert.deepEqual(collection.countries,[{code:'TUR',source:'manual',date:''}]);
  const again=card.explorerCollection([],[],[],[],[{city:'Izmir',date:'2025-04-08',key:'izmir'}],[row]);
  assert.equal(again.cities.length,1);
  assert.equal(again.cities[0].manual,false);
  assert.equal(again.stamps,1);
  assert.equal(visits.updatePastVisit('a',row,true),'saved');
  assert.deepEqual(visits.readPastVisits('a'),[]);
  entries.set(keys.pastVisitsKey('b'),'damaged');
  assert.equal(visits.updatePastVisit('b',row),'failed');
  assert.equal(entries.get(keys.pastVisitsKey('b')),'damaged');
  assert.equal(keys.clearDevicePassport('a'),true);
  assert.equal(entries.has(keys.pastVisitsKey('a')),false);
});

test('Story export defaults to totals, never profile text, location, city entries, or visit dates',()=>{
  const {card}=fixture();
  const collection=card.explorerCollection(['TUR'],
    [{status:'approved',verification_method:'document',country_code:'IT',created_at:'2026-06-07',admin_note:'not for export'}],
    [{code:'BEL',date:'2026-12-15',latitude:45}],[],
    [{key:'private',city:'My street',date:'2026-12-10'}]);
  const totals=card.cardTotals(collection,2,3,2);
  assert.deepEqual(card.cardArtwork(totals,'@alice',collection.countries,card.privateCard),{
    totals:{countries:3,cities:1,continents:2,stamps:3,routes:2,favourites:3,verified:2},
    handle:'',highlights:[],
  });
  const hidden=card.cardArtwork(totals,'alice',collection.countries,{handle:false,countries:true,dates:false});
  assert.equal(hidden.handle,'');
  assert.deepEqual(hidden.highlights,[
    {code:'BEL',date:'',stamped:true},{code:'TUR',date:'',stamped:false},{code:'ITA',date:'',stamped:true},
  ]);
  const shown=card.cardArtwork(totals,'alice',collection.countries,{handle:true,countries:true,dates:true});
  assert.equal(shown.handle,'@alice');
  assert.equal(shown.highlights[0].date,'2026-12-15');
  assert.doesNotMatch(JSON.stringify(shown),/street|private|latitude|2026-06-07|2026-12-10|admin_note/);
  for(const candidate of ['me@example.com','my profile','@@twice','x'.repeat(34),null]) assert.equal(card.cardHandle(candidate),'');
});

test('Continent achievements count each catalog entry once and keep the two Americas separate',()=>{
  const {card,goals,iso}=fixture();
  const all=iso.map(row=>row.alpha3);
  const stats=goals.continentProgress([...all,...all,'ZZZ']);
  assert.equal(stats.length,7);
  assert.equal(stats.reduce((n,x)=>n+x.total,0),all.length);
  assert.ok(stats.every(row=>row.count===row.total));
  const collection=card.explorerCollection(['USA','BRA','COL','TUR','ARE','TR','XKX','XKK','ZZZ'],[],[],[],[]);
  assert.deepEqual(collection.codes,['USA','BRA','COL','TUR','ARE','XKK']);
  assert.deepEqual(collection.continents,['north-america','south-america','asia','europe']);
});

test('Milestones isolate people and guest, preserve unreadable data and clean up only the departing account',()=>{
  const {entries,goals,keys}=fixture();
  const first=goals.heritageSites[0][0];
  assert.equal(new Set(goals.heritageSites.map(site=>site[0])).size,goals.heritageSites.length);
  goals.updateMilestones('a',{goal:12});
  goals.updateMilestones('a',{site:first,selected:true});
  goals.updateMilestones('a',{site:first,selected:true});
  goals.updateMilestones(null,{goal:30});
  assert.deepEqual(goals.readMilestones('a'),{goal:12,sites:[first]});
  assert.deepEqual(goals.readMilestones('b'),{goal:null,sites:[]});
  for(const goal of [-3,0,401,2.5,NaN])assert.throws(()=>goals.updateMilestones('a',{goal}));
  assert.throws(()=>goals.updateMilestones('a',{site:'ZZZ',selected:true}));
  assert.equal(keys.clearDevicePassport('a'),true);
  assert.equal(entries.has(keys.milestonesKey('a')),false);
  assert.deepEqual(goals.readMilestones(null),{goal:30,sites:[]});
  entries.set(keys.milestonesKey('b'),'damaged');
  assert.throws(()=>goals.updateMilestones('b',{goal:5}));
  assert.equal(entries.get(keys.milestonesKey('b')),'damaged');
});
