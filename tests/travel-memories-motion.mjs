import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Reuse the same isolated hook lifecycle as the mobile chat tests.
const hooks = readFileSync('tests/event-community-api.mjs','utf8');
const { activityHooks, uiNodes } = vm.runInNewContext(
  hooks.slice(hooks.indexOf('function activityHooks('), hooks.indexOf('const uiText=')) + '\n({ activityHooks, uiNodes })',
);
const path = 'mobile/src/components/TravelMemories.tsx';
const source = ts.transpileModule(readFileSync(path, 'utf8'), {
  fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const pick = (tree, type) => uiNodes(tree).find(n => n.type?.name === type || n.type === type || n.props?.className === type);
const buttons = tree => uiNodes(tree).filter(n => n.type === 'button');

test('Private album distinguishes HEIC decode failures from storage errors and clears the warning after a retry',async()=>{
  const fileName='mobile/src/components/PrivateAlbum.tsx';
  const compiled=ts.transpileModule(readFileSync(fileName,'utf8'),{
    fileName,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  const host=activityHooks(), jsx=(type,props)=>({type,props}), exports={};
  const imports={
    react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
    '../lib/privateAlbum':{
      listPrivatePhotos:async()=>({items:[],more:false}),
      addPrivatePhoto:async(_owner,file)=>{if(file.failure)throw new Error(file.failure);},
    },
    '../lib/i18n':{useI18n:()=>({locale:'en'})},'./Icon':{},'./Sheet':{},
  };
  vm.runInNewContext('(function(require,exports){'+compiled+'})',{AbortController,Error})(id=>imports[id],exports);
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  host.start(exports.PrivateAlbum,{owner:'guest'});await tick();
  async function attempt(...files){
    pick(host.render(),'input').props.onChange({currentTarget:{files}});
    await tick();
    return uiNodes(host.render()).filter(node=>node.props?.role==='alert').map(node=>node.props.children.flat().join('')).join(' ');
  }
  assert.match(await attempt({failure:'heic'}),/HEIC.*JPEG/);
  const mixed=await attempt({failure:'heic'},{failure:'album-storage'},{});
  assert.match(mixed,/HEIC/);assert.match(mixed,/storage/);
  assert.doesNotMatch(await attempt({failure:'image'}),/HEIC/);
  assert.equal(await attempt({}),'');
  host.dispose();
});

test('The mobile explorer card describes verified country count without claiming travel to a particular region', () => {
  const profile = readFileSync('mobile/src/screens/ProfileScreen.tsx', 'utf8');
  const fn = profile.match(/function explorerLevel\(count: number\) \{[^}]+\}/)[0];
  const level = vm.runInNewContext(ts.transpile(fn) + '\nexplorerLevel');
  assert.deepEqual([0, 5, 9, 10, 24, 25].map(level),
    ['Yeni Kaşif', 'Rota Meraklısı', 'Rota Meraklısı', 'Deneyimli Kaşif', 'Deneyimli Kaşif', 'Dünya Gezgini']);
});

function fixture(){
  const listeners = new Map(), metrics = { dates: 0 };
  const host = activityHooks({commit(tree){
    const content = pick(tree, 'mt-credit');
    if (content) content.props.ref.current = { closest: selector => selector.includes('[aria-modal') ? metrics.active : null };
  }});
  const jsx = (type,props,key) => ({type,props,key});
  const years = [2026,2025].map(year => ({
    stats:{ year }, stamps:[], trips:[], walks:[],
    stops:Array.from({length:20},(_,i)=>({key:String(i),cityKey:i%2?'B':'A',city:i%2?'B':'A',date:'2025-11-09',name:'Stop '+i,
      image:i===1?undefined:{url:'fixture-'+i,credit:'test',license:'CC BY'}})),
  }));
  const language = {dateLocale:'en',locale:'en',copy:(_tr,en)=>en};
  const imports={
    react:{...host.react, useLayoutEffect:host.react.useEffect, lazy:()=>null},
    'react/jsx-runtime':{jsx,jsxs:jsx, Fragment:'fragment'},
    '../lib/i18n':{useI18n:()=>language},
    '../lib/localeFormatting':{formatAppDate(d){metrics.dates++;return d.toISOString();}},
    '../lib/mapJourneyStorage':{readMapJourneys:()=>({items:[]})},
    '../lib/travelMemories':{readMemories:()=>({years})},
    '../lib/memoryPassport':{passportSummary:()=>({codes:['FRA']}), memoryTotals:()=>({cities:0}),cityCollections:()=>['A','B'].map(key=>({key,name:key,count:10}))},
    '../data/countries':{},'../data/countryIso':{},'../lib/native':{},'./CountryFlag':{},'./CountrySeal':{},
    './Icon':{},'./JourneyStampCollection':{},'./PassportWorldMap':{},'./TravelStory':{},'./Sheet':{Sheet:'Sheet'},
    './PrivateAlbum':{PrivateAlbum:'PrivateAlbum'},
  };
  const exports={};
  vm.runInNewContext('(function(require,exports){'+source+'\nexports.testComponents={Year,Gallery,Walks,AlbumPhotos,Stop};})',{
    window:{addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type,fn)=>{if(listeners.get(type)===fn)listeners.delete(type);}},
  })(id=>{assert.ok(id in imports,id);return imports[id];},exports);
  return {host,metrics,listeners,years,open:()=>host.start(exports.default,{visited:['FRA']}),components:exports.testComponents};
}

test('Switching owner remounts private copies, guest and map views never inherit an account gallery',()=>{
  const {host,open}=fixture();
  const album=tree=>pick(tree,'PrivateAlbum');
  const guest=album(open());
  const first=album(host.render({ownerId:'owner-a'}));
  const second=album(host.render({ownerId:'owner-b'}));
  assert.deepEqual([guest.props.owner,first.props.owner,second.props.owner],[null,'owner-a','owner-b']);
  assert.ok(guest.key && first.key && second.key);
  assert.equal(new Set([guest.key,first.key,second.key]).size,3);
  const signedOut=host.render({ownerId:null});
  assert.equal(album(signedOut).key,guest.key);
  buttons(pick(signedOut,'mt-switch'))[1].props.onClick();
  assert.equal(album(host.render()),undefined);
  host.dispose();
});

test('Album selection, completed day and load limit survive a map visit and reset on a different year',()=>{
  const {host,open}=fixture();
  let tree=open();
  const year=()=>pick(tree,'Year').props;
  year().onCity('B'); year().onDay(3); year().onMore();
  tree=host.render();
  buttons(pick(tree,'mt-switch'))[1].props.onClick();
  tree=host.render();assert.ok(pick(tree,'World'));
  buttons(pick(tree,'mt-switch'))[0].props.onClick();
  tree=host.render();
  assert.deepEqual([year().city,year().dayIndex,year().limit],['B',3,16]);
  pick(tree,'select').props.onChange({target:{value:'2025'}});
  tree=host.render();
  assert.deepEqual([year().city,year().dayIndex,year().limit,year().data.stats.year],['',0,8,2025]);
  host.dispose();
});

test('Viewer keeps gallery elements stable, excludes stops with no image and returns to the same list',()=>{
  const {host,components,years}=fixture();
  let tree=host.start(components.Gallery,{stops:years[0].stops,limit:16});
  const cards=pick(tree,'mt-gallery').props.children;
  cards[8].props.open();tree=host.render();
  const viewer=pick(tree,'AlbumPhotos').props;
  assert.equal(viewer.initial,'8');
  assert.equal(viewer.stops.length,19);
  assert.ok(viewer.stops.every(stop=>stop.image));
  assert.equal(pick(tree,'mt-gallery').props.children,cards);
  viewer.close();
  assert.equal(pick(host.render(),'mt-gallery').props.children,cards);
  host.dispose();
});

test('Viewer arrows wrap within this album only and are released on close',()=>{
  const {host,components,listeners,metrics,years}=fixture();
  const stops=years[0].stops.filter(stop=>stop.image);
  host.start(components.AlbumPhotos,{stops,initial:'0'});
  const selected=()=>pick(host.render(),'img').props.src;
  const key=(key,extra={})=>listeners.get('keydown')({key,preventDefault(){},...extra});
  metrics.active=false;key('ArrowRight');assert.equal(selected(),'fixture-0');
  metrics.active=true;key('ArrowRight',{altKey:true});assert.equal(selected(),'fixture-0');
  key('ArrowLeft');assert.equal(selected(),'fixture-19');
  key('ArrowRight');key('ArrowRight');assert.equal(selected(),'fixture-2');
  host.dispose();
  assert.equal(listeners.size,0);
});

test('Previously formatted walk options are reused on unrelated renders',()=>{
  const {host,components,metrics}=fixture();
  const props={walks:Array.from({length:40},(_,i)=>({journeyId:'only',date:'2025-11-09',city:'Roma',day:i+1})),journeys:[{id:'only'}],index:0};
  const tree=host.start(components.Walks,props);
  assert.equal(pick(tree,'button').props['aria-haspopup'],'dialog');
  assert.equal(metrics.dates,40);
  host.render({index:1});host.render({index:3});
  assert.equal(metrics.dates,40);
  host.dispose();
});
