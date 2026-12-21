import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, imports, globals = {}) {
  const source = ts.transpileModule(readFileSync('mobile/src/' + path, 'utf8'), {
    compilerOptions: {module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {exports, ...globals, require(id) {
    assert.ok(Object.hasOwn(imports,id), id);
    return imports[id];
  }});
  return exports;
}

test('Each catalogue city has an individual engraving, independent of the language of the stored stamp',()=>{
  const jsx = (type, props) => ({type, props});
  const {CitySeal, CountryEngraving} = load('components/JourneyStampCollection.tsx', {
    'react/jsx-runtime': {jsx, jsxs:jsx},
    'react': {useMemo: make=>make()},
    '../lib/i18n': {useI18n:()=>({dateLocale:'tr-TR'})},
    '../lib/localeFormatting': {createAppDateFormatter:()=>()=>''},
    '../lib/journeyStamps': {}, './Icon': {}, './journey-stamps.css': {},
  });
  const {BUDGET_CITY_LABELS} = load('data/budgetCityLabels.ts', {});
  const path = key => {
    const seal = CitySeal({stamp:{key,city:key,date:'2026-12-21'}});
    return seal.type(seal.props).props.children[0].props.children.props.d;
  };
  const cities = [
    ...Object.values(BUDGET_CITY_LABELS).map(labels=>Object.values(labels)),
    ['Tokyo','Tokio'], ['Bali'], ['İstanbul','Stamboll'], ['Antalya','Antalia'],
    ['Kapadokya','Capadocia','Cappadocia'], ['Sevilla','Seville','Sevilja'], ['Kyoto','Kioto'], ['Osaka'],
    ['Dubai'], ['Macau','Macao','Makao'], ['Bangkok'], ['Hong Kong'], ['Mekke','Mecca','Mekë'],
    ['Kuala Lumpur'], ['Kişinev','Chișinău','Chisinau, Moldova'],
  ];
  const paths = new Set();
  for(const [city,...aliases] of cities){
    const d = path(city);
    assert.ok(d.startsWith('M'), city);
    assert.ok(!paths.has(d), 'Reused design for '+city);
    paths.add(d);
    for(const name of aliases)assert.equal(path(name),d,name);
  }
  assert.equal(CountryEngraving({code:'MDA'}).props.children.props.d,path('Kişinev'));
  assert.equal(CountryEngraving({code:'TUR'}).props.children.props.d,path('İstanbul'));
  assert.equal(CountryEngraving({code:'ZZZ'}),null);
});

test('A mechanical stamp is silent without audio opt-in, and never vibrates or sounds while hidden or motion is reduced',()=>{
  let hidden=false, reduced=false, taps=0, beats=0;
  const context={
    state:'running',sampleRate:44100,
    createBuffer:(_,n)=>({getChannelData:()=>new Float32Array(n)}),
    createBufferSource:()=>({connect(){},start(){beats++}}),
  };
  const {strikeStamp,prepareStampSound}=load('lib/stampFeedback.ts',{
    './native':{impact:async()=>{taps++}},
  },{document:{get hidden(){return hidden}},window:{matchMedia:()=>({matches:reduced})}});
  assert.equal(prepareStampSound(null),null);
  strikeStamp(null);
  assert.deepEqual([taps,beats],[1,0]);
  reduced=true;
  strikeStamp(context);
  hidden=true; reduced=false;
  strikeStamp(context);
  assert.deepEqual([taps,beats],[1,0]);
  hidden=false;
  strikeStamp(context);
  assert.deepEqual([taps,beats],[2,1]);
  context.state='closed';
  strikeStamp(context);
  assert.deepEqual([taps,beats],[3,1]);
});

test('A sample passport can be stamped, revisited and skipped without any location, storage or network APIs',()=>{
  const jsx=(type,props)=>({type,props});
  const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):tree?.props?[tree,...nodes(tree.props.children)]:[];
  for(const locale of ['tr','en','sq','ro']){
    const slots=[];
    let index=0;
    const {ReleaseNotesSheet}=load('components/ReleaseNotesSheet.tsx',{
      react:{
        useRef:()=>({current:null}),
        useId:()=> 'release-heading',
        useState(initial){
          const at=index++;
          return [slots[at]??initial,value=>{slots[at]=value}];
        },
      },
      'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
      '../lib/config':{config:{appVersion:'1.4.4',buildNumber:'test'}},
      '../lib/i18n':{useI18n:()=>({locale,copy:(tr,en,sq)=>({tr,en,sq})[locale]})},
      './Sheet':{Sheet:'Sheet'},'./Icon':{Icon:'Icon'},'./CountryFlag':{CountryFlag:'CountryFlag'},
      './JourneyStampCollection':{CountryEngraving:'Engraving'},'./release-notes.css':{},
    });
    const sheet=ReleaseNotesSheet({open:true,onClose:()=>assert.fail('Practice must not dismiss the release')});
    const lesson=nodes(sheet).find(item=>typeof item.type==='function');
    const show=()=>{index=0;return nodes(lesson.type(lesson.props))};
    const buttons=group=>nodes(show().find(item=>item.props.className===group)).filter(item=>item.type==='button');
    const progress=()=>show().find(item=>item.props.role==='progressbar')?.props['aria-valuenow'];
    assert.equal(progress(),1);
    buttons('rn-buttons').at(-1).props.onClick();
    assert.equal(progress(),2);
    buttons('rn-places')[1].props.onClick();
    buttons('rn-buttons').at(-1).props.onClick();
    assert.equal(progress(),3);
    assert.equal(show().find(item=>item.type==='Engraving').props.code,'FRA');
    buttons('rn-buttons')[0].props.onClick();
    assert.equal(progress(),2);
    assert.equal(buttons('rn-places')[1].props['aria-pressed'],true);
    buttons('rn-track')[0].props.onClick();
    assert.equal(progress(),undefined);
    buttons('rn-start')[0].props.onClick();
    assert.equal(progress(),1);
  }
});
