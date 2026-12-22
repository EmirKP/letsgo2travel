import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const file = path => readFileSync('mobile/src/' + path, 'utf8');
const landmarks = JSON.parse(file('data/journeyLandmarks.json'));
const guides = JSON.parse(file('data/journeyGuides.json'));
const jsx = (type, props) => ({ type, props });
const imports = {
  'react/jsx-runtime': { jsx, jsxs: jsx }, react: { useMemo: fn => fn() },
  '../lib/i18n': { useI18n: () => ({ dateLocale: 'tr-TR' }) },
  '../lib/localeFormatting': { createAppDateFormatter: () => () => '' },
  '../lib/journeyStamps': {}, './Icon': {}, './journey-stamps.css': {},
};
const { outputText } = ts.transpileModule(file('components/JourneyStampCollection.tsx') + '\nexport { engravings };', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
});
const runtime = {};
vm.runInNewContext(outputText, { exports: runtime, require(id) {
  assert.ok(Object.hasOwn(imports, id), id);
  return imports[id];
} });
const { engravings, CitySeal, CountryEngraving } = runtime;
const pathFor = key => {
  const seal = CitySeal({ stamp: { city: key, key, date: '2026-12-21' } });
  return seal.type(seal.props).props.children[0].props.children.props.d;
};
const originals = new Set(engravings.map(([, , path]) => path));

test('All city seals stay unique and resolve every stored spelling, including names with a country suffix', () => {
  assert.ok(engravings.length >= 172);
  assert.equal(originals.size, engravings.length);
  const emblems = new Set();
  for (const [code, aliases, path] of engravings) {
    assert.match(path, /^M[MLHVCSQTAZmlhvcsqtaz\d.,\s-]+$/);
    for (const name of aliases.split('|')) {
      assert.equal(pathFor(name), path, name);
      assert.equal(pathFor(' ' + name.replaceAll(' ', '   ') + ', ' + code), path, name);
    }
    if (code && !emblems.has(code)) {
      emblems.add(code);
      assert.equal(CountryEngraving({ code }).props.children.props.d, path);
    }
  }
  assert.ok(emblems.size >= 96);
  assert.ok(!originals.has(pathFor('Unlisted village')));
  assert.equal(CountryEngraving({ code: 'ZZZ' }), null);
});

test('The ten arrival destinations and all first-run suggestions have dedicated seals', () => {
  const top = { BKK:'Bangkok', HKG:'Hong Kong', LHR:'Londra', MFM:'Macao', IST:'Stamboll', DXB:'Dubai', QCA:'Mekë', AYT:'Antalya', CDG:'Paris', KUL:'Kuala Lumpur' };
  const source = file('data/cityDestinations.ts').split('const arrivals2025 = [')[1].split('] as const')[0];
  assert.deepEqual(Array.from(source.matchAll(/'([A-Z]{3})'/g), match => match[1]), Object.keys(top));
  const home = Array.from(file('data/homeDestinations.ts').matchAll(/code: "[A-Z]{3}", name: \["([^"]+)", "([^"]+)"\]/g), m => m[1]);
  assert.ok(home.includes('Santorini'));
  for (const city of [...Object.values(top), ...home]) assert.ok(originals.has(pathFor(city)), city);
  assert.equal(pathFor('Nju-Jorku'), pathFor('New York'));
  assert.equal(pathFor('İzmir'), pathFor('Smyrna'));
  assert.equal(pathFor('Şanghay'), pathFor('上海'));
  assert.equal(pathFor('Singapur'), pathFor('Singapore'));
  assert.equal(pathFor('Sankt Petersburg'), pathFor('Санкт-Петербург'));
  assert.equal(pathFor('Selanik'), pathFor('Thessaloniki'));
});

// Static catalogue associations, never travel records or personal location history.
const guideCities = {
  Paris:'eiffel louvre q2981 q64436', Agra:'tajmahal', 'New York':'statueofliberty q9188',
  İstanbul:'ayasofya sultanahmet topkapi suleymaniye galata dolmabahce kizkulesi q176380 q28657490 q1818013 q322920',
  Rome:'colosseum q99309', Dubai:'burjkhalifa q62939 q20386392', Athens:'acropolis', Giza:'giza q130958',
  Pisa:'pisa', Barcelona:'sagradafamilia', Sydney:'sydneyopera q54495', Rio:'christredeemer',
  'Kuala Lumpur':'petronas', London:'bigben q160659 q83125', Berlin:'brandenburg', Toronto:'cntower',
  Beijing:'q125445', Tokyo:'skytree tokyotower', Washington:'q178114', Edirne:'q184534', Lisbon:'q215003',
  Djenné:'q683632', Casablanca:'q41346', Yangon:'q464535', Brussels:'atomium', Ankara:'q615404 q753230',
  Shanghai:'q223207', Seattle:'spaceneedle', Singapore:'q548679', 'Chichén Itzá':'chichenitza', Jakarta:'q145151',
  'Buenos Aires':'q831389', İzmir:'q3696052', Tikal:'q2185890', Stonehenge:'q39671', 'Vatican City':'q12512',
  Chicago:'q29294', Taipei:'q83101', 'São Paulo':'q82941', Mostar:'q188528', Jaipur:'q836531',
  Teotihuacán:'q29238', Belgrade:'q330385', 'St. Louis':'q2027162', Auckland:'q722125', Brasília:'q201720',
  Thessaloniki:'q550576', Tirana:'q177335', Samarra:'q593115', 'San Francisco':'q216865', Rabat:'q579331', Bucharest:'q755457',
};

test('Each offline guide belongs to a destination with its own seal', () => {
  const ids = Object.values(guideCities).flatMap(value => value.split(' ')).sort();
  assert.deepEqual(ids, Object.keys(guides).sort());
  assert.deepEqual(ids, landmarks.filter(row => row.rank === 1).map(row => row.id).sort());
  const paths = Object.keys(guideCities).map(pathFor);
  assert.equal(new Set(paths).size, paths.length);
  for (const path of paths) assert.ok(originals.has(path));
});

test('New passport seals have a corresponding landmark in the same country',()=>{
  const cities={Trabzon:['TR','q1419157'],Şanlıurfa:['TR','q214944'],Riyadh:['SA','q656743'],
    Reykjavík:['IS','q271466'],Doha:['QA','q1148353'],Muscat:['OM','q1548443'],Samarkand:['UZ','q1373583'],
    Hanoi:['VN','q1151254'],Saigon:['VN','q428129'],'Hạ Long':['VN','q190128'],'Abu Dhabi':['AE','q695604'],
    Sigiriya:['LK','q272153'],Kairouan:['TN','q1255269'],Mombasa:['KE','q379080'],Bogotá:['CO','q152073'],
    Köln:['DE','q4176'],Turin:['IT','q201902'],Granada:['ES','q47476'],Québec:['CA','q745964'],'Machu Picchu':['PE','q676203'],
    Bursa:['TR','q32339'],Konya:['TR','q902957'],Çanakkale:['TR','q8077503'],Üsküp:['MK','q1262367'],Sofya:['BG','q43282'],
    Berat:['AL','q2968550'],Kotor:['ME','q966429'],Valletta:['MT','q613619'],Lefkoşa:['CY','q1476251'],Yerevan:['AM','q1979112'],
    Kyiv:['UA','q732489'],Astana:['KZ','q804210'],Havana:['CU','q1352908'],Ulaanbaatar:['MN','q1348864'],Algiers:['DZ','q3056085'],
    Beyrut:['LB','q1942724'],Kathmandu:['NP','q889902'],'Kuwait City':['KW','q1335640'],Vientiane:['LA','q1059720'],Accra:['GH','q13848097']};
  for (const [city,[cc,id]] of Object.entries(cities)) {
    assert.ok(landmarks.some(row=>row.cc===cc && row.id===id),city);
    assert.ok(originals.has(pathFor(city)),city);
  }
});

test('Each additional map destination has a cluster of at least two high-priority places in the bundled map', () => {
  const groups = {
    Moscow:'q133274', Jerusalem:'q172077', Delhi:'q245347', 'Siem Reap':'q43473', Luxor:'q319841',
    Seoul:'q69134', 'Los Angeles':'q575901', 'Cape Town':'q213360', 'Saint Petersburg':'q215423', Milan:'q18068',
    Petra:'q1259626', Ephesus:'q744406', Medina:'q486080', Hiroshima:'q231140', Pamukkale:'q105893254',
    Mumbai:'q864862', Marrakech:'q258348', Lalibela:'q642979', 'Mexico City':'q928541', Abuja:'q1430127',
    Santiago:'q1542408', Canberra:'q1858105', Melbourne:'q260986', Vancouver:'q1032014', Manila:'q7339077', Pompeii:'q43332',
  };
  for (const [city, id] of Object.entries(groups)) {
    const centre = landmarks.find(row => row.id === id);
    assert.ok(centre, city);
    const neighbours = landmarks.filter(row => row.id !== id && row.cc === centre.cc && row.rank <= 2 &&
      Math.hypot(row.latitude - centre.latitude, (row.longitude - centre.longitude) * Math.cos(centre.latitude * Math.PI / 180)) < 0.15);
    assert.ok(neighbours.length > 0, city);
    assert.ok(originals.has(pathFor(city)), city);
  }
});
