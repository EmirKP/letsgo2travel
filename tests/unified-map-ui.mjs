import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const require = createRequire(import.meta.url);
require('ts-node').register({ transpileOnly:true,compilerOptions:{module:'CommonJS',moduleResolution:'node'} });
const placesModel = require('../lib/travel-assistant/places.ts');
const localeHelpers = realLocaleModule('../lib/locale');
await Promise.all(['sq', 'ro'].map(locale => localeHelpers.loadLocaleMessages(locale)));
const plain = value => JSON.parse(JSON.stringify(value));
const jsx = (type, props, key) => ({type,props,key});
const nodes = value => Array.isArray(value) ? value.flatMap(nodes) : !value || typeof value !== 'object' || (value.type==='Sheet'&&!value.props.open) ? [] : [value,...nodes(value.props?.children)];
const text = value => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : typeof value==='string'||typeof value==='number' ? String(value) : '';
const deferred = () => { let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; };
const poi = (id=1,name=`Place ${id}`,extra={}) => ({id:`node/${id}`,name,category:'museum',latitude:41.012+id/10000,longitude:28.98,description:null,hours:null,free:null,accessible:null,website:null,representedCountry:null,sourceUrl:`https://www.openstreetmap.org/node/${id}`,fetchedAt:'2026-10-27T00:00:00.000Z',...extra});
const area = (id,name,latitude=38.72,longitude=-9.14) => ({osmId:`relation/${id}`,name,address:`${name}, country`,kind:'area',latitude,longitude,sourceUrl:`https://www.openstreetmap.org/relation/${id}`});
const route = (mode='walking') => ({mode,distanceMeters:1200,durationSeconds:900,coordinates:[[28.98,41.01],[28.99,41.02]],steps:[{instruction:'Continue ahead',distanceMeters:1200,durationSeconds:900}],sourceUrl:'https://routing.openstreetmap.de',attribution:'OSRM'});
function load(file,imports,globals={}) {
  const source=ts.transpileModule(readFileSync(new URL(`../${file}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const out={exports:{}};vm.runInNewContext(`(function(require,module,exports){${source}\n})`,{Error,Date,URL,AbortController,...globals})(name=>{
    if(name.endsWith('.css'))return{};const localeModule=realLocaleModule(name);if(localeModule)return localeModule;assert.ok(Object.hasOwn(imports,name),`Missing ${file}: ${name}`);return imports[name];
  },out,out.exports);return out.exports;
}
function host() {
  const slots=[];let cursor=0,effects=[],dirty=false;
  const differs=(a,b)=>!a||!b||a.length!==b.length||a.some((value,index)=>!Object.is(value,b[index]));
  const memo=(factory,deps)=>{const at=cursor++;if(!slots[at]||differs(slots[at].deps,deps))slots[at]={value:factory(),deps};return slots[at].value;};
  const react={
    useState(initial){const at=cursor++;slots[at]??={value:typeof initial==='function'?initial():initial};return[slots[at].value,value=>{const next=typeof value==='function'?value(slots[at].value):value;if(next!==slots[at].value){slots[at].value=next;dirty=true;}}];},
    useRef(initial){const at=cursor++;slots[at]??={current:initial};return slots[at];},
    useMemo:memo,useCallback:(callback,deps)=>memo(()=>callback,deps),
    useEffect(effect,deps){const at=cursor++,old=slots[at];if(differs(old?.deps,deps)){slots[at]={deps};effects.push(()=>{old?.cleanup?.();slots[at].cleanup=effect();});}},
    lazy:loader=>String(loader).match(/\.\/(\w+MapCanvas)/)?.[1],Suspense:'Suspense',
  };
  return {react,render(fn){for(let pass=0;pass<20;pass++){cursor=0;effects=[];dirty=false;const tree=fn();effects.forEach(effect=>effect());if(!dirty)return tree;}throw Error('Unstable unified map');},dispose(){slots.forEach(slot=>slot?.cleanup?.());}};
}
function fixture(initialOwner=null,initialProps={},locale='en',context={}) {
  const storage=new Map(),window=new EventTarget();let ids=0,currentHost=host(),ownerId=initialOwner,tree,props={destinationCountry:'TR',...initialProps};
  const reads=new Map();
  const localStorage={getItem:key=>{reads.set(key,(reads.get(key)||0)+1);return storage.get(key)??null;},setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  window.localStorage=localStorage;
  window.document=new EventTarget();
  class CustomEvent extends Event { constructor(name,options={}){super(name);this.detail=options.detail;} }
  const globals={window,localStorage,Event,CustomEvent};
  const id={createId:()=>`00000000-0000-4000-8000-${String(++ids).padStart(12,'0')}`};
  const collections=load('mobile/src/lib/accountCollections.ts',{'./id':id},globals);
  const saved=load('mobile/src/lib/savedPlaces.ts',{'./accountCollections':collections,'../../../lib/travel-assistant/places':placesModel},globals);
  const pins=load('mobile/src/lib/personalMapPins.ts',{'./id':id},globals);
  const calls={find:[],areas:[],routes:[],providerSaves:[],providerDays:[],privateDays:[],bounds:[],gps:0,watches:[],clearedWatches:[]};
  calls.distance=0;
  const mapPlaces={...placesModel,distanceKm:(a,b)=>{calls.distance++;return placesModel.distanceKm(a,b);}};
  const asyncCall=(list,fields)=>{const waiting=deferred();list.push({...fields,...waiting});return waiting.promise;};
  const localize=lang=>(tr,en,sq)=>localeHelpers.translateCopy(lang,tr,en,sq);
  let copy=localize(locale);
  const deviceNavigator={onLine:true,geolocation:{watchPosition(success,failure,options){if(context.throwWatch)throw Error('Watch unavailable');const id=++calls.gps;calls.watches.push({id,success,failure,options});return id;},clearWatch(id){calls.clearedWatches.push(id);}}};
  const react=Object.fromEntries(['useState','useMemo','useCallback','useEffect','useRef','lazy'].map(name=>[name,(...args)=>currentHost.react[name](...args)]));react.Suspense='Suspense';
  react.useLayoutEffect=react.useEffect;
  const appListeners=new Set();
  const visibility=load('mobile/src/lib/journeyVisibility.ts',{react,'./capacitor':{
    async addPluginListener(_plugin,event,fn){
      assert.equal(event,'appStateChange');
      appListeners.add(fn);
      return {async remove(){appListeners.delete(fn);}};
    },
  }},{window,document:window.document});
  const component=load('mobile/src/components/TravelMap.tsx',{
    react,'react/jsx-runtime':{jsx,jsxs:jsx},'../../../lib/travel-assistant/places':mapPlaces,
    '../lib/i18n':{useI18n:()=>({copy,locale})},'../lib/travelAreas':{TRAVEL_CENTRES:context.centres||[{name:'Istanbul',country:'TR',latitude:41.01,longitude:28.98}]},
    '../lib/deviceArea':{countryMapBounds:country=>{calls.bounds.push(country);return context.countryBounds?context.countryBounds(country):Promise.resolve(null);}},
    '../lib/native':{openExternal:async()=>true},
    '../lib/capacitor':{isNativePlatform:()=>Boolean(context.platform),nativePlatform:()=>context.platform||'web'},
    '../lib/journeyVisibility':visibility,
    '../lib/savedPlaces':{...saved,saveTravelPlace:(place,owner)=>{calls.providerSaves.push({place,owner});return saved.saveTravelPlace(place,owner);},setTravelDayStop:(id,inDay,owner)=>{calls.providerDays.push({id,inDay,owner});return saved.setTravelDayStop(id,inDay,owner);}},
    '../lib/personalMapPins':{...pins,updatePersonalMapPin:(id,patch,owner)=>{calls.privateDays.push({id,patch,owner});return pins.updatePersonalMapPin(id,patch,owner);}},
    '../lib/travelMapClient':{findMapPlaces:(center,category,query,signal)=>asyncCall(calls.find,{center,category,query,signal}),searchMapAreas:(query,center,locale,signal)=>asyncCall(calls.areas,{query,center,locale,signal}),getMapDirections:(origin,destination,mode,locale,signal)=>asyncCall(calls.routes,{origin,destination,mode,locale,signal})},
    '../lib/activeTripContext':{useActiveTripContext:()=>context.activeTrip||null},'../lib/mapJourneyClient':{knownJourneyArea:context.knownArea||(()=>null)},
    './Sheet':{Sheet:'Sheet'},'./Icon':{Icon:'Icon'},'./TravelMapLibrary':{TravelMapLibrary:'TravelMapLibrary'},'./TravelMapDownloads':{TravelMapDownloads:'TravelMapDownloads'},'./TravelMapEmbassies':{TravelMapEmbassies:'TravelMapEmbassies'},
  },{...globals,navigator:deviceNavigator,requestAnimationFrame:fn=>fn()});
  const app={
    calls,saved,pins,storage,reads,
    unrelatedChange(){window.dispatchEvent(new Event('l2t:storage-change'));app.render();},
    render(nextOwner=ownerId,nextProps={}){if(nextOwner!==ownerId){currentHost.dispose();currentHost=host();ownerId=nextOwner;}props={...props,...nextProps};tree=currentHost.render(()=>component.TravelMap({ownerId,...props}));return tree;},
    async flush(){for(let n=0;n<2;n++){await new Promise(resolve=>setImmediate(resolve));app.render();}return tree;},
    click(label){const button=nodes(tree).find(node=>node.type==='button'&&(text(node).trim()===label||node.props['aria-label']===label));assert.ok(button,label);assert.ok(!button.props.disabled,`${label} disabled`);button.props.onClick();app.render();},
    search(value){const input=nodes(tree).find(node=>node.type==='input'&&node.props.type==='search');input.props.onChange({target:{value}});app.render();nodes(tree).find(node=>node.type==='form'&&node.props.role==='search').props.onSubmit({preventDefault(){}});app.render();},
    network(value){deviceNavigator.onLine=value;window.dispatchEvent(new Event(value?'online':'offline'));app.render();},
    language(value){locale=value;copy=localize(locale);app.render();},
    resume(value,event='visibilitychange',hidden=false){
      deviceNavigator.onLine=value;window.document.hidden=hidden;window.document.visibilityState=hidden?'hidden':'visible';
      (event==='pageshow'?window:window.document).dispatchEvent(new Event(event));app.render();
    },
    active(isActive,online=deviceNavigator.onLine){deviceNavigator.onLine=online;appListeners.forEach(fn=>fn({isActive}));app.render();},
    get map(){const map=nodes(tree).find(node=>['NativeTravelMapCanvas','AppleTravelMapCanvas','UnifiedMapCanvas'].includes(node.type));assert.ok(map,'Map canvas is visible');return map;},
    get tree(){return tree;},dispose(){currentHost.dispose();},
  };app.render();return app;
}

test('The complete nearby recommendation panel stays absent in all locales while map, saved places and downloads remain accessible',()=>{
  const removedLabels=['Yakınımda ne yapabilirim?','What can I do nearby?','Çfarë mund të bëj afër?','Şimdi ne yapabilirim?','What can I do now?','Çfarë mund të bëj tani?','My budget','My mood today','Bütçem','Bugünkü modum'];
  for(const locale of ['tr','en','sq','ro']){
    // A stale JavaScript caller cannot restore the removed panel through its former slot.
    const recommendations={type:'section',props:{className:'now-intro',children:'Stale nearby recommendation controls'}};
    const app=fixture(null,{nearbyIdeas:recommendations},locale);
    const assertPanelAbsent=()=>{
      assert.equal(nodes(app.tree).some(node=>node===recommendations),false,`${locale}: the entire obsolete panel is not rendered`);
      assert.equal(nodes(app.tree).some(node=>/^(?:um-nearby-ideas|now-(?:intro|choices|city-choice|locate-button|results|weather|recommendations))$/.test(node.props?.className||'')),false);
      assert.equal(nodes(app.tree).some(node=>removedLabels.includes(text(node).trim())),false);
    };
    assertPanelAbsent();
    assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);assert.equal(app.calls.areas.length,0);
    assert.ok(app.map,'The map stays available without the removed recommendation panel');
    for(const section of ['saved','offline']){
      nodes(app.tree).find(node=>node.type==='button'&&node.key===section).props.onClick();app.render();
      assertPanelAbsent();
      assert.ok(nodes(app.tree).some(node=>node.type===(section==='saved'?'TravelMapLibrary':'TravelMapDownloads')),`${section} keeps its dedicated content`);
      nodes(app.tree).find(node=>node.type==='button'&&node.key==='map').props.onClick();app.render();
      assertPanelAbsent();assert.ok(app.map);
      assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);
    }
    app.dispose();
  }
});

test('Legacy nearby deep links open the real map without restoring recommendations and preserve explicit GPS controls',()=>{
  for(const locale of ['tr','en','sq','ro']){
    const recommendations={type:'section',props:{children:'Nearby recommendation controls'}};
    const app=fixture(null,{initialSection:'nearby',nearbyIdeas:recommendations},locale);
    assert.equal(nodes(app.tree).some(node=>node===recommendations),false,`${locale}: legacy links cannot restore recommendations`);
    assert.ok(app.map);assert.equal(app.calls.gps,0);
    const locate=nodes(app.tree).find(node=>node.type==='button'&&node.props.className==='um-locate');
    assert.ok(locate,`${locale}: the map retains its own labeled location control`);assert.ok(locate.props['aria-label']);
    app.click(locate.props['aria-label']);assert.equal(app.calls.gps,1,'Only the explicit map location action starts GPS');
    app.dispose();assert.equal(app.calls.clearedWatches.length,1,'Leaving the map still stops the GPS watcher');
  }
});

test('Map markers and list use the same provider IDs; selecting a POI saves its actual snapshot and day membership',async()=>{
  const app=fixture('account-a');assert.equal(app.calls.gps,0);app.click('Search this area');
  app.calls.find[0].resolve({places:[poi(1),poi(2)],limited:false});await app.flush();
  assert.deepEqual(plain(app.map.props.places.map(place=>place.id)),['node/1','node/2']);
  app.click('List');const rows=nodes(app.tree).find(node=>node.props?.className==='um-results-list').props.children;
  assert.deepEqual(plain(rows.map(row=>row.key)),['node/1','node/2']);rows[0].props.onClick();app.render();app.click('Save');
  assert.equal(app.saved.readSavedPlaces('account-a').items[0].place.sourceUrl,'https://www.openstreetmap.org/node/1');
  app.click('Add to my route');assert.deepEqual(plain(app.saved.readSavedPlaces('account-a').dayIds),['node/1']);
  assert.equal(app.calls.providerDays[0].owner,'account-a');app.dispose();
});

test('Manual map pins remain private and adding them to the day never enters provider save/account operations',()=>{
  const app=fixture('account-a');app.click('Add pin');app.map.props.onPoint({latitude:41.014,longitude:28.979},'Meeting point');app.render();app.click('Save pin');
  const pin=app.pins.readPersonalMapPins('account-a').items[0];assert.match(pin.id,/^personal\//);assert.match(text(app.tree),/PERSONAL PIN/);
  app.click('Mark for trip');assert.equal(app.pins.readPersonalMapPins('account-a').items[0].inDay,true);
  assert.equal(app.calls.providerSaves.length,0);assert.equal(app.calls.providerDays.length,0);assert.equal(app.saved.readSavedPlaces('account-a').items.length,0);
  nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();const library=nodes(app.tree).find(node=>node.type==='TravelMapLibrary');assert.equal(library.props.ownerId,'account-a');
  library.props.onSelectPlace(app.pins.personalPinPlace(pin));app.render();assert.equal(app.map.props.selectedId,pin.id);app.dispose();
});

test('Global city results appear before a pending POI search resolves, and the selected city rejects stale old-area results',async()=>{
  const app=fixture();app.search('Lisbon');assert.equal(app.calls.find.length,1);assert.equal(app.calls.areas.length,1);
  app.calls.areas[0].resolve([area(12,'Lisbon')]);await app.flush();
  const city=nodes(app.tree).find(node=>node.type==='button'&&text(node).includes('LisbonLisbon, country'));assert.ok(city,'City remains selectable while POIs are still pending');
  city.props.onClick();app.render();assert.equal(app.calls.find[0].signal.aborted,true);assert.equal(app.map.props.center.latitude,38.72);
  app.calls.find[0].resolve({places:[poi(99,'Stale Istanbul')],limited:false});app.calls.find[1].resolve({places:[poi(5,'Lisbon museum',{latitude:38.721,longitude:-9.14})],limited:false});await app.flush();
  assert.deepEqual(plain(app.map.props.places.map(place=>place.name)),['Lisbon museum']);assert.equal(app.map.props.center.latitude,38.72);app.dispose();
});

test('A place chosen from global search keeps the previous map point as its route start',async()=>{
  const app=fixture(),origin={latitude:41.02,longitude:29.01};app.map.props.onMove(origin);app.render();
  app.search('Museum');const destination={...area(18,'Found museum',41.03,29.02),kind:'place',category:'museum'};
  app.calls.areas[0].resolve([destination]);await app.flush();
  nodes(app.tree).find(node=>node.type==='button'&&text(node).includes('Found museumFound museum, country')).props.onClick();app.render();
  assert.equal(app.calls.find[0].signal.aborted,true);
  app.click('Show directions');assert.deepEqual(plain(app.calls.routes[0].origin),origin);
  assert.equal(app.calls.routes[0].destination.id,'relation/18');assert.equal(app.calls.routes[0].destination.latitude,41.03);assert.equal(app.calls.routes[0].destination.longitude,29.02);
  app.dispose();
});

test('Apple city selection moves to its real coordinates, retains attribution and never saves an area as a POI',async()=>{
  const app=fixture();app.search('Paris');
  const city={id:'apple-area/48.85,2.35',source:'apple',kind:'area',name:'Paris',address:'France',latitude:48.85,longitude:2.35,sourceUrl:'https://maps.apple.com/place?coordinate=48.85,2.35'};
  app.calls.areas[0].resolve([city]);await app.flush();
  const result=nodes(app.tree).find(node=>node.type==='button'&&node.key===city.id);assert.ok(result);assert.match(text(result),/Apple Maps/);
  result.props.onClick();app.render();assert.equal(app.map.props.center.latitude,48.85);assert.equal(app.map.props.center.longitude,2.35);
  assert.match(text(app.tree),/Apple Maps/);assert.equal(app.calls.providerSaves.length,0);assert.equal(app.map.props.selectedId,undefined);app.dispose();
});

test('An open downloads tab follows missed network changes on return without requesting a location or places',()=>{
  const app=fixture(null,{initialSection:'offline'});
  const online=()=>nodes(app.tree).find(n=>n.type==='TravelMapDownloads').props.online;
  app.network(false);assert.equal(online(),false);
  app.resume(true,'visibilitychange',true);assert.equal(online(),false);
  app.resume(true);assert.equal(online(),true);
  app.resume(false,'pageshow');assert.equal(online(),false);
  assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);assert.equal(app.calls.areas.length,0);
  app.dispose();
});

test('Apple POI selection preserves its provider ID and source through save, offline reopening and route actions',async()=>{
  const app=fixture('account-a');app.search('Louvre');
  const museum={id:'apple/I_LOUVRE',source:'apple',kind:'place',category:'museum',name:'Louvre',address:'Paris',latitude:48.86,longitude:2.34,sourceUrl:'https://maps.apple.com/place?place-id=I_LOUVRE'};
  app.calls.areas[0].resolve([museum]);await app.flush();nodes(app.tree).find(node=>node.type==='button'&&node.key===museum.id).props.onClick();app.render();
  assert.equal(app.map.props.selectedId,museum.id);app.click('Save');app.click('Add to my route');app.click('Show directions');
  assert.equal(app.calls.routes[0].destination.id,museum.id);assert.equal(app.saved.readSavedPlaces('account-a').items[0].place.sourceUrl,museum.sourceUrl);
  app.network(false);nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();
  nodes(app.tree).find(node=>node.type==='TravelMapLibrary').props.onSelectPlace(app.saved.readSavedPlaces('account-a').items[0].place);app.render();
  assert.equal(app.map.props.selectedId,museum.id);assert.match(text(app.tree),/Apple Maps/);app.dispose();
});

test('Opening a saved library or downloaded map cancels an earlier search before it can replace that view',async()=>{
  const app=fixture();app.click('Search this area');
  nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();
  assert.equal(app.calls.find[0].signal.aborted,true,'Entering saved places must stop the search');
  app.calls.find[0].resolve({places:[poi(99,'Late live place')],limited:true});await app.flush();
  assert.ok(nodes(app.tree).some(node=>node.type==='TravelMapLibrary'),'A completed old search cannot pull the user out of Saved');
  nodes(app.tree).find(node=>node.type==='button'&&node.key==='map').props.onClick();app.render();app.click('List');app.search('');
  nodes(app.tree).find(node=>node.type==='button'&&node.key==='offline').props.onClick();app.render();
  const pack={id:'paris',name:'Paris offline',center:{latitude:48.86,longitude:2.35},bounds:{south:48.84,north:48.88,west:2.32,east:2.38},places:[]};
  nodes(app.tree).find(node=>node.type==='TravelMapDownloads').props.onOpenPack(pack);app.render();
  app.calls.find[1].resolve({places:[poi(98,'Late search over download')],limited:false});await app.flush();
  assert.equal(app.map.props.pack.id,'paris');assert.deepEqual(plain(app.map.props.center),pack.center);
  assert.equal(app.map.props.places.length,0);assert.doesNotMatch(text(app.tree),/limited results/);app.dispose();
});

test('A saved-place selection wins over a pending search and directions reveal the route map from list view',async()=>{
  const app=fixture(),savedPlace=poi(7,'Saved museum');app.saved.saveTravelPlace(savedPlace,null);app.render();
  app.click('Search this area');nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();
  nodes(app.tree).find(node=>node.type==='TravelMapLibrary').props.onSelectPlace(savedPlace);app.render();
  app.calls.find[0].resolve({places:[poi(99,'Late place')],limited:false});await app.flush();
  assert.equal(app.map.props.selectedId,savedPlace.id);assert.deepEqual(plain(app.map.props.center),{latitude:savedPlace.latitude,longitude:savedPlace.longitude});
  app.click('List');app.click('Show directions');assert.ok(app.map,'Directions should switch the result view to the route map');
  assert.equal(app.calls.routes[0].destination.id,savedPlace.id);app.dispose();
});

test('An offline direction request from Saved reveals the actual place and a visible explanation without a route request',()=>{
  const app=fixture(),savedPlace=poi(7,'Saved museum');app.saved.saveTravelPlace(savedPlace,null);app.render();app.network(false);
  nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();
  nodes(app.tree).find(node=>node.type==='TravelMapLibrary').props.onDirections(savedPlace);app.render();
  assert.equal(app.map.props.selectedId,savedPlace.id);assert.match(text(app.tree),/New directions need internet/);
  assert.deepEqual(plain(app.map.props.center),{latitude:savedPlace.latitude,longitude:savedPlace.longitude});
  assert.equal(app.calls.routes.length,0);assert.equal(app.calls.gps,0);app.dispose();
});

test('Directions to a saved place outside the open download keep the boundary recovery visible instead of drawing against the wrong region',()=>{
  for(const online of [true,false])for(const oldFormat of [false,true]){
    const app=fixture(),savedPlace=poi(7,'Istanbul saved museum');
    nodes(app.tree).find(node=>node.type==='button'&&node.key==='offline').props.onClick();app.render();
    const downloads=nodes(app.tree).find(node=>node.type==='TravelMapDownloads');
    const pack={id:'paris',name:'Paris offline',center:{latitude:48.86,longitude:2.35},bounds:{south:48.84,north:48.88,west:2.32,east:2.38},places:[]};
    (oldFormat?downloads.props.onOpenLegacy:downloads.props.onOpenPack)(pack);app.render();
    app.network(online);nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();
    nodes(app.tree).find(node=>node.type==='TravelMapLibrary').props.onDirections(savedPlace);app.render();
    assert.equal(nodes(app.tree).some(node=>node.type==='UnifiedMapCanvas'),false,'An outside destination must not be rendered against the current download bounds');
    assert.match(text(app.tree),/outside the open download/);
    assert.equal(app.calls.routes.length,0,'Choose the appropriate region before asking for directions');
    app.click('Open downloaded regions');assert.ok(nodes(app.tree).some(node=>node.type==='TravelMapDownloads'));
    assert.equal(app.calls.gps,0);app.dispose();
  }
});

test('A selected POI preserves the previous map centre as route origin and a late old route cannot overwrite another selection',async()=>{
  const app=fixture();const origin={latitude:41.02,longitude:29.01};app.map.props.onMove(origin);app.render();app.map.props.onSelect(poi(1));app.render();
  app.click('Show directions');assert.deepEqual(plain(app.calls.routes[0].origin),origin);assert.equal(app.calls.routes[0].destination.id,'node/1');
  app.map.props.onSelect(poi(2));app.render();assert.equal(app.calls.routes[0].signal.aborted,true);
  app.calls.routes[0].resolve(route());await app.flush();assert.equal(app.map.props.selectedId,'node/2');assert.equal(app.map.props.route,undefined);assert.doesNotMatch(text(app.tree),/Walking route/);app.dispose();
});

test('Choosing a new city cancels old directions before a late route can draw over the new region',async()=>{
  const app=fixture();app.map.props.onSelect(poi());app.render();app.click('Show directions');app.search('Lisbon');
  app.calls.areas[0].resolve([area(12,'Lisbon')]);await app.flush();
  nodes(app.tree).find(node=>node.type==='button'&&text(node).includes('LisbonLisbon, country')).props.onClick();app.render();
  assert.equal(app.calls.routes[0].signal.aborted,true,'Selecting another region must invalidate old directions');
  app.calls.routes[0].resolve(route());app.calls.find.at(-1).resolve({places:[],limited:false});await app.flush();assert.equal(app.map.props.route,undefined);app.dispose();
});

test('The real owner-keyed integration remounts map drafts and late requests before displaying another account',async()=>{
  const integration=readFileSync(new URL('../mobile/src/components/TravelAssistant.tsx',import.meta.url),'utf8');
  assert.match(integration,/<TravelMap\s+key=\{ownerId\s*\|\|\s*['"]guest['"]\}/,'TravelAssistant must own the account boundary');
  const app=fixture('account-a');app.pins.savePersonalMapPin({latitude:41.012,longitude:28.98},'Private A','account-a');app.render();
  app.map.props.onSelect(poi(1,'Private selected A'));app.render();app.click('Show directions');app.click('Search this area');
  app.render('account-b');assert.equal(app.calls.routes[0].signal.aborted,true);assert.equal(app.calls.find[0].signal.aborted,true);
  assert.equal(app.map.props.selectedId,undefined);assert.equal(app.map.props.places.length,0);assert.doesNotMatch(text(app.tree),/Private A|Private selected A/);
  app.calls.routes[0].resolve(route());app.calls.find[0].resolve({places:[poi(99,'Old account result')],limited:false});await app.flush();
  assert.equal(app.map.props.places.length,0);assert.equal(app.pins.readPersonalMapPins('account-a').items[0].name,'Private A');assert.equal(app.pins.readPersonalMapPins('account-b').items.length,0);app.dispose();
});

test('GPS starts only on My location, passes real fixes to the canvas, and later fixes preserve a manually panned area',()=>{
  const app=fixture();assert.equal(app.calls.gps,0);app.render();assert.equal(app.calls.gps,0);
  app.click('My location');assert.equal(app.calls.gps,1);const watch=app.calls.watches[0];
  assert.equal(watch.options.enableHighAccuracy,true);assert.equal(watch.options.timeout,15000);
  const first={latitude:41.025,longitude:28.995};watch.success({coords:first});app.render();
  assert.deepEqual(plain(app.map.props.location),first);assert.deepEqual(plain(app.map.props.center),first);
  assert.match(text(app.tree),/Location is shown live/);
  const focus=app.map.props.focusRequest,pan={latitude:41.04,longitude:29.02};app.map.props.onMove(pan);app.render();
  const second={latitude:41.026,longitude:28.997};watch.success({coords:second});app.render();
  assert.deepEqual(plain(app.map.props.location),second);assert.deepEqual(plain(app.map.props.center),first);
  assert.equal(app.map.props.focusRequest,focus,'A moving blue point must not force a new map focus after the first fix');
  app.click('Search this area');assert.deepEqual(plain(app.calls.find[0].center),pan,'The manually panned search area survives a later GPS fix');
  app.click('My location');assert.deepEqual(plain(app.map.props.center),second,'An explicit recenter uses the latest fix');app.dispose();
  assert.deepEqual(app.calls.clearedWatches,[watch.id]);
});

test('Stopping GPS clears its watch and ignores late success or denial callbacks from the stopped watcher',()=>{
  const app=fixture();app.click('My location');const watch=app.calls.watches[0],first={latitude:41.025,longitude:28.995};
  watch.success({coords:first});app.render();app.click('Stop');
  assert.deepEqual(app.calls.clearedWatches,[watch.id]);assert.doesNotMatch(text(app.tree),/Location is shown live/);
  const center=plain(app.map.props.center),stoppedLocation=plain(app.map.props.location),focus=app.map.props.focusRequest;
  watch.success({coords:{latitude:51.5,longitude:-0.1}});watch.failure({code:1});app.render();
  assert.deepEqual(plain(app.map.props.location),stoppedLocation);assert.deepEqual(plain(app.map.props.center),center);
  assert.equal(app.map.props.focusRequest,focus);assert.doesNotMatch(text(app.tree),/permission was not granted/);
  app.click('My location');assert.equal(app.calls.gps,2,'Tracking can be deliberately restarted after Stop');app.dispose();
  assert.deepEqual(app.calls.clearedWatches,[watch.id,app.calls.watches[1].id]);
});

test('Map GPS stops immediately on native pause, ignores late results and only restarts after an explicit tap',()=>{
  const app=fixture(null,{},'en',{platform:'ios'});
  app.click('My location');
  const watch=app.calls.watches[0];
  watch.success({coords:{latitude:41.02,longitude:29.01}});app.render();
  const center=plain(app.map.props.center),focus=app.map.props.focusRequest;
  app.active(false);
  assert.deepEqual(app.calls.clearedWatches,[watch.id]);
  watch.success({coords:{latitude:40.01,longitude:18.02}});
  app.resume(true,'pageshow');app.active(true);
  assert.equal(app.map.props.location,null);
  assert.equal(app.calls.gps,1);assert.deepEqual(plain(app.map.props.center),center);
  assert.equal(app.map.props.focusRequest,focus);
  app.click('My location');
  app.resume(true,'visibilitychange',true);app.resume(true);
  assert.deepEqual(app.calls.clearedWatches,[watch.id,app.calls.watches[1].id]);
  assert.equal(app.calls.gps,2);
  app.dispose();
});

for(const tab of ['Saved','Downloads'])test('Map return stops invisible GPS on '+tab+' and rejects the late first fix',()=>{
  const app=fixture();
  app.click('My location');const first=app.calls.watches[0],center=plain(app.map.props.center);
  app.click(tab);
  assert.deepEqual(app.calls.clearedWatches,[first.id]);
  first.success({coords:{latitude:51.51,longitude:-0.11}});first.failure({code:1});app.render();
  app.click('Explore');assert.deepEqual(plain(app.map.props.center),center);
  assert.equal(app.map.props.location,null);assert.equal(app.calls.gps,1);
  assert.doesNotMatch(text(app.tree),/Location is shown live|Location permission was not granted/);
  app.click('My location');assert.equal(app.calls.gps,2);
  const second=app.calls.watches[1];second.success({coords:{latitude:41.02,longitude:28.99}});app.render();
  app.click('List');assert.match(text(app.tree),/Location is shown live/);
  assert.deepEqual(app.calls.clearedWatches,[first.id],'List has live distances and its own visible Stop button');
  app.click(tab);assert.deepEqual(app.calls.clearedWatches,[first.id,second.id]);
  app.click('Explore');app.click('Map');assert.equal(app.map.props.location,null);
  app.dispose();assert.equal(app.calls.clearedWatches.length,2);
});

test('Map return stops GPS when the parent changes the section without a tab click',()=>{
  const app=fixture();
  app.click('My location');const first=app.calls.watches[0];
  app.render(null,{initialSection:'offline'});
  assert.deepEqual(app.calls.clearedWatches,[first.id]);
  app.render(null,{initialSection:'nearby'});
  assert.equal(app.map.props.location,null);assert.equal(app.calls.gps,1);
  app.dispose();
});

test('Map return preserves the panned area through the result list, saved places and downloads',()=>{
  for(const tab of ['Saved','Downloads','List']){
    const app=fixture();
    const pan={latitude:41.04,longitude:29.02};
    app.map.props.onMove(pan);app.render();app.click(tab);
    app.click(tab==='List'?'Map':'Explore');
    assert.deepEqual(plain(app.map.props.center),pan,tab);
    app.click('Search this area');
    assert.deepEqual(plain(app.calls.find[0].center),pan,tab);
    app.dispose();
  }
});

test('Map return prevents late directions from a hidden tab but retains already drawn manual routes',async()=>{
  for(const tab of ['Saved','Downloads']){
    const app=fixture();app.map.props.onSelect(poi());app.render();
    app.click('Show directions');const old=app.calls.routes[0];app.click(tab);
    assert.equal(old.signal.aborted,true,tab);
    old.resolve(route());await app.flush();app.click('Explore');
    assert.equal(app.map.props.route,undefined);assert.equal(app.map.props.selectedId,'node/1');
    app.click('Show directions');app.calls.routes[1].resolve(route());await app.flush();
    app.click(tab);app.click('Explore');
    assert.deepEqual(plain(app.map.props.route),route().coordinates,'A finished non-GPS route remains available');
    app.dispose();
  }
});

test('Map return clears live directions when GPS stops or is revoked and ignores pending replies',async()=>{
  for(const action of ['Stop','denied','pause','Saved','Downloads']){
    const app=fixture();app.map.props.onSelect(poi());app.render();app.click('My location');
    const watch=app.calls.watches[0];watch.success({coords:{latitude:41.08,longitude:28.98}});app.render();
    app.click('Show directions');const pending=app.calls.routes[0];
    if(action!=='pause'){pending.resolve(route());await app.flush();assert.ok(app.map.props.route);}
    if(action==='denied'){watch.failure({code:1});app.render();}
    else if(action==='pause'){app.active(false);assert.equal(pending.signal.aborted,true);pending.resolve(route());await app.flush();app.active(true);}
    else {app.click(action);if(action!=='Stop')app.click('Explore');}
    assert.equal(app.map.props.location,null,action);assert.equal(app.map.props.route,undefined,action);
    assert.equal(app.map.props.selectedId,'node/1');assert.equal(app.calls.routes.length,1);
    assert.doesNotMatch(text(app.tree),/Walking route/);app.dispose();
  }
});

test('Map return discards stale manual directions when a real GPS start is acquired',async()=>{
  const app=fixture();app.map.props.onSelect(poi());app.render();
  app.click('Show directions');const old=app.calls.routes[0];
  app.click('My location');const position={latitude:41.025,longitude:29.002};
  app.calls.watches[0].success({coords:position});app.render();
  assert.equal(old.signal.aborted,true);
  old.resolve(route());await app.flush();assert.equal(app.map.props.route,undefined);
  assert.equal(app.calls.routes.length,1,'Never request directions automatically for a GPS fix');
  app.click('Show directions');assert.deepEqual(plain(app.calls.routes[1].origin),position);
  app.calls.routes[1].resolve(route());await app.flush();
  app.calls.watches[0].success({coords:{latitude:41.026,longitude:29.002}});app.render();
  assert.ok(app.map.props.route,'An ordinary GPS update must not clear an active route');
  app.dispose();
});

test('Map return keeps a city chosen while GPS is still waiting for its first position',async()=>{
  const app=fixture();app.click('My location');
  const waiting=app.calls.watches[0];
  app.search('Lisbon');app.calls.areas[0].resolve([area(32,'Lisbon')]);await app.flush();
  nodes(app.tree).find(node=>node.type==='button'&&node.key==='relation/32').props.onClick();app.render();
  const city=plain(app.map.props.center),focus=app.map.props.focusRequest;
  waiting.success({coords:{latitude:41.02,longitude:28.99}});app.render();
  assert.deepEqual(plain(app.map.props.center),city);
  assert.equal(app.map.props.focusRequest,focus);
  assert.match(text(app.tree),/Lisbon/);
  assert.equal(app.map.props.location.latitude,41.02,'Live distances still use the requested fix');
  app.click('My location');assert.equal(app.map.props.center.latitude,41.02);
  assert.equal(app.calls.find[1].signal.aborted,true);
  app.calls.find[1].resolve({places:[],limited:false});await app.flush();
  assert.equal(app.map.props.center.latitude,41.02);app.dispose();
});

test('Map return lets a newer GPS request supersede a delayed old search without a second lookup',async()=>{
  const app=fixture();app.search('Lisbon');const old=app.calls.find[0];
  app.click('My location');const requested={latitude:41.07,longitude:29.07};
  app.calls.watches[0].success({coords:requested});app.render();
  assert.equal(old.signal.aborted,true);
  old.resolve({places:[poi(9)],limited:true});app.calls.areas[0].resolve([area(32,'Lisbon')]);await app.flush();
  assert.deepEqual(plain(app.map.props.center),requested);assert.equal(app.map.props.places.length,0);
  assert.equal(app.calls.find.length,1);assert.doesNotMatch(text(app.tree),/Lisbon|limited results/);
  app.dispose();
});

test('Map return language changes keep a single GPS watch and never refocus a manually panned map',()=>{
  const app=fixture();app.click('My location');
  const watch=app.calls.watches[0];watch.success({coords:{latitude:41.025,longitude:28.995}});app.render();
  const focus=app.map.props.focusRequest;
  const pan={latitude:41.04,longitude:29.02};app.map.props.onMove(pan);app.render();
  for(const locale of ['tr','sq','ro','en','tr'])app.language(locale);
  assert.equal(app.calls.gps,1);assert.deepEqual(app.calls.clearedWatches,[]);
  watch.success({coords:{latitude:41.03,longitude:28.993}});app.render();
  assert.equal(app.map.props.focusRequest,focus);
  assert.equal(app.map.props.location.latitude,41.03);
  watch.failure({code:1});app.render();assert.match(text(app.tree),/Konum izni verilmedi/);
  app.dispose();assert.deepEqual(app.calls.clearedWatches,[watch.id]);
});

test('Map return pauses the optional Apple place seed while hidden and ignores its delayed result',async()=>{
  for(const platform of ['ios','android']){
    const app=fixture(null,{},'en',{platform});await app.flush();
    const old=app.calls.find[0];app.active(false);
    assert.equal(old.signal.aborted,true);
    old.resolve({places:[poi(9,'old place')],limited:false});await app.flush();
    assert.equal(app.map.props.places.length,0);
    app.network(false);app.network(true);app.resume(true,'pageshow');await app.flush();
    assert.equal(app.calls.find.length,1);
    app.active(true);await app.flush();assert.equal(app.calls.find.length,2);
    app.calls.find[1].resolve({places:[poi(8,'new place')],limited:false});await app.flush();
    assert.equal(app.map.props.places[0].name,'new place');
    app.active(false);app.active(true);await app.flush();assert.equal(app.calls.find.length,2);
    assert.equal(app.calls.gps,0);app.dispose();
  }
});

test('Map wake rechecks browser connectivity even when only the native foreground callback arrives',async()=>{
  const app=fixture(null,{initialSection:'offline'},'en',{platform:'ios'});
  const online=()=>nodes(app.tree).find(n=>n.type==='TravelMapDownloads').props.online;
  app.active(false);app.active(true,false);await app.flush();assert.equal(online(),false);
  app.active(false);app.active(true,true);await app.flush();assert.equal(online(),true);
  assert.equal(app.calls.find.length,0);assert.equal(app.calls.gps,0);app.dispose();
});

test('Map wake waits until foreground to restore a failed Apple renderer after reconnection',async()=>{
  const app=fixture(null,{},'en',{platform:'android'});await app.flush();
  app.network(false);app.map.props.onUnavailable();app.render();
  assert.equal(app.map.type,'UnifiedMapCanvas');
  app.active(false);app.network(true);await app.flush();
  assert.equal(app.map.type,'UnifiedMapCanvas');
  app.active(true);await app.flush();assert.equal(app.map.type,'AppleTravelMapCanvas');
  app.map.props.onUnavailable();app.render();app.active(false);app.active(true);
  assert.equal(app.map.type,'UnifiedMapCanvas','Repeated resumes must not retry without a new connection');
  app.dispose();
});

test('Map wake must not seed the public city after returning offline through native foreground only',async()=>{
  const app=fixture(null,{},'en',{platform:'ios'});await app.flush();
  app.active(false);app.active(true,false);await app.flush();
  assert.equal(app.calls.find.length,1);assert.match(text(app.tree),/Offline/);
  app.network(true);await app.flush();assert.equal(app.calls.find.length,2);
  app.dispose();
});

test('Map wake first GPS sample does not override a newer deliberate pan',()=>{
  const app=fixture(),pan={latitude:41.031,longitude:29.017};
  app.click('My location');const watch=app.calls.watches[0];
  app.map.props.onMove(pan);app.render();
  const focus=app.map.props.focusRequest;
  watch.success({coords:{latitude:41.041,longitude:29.008}});app.render();
  assert.equal(app.map.props.focusRequest,focus);
  assert.equal(app.map.props.location.latitude,41.041);
  app.click('Search this area');assert.deepEqual(plain(app.calls.find[0].center),pan);
  app.dispose();
});

test('Map workload skips distance filtering while saved places and downloads own the viewport',async t=>{
  const app=fixture();
  app.click('Search this area');
  app.calls.find[0].resolve({places:Array.from({length:200},(_,i)=>poi(i+1)),limited:false});await app.flush();
  assert.equal(app.map.props.places.length,200);
  app.calls.distance=0;
  app.click('Saved');app.click('Downloads');
  t.diagnostic('Distance computations with canvas hidden: '+app.calls.distance);
  assert.equal(app.calls.distance,0);
  app.click('Explore');assert.equal(app.map.props.places.length,200);
  assert.equal(app.calls.find.length,1);app.dispose();
});

test('Map workload avoids rereading saved providers and rebuilding pins on unrelated changes',async t=>{
  const owner='account-a',app=fixture(owner);
  app.saved.saveTravelPlace(poi(204,'Saved nearby'),owner);
  const pin=app.pins.savePersonalMapPin({latitude:41.011,longitude:28.99},'Test pin',owner);
  app.render();app.click('Search this area');
  app.calls.find[0].resolve({places:Array.from({length:200},(_,i)=>poi(i+1)),limited:false});await app.flush();
  const before=app.map.props.places;assert.equal(before.length,202);
  const key=[...app.storage.keys()].find(key=>key.endsWith(':saved_places'));assert.ok(key);
  app.calls.distance=0;app.reads.clear();
  for(let i=0;i<20;i++)app.unrelatedChange();
  t.diagnostic(JSON.stringify({notifications:20,distance:app.calls.distance,providerReads:app.reads.get(key)||0}));
  assert.equal(app.calls.distance,0);assert.equal(app.reads.has(key),false);
  assert.equal(app.map.props.places,before);
  app.pins.updatePersonalMapPin(pin.id,{name:'Updated pin'},owner);app.render();
  assert.equal(app.map.props.places.find(p=>p.id===pin.id).name,'Updated pin');
  app.saved.saveTravelPlace(poi(205,'Added nearby'),owner);app.render();
  assert.equal(app.map.props.places.length,203);
  assert.ok(app.map.props.places.some(p=>p.name==='Added nearby'));
  const pinKey=[...app.storage.keys()].find(key=>key.includes('personal-map-pins'));assert.ok(pinKey);
  app.storage.delete(pinKey);app.unrelatedChange();
  assert.equal(app.map.props.places.some(p=>p.id===pin.id),false);
  app.dispose();
});

test('Map camera never jumps back to the old search centre after panning during a slow lookup',async()=>{
  const app=fixture(),first={latitude:41.015,longitude:29.01},pan={latitude:41.018,longitude:29.013};
  app.map.props.onMove(first);app.render();app.click('Search this area');
  app.map.props.onMove(pan);app.render();
  app.calls.find[0].resolve({places:[poi(2)],limited:false});await app.flush();
  assert.notDeepEqual(plain(app.map.props.center),first,'The old fetch must never issue a camera command');
  assert.equal(app.map.props.places[0].id,'node/2');
  app.click('Search this area');assert.deepEqual(plain(app.calls.find[1].center),pan);
  app.dispose();
});

test('Map camera lets an explicit pan beat a delayed country frame while allowing renderer startup reports',async()=>{
  for(const pan of [false,true]){
    const wait=deferred(),app=fixture(null,{destinationCountry:'CA'},'en',{countryBounds:()=>wait.promise});
    const first=app.map.props.center;
    app.map.props.onMove({latitude:first.latitude+0.000001,longitude:first.longitude});app.render();
    if(pan){app.map.props.onMove({latitude:45,longitude:9});app.render();}
    wait.resolve([[40,-100],[51,-60]]);await app.flush();
    if(pan){app.click('List');app.click('Map');assert.deepEqual(plain(app.map.props.center),{latitude:45,longitude:9});}
    else assert.deepEqual(plain(app.map.props.center),{latitude:45.5,longitude:-80});
    app.dispose();
  }
});

test('Map camera ignores outstanding place searches after the parent leaves for saved places or downloads',async()=>{
  for(const section of ['saved','offline']){
    const app=fixture();app.search('Museum');app.render(null,{initialSection:section});
    const old=app.calls.find[0];assert.equal(old.signal.aborted,true);
    old.resolve({places:[poi(5)],limited:true});app.calls.areas[0].resolve([area(9,'Obsolete')]);await app.flush();
    assert.ok(nodes(app.tree).some(n=>n.type===(section==='saved'?'TravelMapLibrary':'TravelMapDownloads')));
    app.click('Explore');assert.equal(app.map.props.places.length,0);
    app.dispose();
  }
});

test('Map camera respects legacy download boundaries, clears the warning on Stop and does not restart on live return',()=>{
  const app=fixture();app.click('Downloads');
  const pack={id:'legacy',center:{latitude:48.86,longitude:2.35},places:[],roads:[]};
  nodes(app.tree).find(n=>n.type==='TravelMapDownloads').props.onOpenLegacy(pack);app.render();
  app.click('My location');app.calls.watches[0].success({coords:{latitude:41.03,longitude:28.98}});app.render();
  assert.match(text(app.tree),/outside this download/);assert.deepEqual(plain(app.map.props.center),pack.center);
  app.click('Stop');assert.doesNotMatch(text(app.tree),/outside this download/);
  app.click('My location');app.calls.watches[1].success({coords:{latitude:48.86,longitude:2.351}});app.render();
  app.click('Live map');assert.equal(app.calls.gps,2);
  app.dispose();assert.deepEqual(app.calls.clearedWatches,[1,2]);
});

test('Identical GPS updates keep the map point stable',()=>{
  const app=fixture();
  app.click('My location');
  const watch=app.calls.watches[0],coords={latitude:41.02,longitude:29.01};
  watch.success({coords});app.render();
  const point=app.map.props.location;
  for(let i=0;i<20;i++){watch.success({coords:{...coords}});app.render();}
  assert.equal(app.map.props.location,point);
  app.dispose();
});

test('Revoking location permission removes the last live point and stops tracking',()=>{
  const app=fixture();
  app.click('My location');
  const watch=app.calls.watches[0];
  watch.success({coords:{latitude:41.02,longitude:29.01}});app.render();
  assert.ok(app.map.props.location);
  watch.failure({code:1});app.render();
  assert.equal(app.map.props.location,null);
  assert.deepEqual(app.calls.clearedWatches,[watch.id]);
  app.dispose();
});

test('A synchronous geolocation failure leaves My location usable instead of crashing the map',()=>{
  const app=fixture(null,{},'en',{throwWatch:true});
  app.click('My location');
  assert.match(text(app.tree),/Location could not be found/);
  assert.equal(app.map.props.location,null);
  assert.doesNotMatch(text(app.tree),/Location is shown live/);
  app.click('My location');
  app.dispose();
});

test('GPS permission denial cleans the watcher and leaves city search and selection usable',async()=>{
  const app=fixture();app.click('My location');const watch=app.calls.watches[0];watch.failure({code:1});app.render();
  assert.match(text(app.tree),/Location permission was not granted. You can search for a city/);
  assert.equal(app.map.props.location,null);assert.deepEqual(app.calls.clearedWatches,[watch.id]);
  app.search('Lisbon');app.calls.areas[0].resolve([area(12,'Lisbon')]);await app.flush();
  nodes(app.tree).find(node=>node.type==='button'&&text(node).includes('LisbonLisbon, country')).props.onClick();app.render();
  assert.equal(app.map.props.center.latitude,38.72);assert.equal(app.map.props.center.longitude,-9.14);
  assert.equal(app.calls.gps,1,'Manual city selection must not request location permission again');app.dispose();
});

test('A GPS fix outside the opened offline region reports its limit and never recenters away from the downloaded map',()=>{
  const app=fixture();app.click('Downloads');
  const pack={id:'paris',name:'Paris offline',center:{latitude:48.86,longitude:2.35},bounds:{south:48.84,north:48.88,west:2.32,east:2.38},places:[]};
  nodes(app.tree).find(node=>node.type==='TravelMapDownloads').props.onOpenPack(pack);app.render();
  app.click('My location');const watch=app.calls.watches[0],outside={latitude:41.025,longitude:28.995};watch.success({coords:outside});app.render();
  assert.deepEqual(plain(app.map.props.location),outside);assert.deepEqual(plain(app.map.props.center),pack.center);assert.equal(app.map.props.pack.id,'paris');
  assert.match(text(app.tree),/Your location is outside this download/);
  app.click('My location');assert.deepEqual(plain(app.map.props.center),pack.center);assert.equal(app.calls.gps,1);
  assert.equal(app.calls.find.length,0);assert.equal(app.calls.routes.length,0,'GPS does not start an online search or directions request');app.dispose();
});

test('Embassy entry opens the official directory with explicit destination/citizenship choices and no GPS or provider request',()=>{
  const app=fixture('account-a',{destinationCountry:'DE',initialSection:'embassies'});
  const panel=()=>nodes(app.tree).find(node=>node.type==='TravelMapEmbassies');
  assert.equal(panel().props.country,'DE');assert.equal(panel().props.citizenship,'');assert.equal(panel().props.open,true);
  assert.equal(nodes(app.tree).find(node=>node.type==='button'&&node.key==='embassy').props['aria-pressed'],true);
  const categoryBar=nodes(app.tree).find(node=>node.props?.className==='um-categories');
  assert.deepEqual(plain(categoryBar.props.children.slice(0,2).map(node=>node.key)),['all','embassy'],'Consulates is visible directly after All on a phone');
  assert.equal(nodes(app.tree).find(node=>node.type==='button'&&node.key==='map').props['aria-pressed'],true);
  assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);assert.equal(app.calls.areas.length,0);
  panel().props.onCountryChange('GB');panel().props.onCitizenshipChange('TR');app.render();app.click('List');
  assert.equal(panel().props.country,'GB');assert.equal(panel().props.citizenship,'TR');
  app.click('Museums');assert.equal(panel(),undefined);app.click('Consulates');
  assert.equal(panel().props.country,'GB');assert.equal(panel().props.citizenship,'TR');assert.equal(panel().props.open,true);
  assert.equal(app.calls.find.at(-1).category,'embassy');assert.equal(app.calls.gps,0);
  app.render('account-a',{destinationCountry:'FR'});assert.equal(panel().props.country,'GB','The directory keeps the country explicitly chosen inside it');
  app.dispose();
});

test('Official embassy contacts remain available when live POIs fail; address actions search inside the same Map without invented coordinates',async()=>{
  const app=fixture('account-a');app.click('Consulates');
  const panel=()=>nodes(app.tree).find(node=>node.type==='TravelMapEmbassies');
  panel().props.onCountryChange('DE');panel().props.onCitizenshipChange('TR');app.render();
  app.calls.find[0].reject(Error('provider_unavailable'));await app.flush();
  assert.equal(panel().props.country,'DE');assert.equal(panel().props.citizenship,'TR');assert.equal(panel().props.open,true);
  const guides=require('../lib/travel-assistant/guides.ts'),official=guides.embassiesFor('TR','DE')[0];assert.ok(official?.address);
  panel().props.onDirections(official.address);app.render();
  assert.equal(panel().props.open,false);assert.equal(app.calls.find.at(-1).category,'embassy');assert.equal(app.calls.find.at(-1).query,official.address);
  assert.equal(app.calls.areas.at(-1).query,official.address);assert.equal(app.calls.routes.length,0,'An official address does not invent route coordinates');
  assert.equal(app.map.props.selectedId,undefined);assert.equal(app.calls.gps,0);
  app.calls.find.at(-1).resolve({places:[],limited:false});app.calls.areas.at(-1).resolve([]);await app.flush();
  assert.match(text(app.tree),/Select the mission matching the address, then open directions/);
  panel().props.onShowMap(official.address);app.render();assert.equal(app.calls.areas.at(-1).query,official.address);assert.equal(app.calls.routes.length,0);app.dispose();
});

test('The embassy selector panel forwards both explicit selections and map actions to existing official EmbassyCards',()=>{
  const actions=[],props={country:'DE',citizenship:'TR',open:true,onOpenChange:value=>actions.push(['open',value]),onCountryChange:value=>actions.push(['country',value]),onCitizenshipChange:value=>actions.push(['citizenship',value]),onShowMap:address=>actions.push(['map',address]),onDirections:address=>actions.push(['directions',address])};
  const embassyModule=load('mobile/src/components/TravelMapEmbassies.tsx',{
    react:{useMemo:make=>make(),useRef:value=>({current:value}),useLayoutEffect:()=>{}},
    'react/jsx-runtime':{jsx,jsxs:jsx},'../data/countries':{COUNTRY_LIST:[{alpha3:'DEU',name:'Germany'},{alpha3:'TUR',name:'Turkey'},{alpha3:'GBR',name:'United Kingdom'}]},
    '../data/countryIso':{alpha2FromAlpha3:code=>({DEU:'DE',TUR:'TR',GBR:'GB'})[code]},'../lib/i18n':{useI18n:()=>({copy:(_tr,en)=>en,countryName:(_code,name)=>name})},
    './CountryPicker':{CountryPicker:'CountryPicker'},'./TravelSafety':{EmbassyCards:'EmbassyCards'},'./Icon':{Icon:'Icon'},
  });
  const tree=embassyModule.TravelMapEmbassies(props),pickers=nodes(tree).filter(node=>node.type==='CountryPicker');
  assert.deepEqual(pickers.map(picker=>picker.props.value),['DE','TR']);pickers[0].props.onChange('GB');pickers[1].props.onChange('DE');
  const cards=nodes(tree).find(node=>node.type==='EmbassyCards');assert.equal(cards.props.country,'DE');assert.equal(cards.props.citizenship,'TR');
  cards.props.onShowMap('Official address');cards.props.onDirections('Official address');
  assert.deepEqual(actions,[['country','GB'],['citizenship','DE'],['map','Official address'],['directions','Official address']]);
  const empty=embassyModule.TravelMapEmbassies({...props,citizenship:''});assert.equal(nodes(empty).some(node=>node.type==='EmbassyCards'),false);assert.match(text(empty),/Choose a country and citizenship/);
});

test('Long official embassy addresses are normalized to the existing 80-character search bound without fabricating a destination',()=>{
  const app=fixture('account-a',{initialSection:'embassies'}),official=require('../lib/travel-assistant/embassies.ts').EMBASSIES.find(row=>row.address.length>80);
  assert.ok(official);const sourceAddress=official.address;
  const panel=nodes(app.tree).find(node=>node.type==='TravelMapEmbassies');panel.props.onShowMap(`  ${sourceAddress.replace(/ /g,'  ')}  `);app.render();
  const expected=sourceAddress.normalize('NFC').replace(/\s+/g,' ').trim().slice(0,80).trimEnd();
  assert.equal(app.calls.find[0].query,expected);assert.equal(app.calls.areas[0].query,expected);assert.ok(expected.length<=80);
  assert.equal(nodes(app.tree).find(node=>node.type==='input'&&node.props.type==='search').props.value,expected);
  assert.equal(official.address,sourceAddress,'The bundled official card retains its complete public address');
  assert.equal(app.map.props.selectedId,undefined);assert.equal(app.calls.routes.length,0);app.dispose();
});

test('Existing EmbassyCards keeps genuine bundled contact details and routes optional Map actions by exact public address',()=>{
  const guides=require('../lib/travel-assistant/guides.ts'),emergency=require('../lib/travel-assistant/emergency.ts'),external=[],actions=[];
  const safety=load('mobile/src/components/TravelSafety.tsx',{
    react:{useState:()=>[false,()=>{}]},'react/jsx-runtime':{jsx,jsxs:jsx},'../../../lib/travel-assistant/guides':guides,'../../../lib/travel-assistant/emergency':emergency,
    '../lib/i18n':{useI18n:()=>({copy:(_tr,en)=>en,locale:'en'})},'../lib/native':{openExternal:async url=>{external.push(url);return true;},shareContent:async()=>true},
    '../lib/travelAssistant':{directionsUrl:address=>`legacy-directions:${address}`,locateForTravel:async()=>{throw Error('No location request expected');}},
    './Icon':{Icon:'Icon'},'../../../lib/travel-assistant/evidence':{evidenceStatus:()=> 'checked'},'../hooks/useCurrentTime':{useCurrentTime:()=>Date.now()},
  });
  const official=guides.embassiesFor('TR','DE')[0],tree=safety.EmbassyCards({country:'DE',citizenship:'TR',onShowMap:address=>actions.push(['map',address]),onDirections:address=>actions.push(['directions',address])});
  assert.match(text(tree),new RegExp(official.phone.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));assert.ok(text(tree).includes(official.address));
  nodes(tree).find(node=>node.type==='button'&&text(node)==='Show on map').props.onClick();nodes(tree).find(node=>node.type==='button'&&text(node)==='Directions').props.onClick();
  assert.deepEqual(actions,[['map',official.address],['directions',official.address]]);assert.equal(external.length,0);
  const legacy=safety.EmbassyCards({country:'DE',citizenship:'TR'});nodes(legacy).find(node=>node.type==='button'&&text(node)==='Show on map').props.onClick();nodes(legacy).find(node=>node.type==='button'&&text(node)==='Directions').props.onClick();
  assert.ok(external[0].includes(encodeURIComponent(official.address)));assert.equal(external[1],`legacy-directions:${official.address}`);
});

test('A failed city lookup is visible beside successful empty POIs and retry retains the submitted query',async()=>{
  const app=fixture();app.search('Paris');app.calls.find[0].resolve({places:[],limited:false});app.calls.areas[0].reject(Error('temporary city failure'));await app.flush();
  assert.match(text(app.tree),/Search suggestions could not load/);assert.equal(nodes(app.tree).some(n=>n.props?.className==='um-empty'),false);
  app.click('Retry search');assert.equal(app.calls.areas[1].query,'Paris');assert.equal(app.calls.find[1].query,'Paris');
  app.calls.find[1].resolve({places:[],limited:false});app.calls.areas[1].resolve([area(20,'Paris',48.86,2.35)]);await app.flush();
  assert.doesNotMatch(text(app.tree),/Search suggestions could not load/);app.dispose();
});

test('Successful city suggestions survive a failed POI service with an explicit partial-failure notice',async()=>{
  const app=fixture();app.search('Paris');app.calls.areas[0].resolve([area(21,'Paris',48.86,2.35)]);app.calls.find[0].reject(Error('places unavailable'));await app.flush();
  assert.match(text(app.tree),/Search results are ready, but nearby places could not load/);
  assert.ok(nodes(app.tree).some(n=>n.type==='button'&&n.key==='relation/21'));assert.ok(nodes(app.tree).some(n=>n.type==='button'&&text(n)==='Retry search'));app.dispose();
});

const partialMessages = {
  tr: { places: 'Arama sonuçları hazır; yakındaki yerler alınamadı. Bir sonuç seçebilir veya aramayı yeniden deneyebilirsin.', suggestions: 'Arama önerileri alınamadı. Haritayı kullanabilir veya yeniden deneyebilirsin.' },
  en: { places: 'Search results are ready, but nearby places could not load. Choose a result or retry the search.', suggestions: 'Search suggestions could not load. Use the map or retry the search.' },
  sq: { places: 'Rezultatet e kërkimit janë gati, por vendet pranë nuk u ngarkuan. Zgjidh një rezultat ose provo sërish kërkimin.', suggestions: 'Sugjerimet e kërkimit nuk u ngarkuan. Përdor hartën ose provo sërish kërkimin.' },
  ro: { places: 'Rezultatele căutării sunt gata, dar locurile din apropiere nu s-au putut încărca. Alege un rezultat sau reîncearcă căutarea.', suggestions: 'Sugestiile de căutare nu s-au putut încărca. Folosește harta sau reîncearcă căutarea.' },
};
const partialNotice = app => nodes(app.tree).find(node => node.props?.className === 'um-notice' && node.props.role === 'alert');
function retryPartial(app) {
  const retry = nodes(partialNotice(app)).find(node => node.type === 'button');
  assert.ok(retry); assert.equal(Boolean(retry.props.disabled), false);
  retry.props.onClick(); app.render();
}

for (const [locale, messages] of Object.entries(partialMessages)) {
  for (const kind of ['area', 'place', 'mixed']) test(`${locale}: partial results describe ${kind} matches truthfully and retain selection and retry`, async () => {
    const app = fixture(null, {}, locale), query = 'Ateneum, Bucharest';
    const city = area(711, 'Bucharest', 44.4268, 26.1025);
    const venue = { id: 'apple/I_ATHENAEUM_FIXTURE', source: 'apple', kind: 'place', category: 'attraction', name: 'Ateneum', address: 'Strada Benjamin Franklin 1-3', latitude: 44.4413, longitude: 26.0973, sourceUrl: 'https://maps.apple.com/place?place-id=I_ATHENAEUM_FIXTURE' };
    const results = kind === 'area' ? [city] : kind === 'place' ? [venue] : [city, venue];
    app.search(query); app.calls.areas[0].resolve(results); app.calls.find[0].reject(Error('Synthetic nearby service failure')); await app.flush();
    assert.equal(text(nodes(partialNotice(app)).find(node => node.type === 'p')), messages.places);
    for (const result of results) assert.ok(nodes(app.tree).some(node => node.type === 'button' && node.key === (result.id || result.osmId)));
    retryPartial(app);
    assert.equal(app.calls.areas[1].query, query); assert.equal(app.calls.find[1].query, query);
    assert.equal(app.calls.areas[1].locale, locale); assert.deepEqual(plain(app.calls.find[1].center), plain(app.calls.find[0].center));
    assert.equal(app.calls.find[1].category, app.calls.find[0].category);
    app.calls.areas[1].resolve(results); app.calls.find[1].reject(Error('Synthetic retry failure')); await app.flush();
    const chosen = kind === 'area' ? city : venue;
    nodes(app.tree).find(node => node.type === 'button' && node.key === (chosen.id || chosen.osmId)).props.onClick(); app.render();
    assert.deepEqual(plain(app.map.props.center), { latitude: chosen.latitude, longitude: chosen.longitude });
    assert.equal(app.map.props.selectedId, chosen.kind === 'place' ? chosen.id : undefined);
    assert.equal(partialNotice(app), undefined, 'Selecting a real result clears the old partial notice');
    assert.equal(app.calls.providerSaves.length, 0); assert.equal(app.calls.providerDays.length, 0); assert.equal(app.calls.routes.length, 0); assert.equal(app.calls.gps, 0);
    assert.equal(app.storage.size, 0); app.dispose();
  });

  for (const count of [0, 1]) test(`${locale}: failed suggestions with ${count} nearby POIs do not claim city results or a verified empty search`, async () => {
    const app = fixture(null, {}, locale), query = 'Museum', loaded = count ? [poi(712, 'Loaded museum', { latitude: 41.012, longitude: 28.98 })] : [];
    app.search(query); app.calls.find[0].resolve({ places: loaded, limited: false }); app.calls.areas[0].reject(Error('Synthetic suggestion failure')); await app.flush();
    assert.equal(text(nodes(partialNotice(app)).find(node => node.type === 'p')), messages.suggestions);
    assert.equal(nodes(app.tree).some(node => node.props?.className === 'um-empty'), false);
    assert.deepEqual(plain(app.map.props.places.map(place => place.id)), loaded.map(place => place.id));
    retryPartial(app); assert.equal(app.calls.areas[1].query, query); assert.equal(app.calls.find[1].query, query);
    assert.equal(app.calls.areas[1].locale, locale);
    app.calls.find[1].resolve({ places: loaded, limited: false }); app.calls.areas[1].resolve([]); await app.flush();
    assert.equal(partialNotice(app), undefined, 'A successful retry clears the partial message');
    if (count) { app.map.props.onSelect(loaded[0]); app.render(); assert.equal(app.map.props.selectedId, loaded[0].id); }
    assert.equal(app.calls.providerSaves.length, 0); assert.equal(app.calls.providerDays.length, 0); assert.equal(app.calls.routes.length, 0); assert.equal(app.calls.gps, 0);
    assert.equal(app.storage.size, 0); app.dispose();
  });
}

test('Loaded-map museum fallback remains usable and savable while the live POI service fails',async()=>{
  const app=fixture('account-a');const tileModel=require('../lib/maps/open-map-pois.ts');
  const real=JSON.parse(readFileSync(new URL('./fixtures/openfreemap-paris-pois.json',import.meta.url),'utf8'));
  app.map.props.onMove({latitude:48.86,longitude:2.335});app.render();
  const tilePlaces=tileModel.openMapFeaturePlaces(real.features,{latitude:48.86,longitude:2.335},{category:'museum',locale:'en'});
  assert.ok(tilePlaces.some(p=>p.name.includes('Louvre')));app.map.props.onTilePlaces(tilePlaces);app.render();
  app.click('Search this area');app.calls.find[0].reject(Error('provider timeout'));await app.flush();
  assert.ok(app.map.props.places.some(p=>p.name.includes('Louvre')));assert.match(text(app.tree),/Source update dates and opening hours are unknown/);
  const museum=app.map.props.places.find(p=>p.name.includes('Louvre'));app.map.props.onSelect(museum);app.render();app.click('Save');
  const saved=app.saved.readSavedPlaces('account-a').items[0].place;
  assert.equal(saved.id,museum.id);assert.equal(saved.sourceUrl,`https://www.openstreetmap.org/${museum.id}`);assert.equal(saved.hours,null);app.dispose();
});

test('Every outside GPS fix keeps the download-boundary notice until the position returns inside',()=>{
  const app=fixture();nodes(app.tree).find(n=>n.type==='button'&&n.key==='offline').props.onClick();app.render();
  const pack={id:'paris',center:{latitude:48.86,longitude:2.35},bounds:{west:2.33,east:2.37,south:48.84,north:48.88},places:[],name:'Paris'};
  nodes(app.tree).find(n=>n.type==='TravelMapDownloads').props.onOpenPack(pack);app.render();app.click('My location');
  const fix=(latitude,longitude)=>{app.calls.watches.at(-1).success({coords:{latitude,longitude}});app.render();};
  fix(49,3);assert.match(text(app.tree),/outside this download/);fix(49,3);assert.match(text(app.tree),/outside this download/);
  fix(48.86,2.35);assert.doesNotMatch(text(app.tree),/outside this download/);fix(49,3);assert.match(text(app.tree),/outside this download/);app.dispose();
});

function countryMapContext(overrides={}) {
  const {TRAVEL_CENTRES}=load('mobile/src/lib/travelAreas.ts',{});
  return {centres:TRAVEL_CENTRES,activeTrip:{tripId:'fictional-paris-trip',city:'Paris',countryCode:'FR'},knownArea:query=>TRAVEL_CENTRES.find(city=>city.name===query)||null,...overrides};
}

async function actualCountryBounds(country) {
  const context=countryMapContext();
  const {countryMapBounds}=load('mobile/src/lib/deviceArea.ts',{
    'd3-geo':require('d3-geo'),'./travelAssistant':{locateForTravel:()=>{throw Error('Country framing must not request GPS');}},
    '../../../lib/travel-assistant/places':placesModel,'./travelAreas':{TRAVEL_CENTRES:context.centres},
    '../data/locationBounds.json':{default:JSON.parse(readFileSync('mobile/src/data/locationBounds.json','utf8'))},
  });
  return countryMapBounds(country);
}

test('An explicit map country wins over a conflicting active-trip city while matching and absent country choices retain that city',()=>{
  for(const [destinationCountry,tripCountry,cityName,expectedName] of [['DE','FR','Paris','Berlin'],['FR','FR','Paris','Paris'],['','FR','Paris','Paris'],['DE','DE','Berlin','Berlin'],['DE','DE','Paris','Berlin']]){
    const context=countryMapContext({activeTrip:{tripId:'fictional-trip',city:cityName,countryCode:tripCountry}});
    const expected=context.centres.find(city=>city.name===expectedName);
    const app=fixture('fictional-owner',{destinationCountry},'en',context);
    assert.deepEqual(plain(app.map.props.center),{latitude:expected.latitude,longitude:expected.longitude},`${cityName}/${tripCountry} cannot replace selected ${destinationCountry||'trip country'}`);
    assert.equal(app.calls.bounds.length,0);assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);app.dispose();
  }
});

test('A selected country without a bundled city uses its real country bounds instead of a conflicting trip city',async()=>{
  const bounds=await actualCountryBounds('CA');assert.ok(bounds);
  const waiting=deferred(),context=countryMapContext({countryBounds:()=>waiting.promise});
  const app=fixture('fictional-owner',{destinationCountry:'CA'},'en',context);
  assert.deepEqual(app.calls.bounds,['CA']);
  assert.notDeepEqual(plain(app.map.props.center),{latitude:48.86,longitude:2.35},'A previous Paris trip cannot become the Canadian initial area');
  waiting.resolve(bounds);await app.flush();
  assert.deepEqual(plain(app.map.props.center),{latitude:(bounds[0][0]+bounds[1][0])/2,longitude:(bounds[0][1]+bounds[1][1])/2});
  assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);app.dispose();
});

test('A country crossing the date line opens at a valid longitude for the map provider',async()=>{
  for(const code of ['US','KI']){
    const bounds=await actualCountryBounds(code);assert.ok(bounds);
    const eastwardMidpoint=(bounds[0][1]+bounds[1][1])/2;
    assert.ok(eastwardMidpoint>180);
    const app=fixture('fictional-owner',{destinationCountry:code},'en',countryMapContext({countryBounds:async()=>bounds}));
    await app.flush();
    assert.equal(app.map.props.center.longitude,eastwardMidpoint-360);
    assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);app.dispose();
  }
});

test('Late selected-country bounds cannot overwrite a city that the user explicitly searched for',async()=>{
  const waiting=deferred(),app=fixture('fictional-owner',{destinationCountry:'CA'},'en',countryMapContext({countryBounds:()=>waiting.promise}));
  app.search('Lisbon');app.calls.areas[0].resolve([area(881,'Lisbon')]);await app.flush();
  app.click('LisbonLisbon, country');assert.deepEqual(plain(app.map.props.center),{latitude:38.72,longitude:-9.14});
  waiting.resolve(await actualCountryBounds('CA'));await app.flush();
  assert.deepEqual(plain(app.map.props.center),{latitude:38.72,longitude:-9.14});assert.equal(app.calls.gps,0);app.dispose();
});

test('Late selected-country bounds cannot replace a deliberately opened current or legacy downloaded region',async()=>{
  for(const legacy of [false,true]){
    const waiting=deferred(),app=fixture('fictional-owner',{destinationCountry:'CA'},'en',countryMapContext({countryBounds:()=>waiting.promise}));
    nodes(app.tree).find(node=>node.type==='button'&&node.key==='offline').props.onClick();app.render();
    const downloads=nodes(app.tree).find(node=>node.type==='TravelMapDownloads');
    const pack={id:'paris-fixture',name:'Paris offline',center:{latitude:48.86,longitude:2.35},bounds:{south:48.84,north:48.88,west:2.32,east:2.38},places:[]};
    (legacy?downloads.props.onOpenLegacy:downloads.props.onOpenPack)(pack);app.render();
    waiting.resolve(await actualCountryBounds('CA'));await app.flush();
    assert.deepEqual(plain(app.map.props.center),pack.center,'Explicit downloaded-region framing takes priority over a late country estimate');
    assert.equal(app.calls.gps,0);app.dispose();
  }
});

test('Late selected-country bounds cannot move away from an explicitly selected provider place or personal saved pin',async()=>{
  for(const personal of [false,true]){
    const waiting=deferred(),app=fixture('fictional-owner',{destinationCountry:'CA'},'en',countryMapContext({countryBounds:()=>waiting.promise}));
    nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();
    const place=poi(770,'Isolated Paris saved point',{latitude:48.86,longitude:2.35,...(personal?{id:'personal/isolated-paris-pin',sourceUrl:null}:{})});
    nodes(app.tree).find(node=>node.type==='TravelMapLibrary').props.onSelectPlace(place);app.render();
    waiting.resolve(await actualCountryBounds('CA'));await app.flush();
    assert.deepEqual(plain(app.map.props.center),{latitude:place.latitude,longitude:place.longitude});assert.equal(app.map.props.selectedId,place.id);
    assert.equal(app.calls.gps,0);assert.equal(app.calls.find.length,0);app.dispose();
  }
});

test('Late selected-country bounds cannot recenter away from explicit online directions opened directly from Saved',async()=>{
  const waiting=deferred(),app=fixture('fictional-owner',{destinationCountry:'CA'},'en',countryMapContext({countryBounds:()=>waiting.promise}));
  nodes(app.tree).find(node=>node.type==='button'&&node.key==='saved').props.onClick();app.render();
  const place=poi(771,'Isolated saved destination');
  nodes(app.tree).find(node=>node.type==='TravelMapLibrary').props.onDirections(place);app.render();
  assert.equal(app.calls.routes.length,1);const before=plain(app.map.props.center);
  app.calls.routes[0].resolve(route());await app.flush();assert.ok(app.map.props.route);
  waiting.resolve(await actualCountryBounds('CA'));await app.flush();
  assert.deepEqual(plain(app.map.props.center),before,'A delayed country estimate cannot move the established directions view');
  assert.equal(app.map.props.selectedId,place.id);assert.ok(app.map.props.route);assert.equal(app.calls.gps,0);app.dispose();
});

test('An out-of-pack saved place offers a live-map decision without forcing the old download to a different city',()=>{
  const app=fixture();nodes(app.tree).find(n=>n.type==='button'&&n.key==='offline').props.onClick();app.render();
  const pack={id:'paris',center:{latitude:48.86,longitude:2.35},bounds:{west:2.33,east:2.37,south:48.84,north:48.88},places:[],name:'Paris'};
  nodes(app.tree).find(n=>n.type==='TravelMapDownloads').props.onOpenPack(pack);app.render();nodes(app.tree).find(n=>n.type==='button'&&n.key==='saved').props.onClick();app.render();
  const rome=poi(99,'Rome point',{latitude:41.9,longitude:12.5});nodes(app.tree).find(n=>n.type==='TravelMapLibrary').props.onSelectPlace(rome);app.render();
  assert.match(text(app.tree),/outside the open download/);assert.ok(nodes(app.tree).some(n=>n.type==='button'&&text(n)==='Open downloaded regions'));
  app.click('Open live map');assert.equal(app.map.props.pack,null);assert.equal(app.map.props.center.latitude,41.9);assert.equal(app.map.props.selectedId,rome.id);app.dispose();
});
test('Editing an unfinished map query dismisses its matches and releases submit without another lookup',async()=>{
  const app=fixture();
  app.search('Topkapi');
  app.calls.areas[0].resolve([area(6,'Palace')]);await app.flush();
  assert.match(text(app.tree),/Palace/);
  nodes(app.tree).find(n=>n.props?.type==='search').props.onChange({target:{value:'Sultan'}});
  app.render();
  assert.equal(app.calls.find[0].signal.aborted,true);
  assert.equal(app.calls.find.length,1);assert.equal(app.calls.areas.length,1);
  assert.equal(nodes(app.tree).find(n=>n.props?.type==='submit').props.disabled,false);
  app.calls.find[0].resolve({places:[poi(4)],limited:false});await app.flush();
  assert.doesNotMatch(text(app.tree),/Palace/);assert.equal(app.map.props.places.length,0);
  app.dispose();
});

test('A global place chosen in Saved or Downloads opens on the map before nearby results arrive',async()=>{
  for(const tab of ['Saved','Downloads']){
    const app=fixture();app.click('List');app.click(tab);
    app.search('Park');app.calls.areas[0].resolve([{...area(4,'Park',41.01,28.98),kind:'place'}]);await app.flush();
    nodes(app.tree).find(n=>n.type==='button'&&text(n).includes('ParkPark, country')).props.onClick();app.render();
    assert.equal(app.map.props.selectedId,'relation/4');
    assert.equal(app.calls.find[0].signal.aborted,true);
    app.calls.find[0].resolve({places:[poi(2)],limited:false});await app.flush();
    assert.deepEqual(plain(app.map.props.places.map(p=>p.id)),['relation/4']);
    assert.equal(app.calls.gps,0);app.dispose();
  }
});

test('A failed global lookup on another tab remains retryable without discarding that tab',async()=>{
  const app=fixture();app.click('Downloads');app.search('Castle');
  app.calls.areas[0].reject(new Error('offline'));app.calls.find[0].reject(new Error('offline'));await app.flush();
  assert.ok(nodes(app.tree).some(n=>n.type==='TravelMapDownloads'));
  app.click('Retry search');assert.equal(app.calls.areas[1].query,'Castle');
  app.dispose();
});

test('Repeated mode taps keep directions and switching rejects late results without starting GPS',async()=>{
  const app=fixture();app.map.props.onSelect(poi(8));app.render();
  app.click('Driving');app.click('Walking');assert.equal(app.calls.routes.length,0);
  app.click('Show directions');app.click('Walking');
  const first=app.calls.routes[0];
  assert.equal(first.signal.aborted,false);assert.equal(app.calls.routes.length,1);
  app.click('Driving');assert.equal(first.signal.aborted,true);
  const second=app.calls.routes[1];
  assert.equal(second.mode,'driving');assert.deepEqual(plain(second.origin),plain(first.origin));
  second.resolve(route('driving'));await app.flush();
  first.resolve(route());await app.flush();app.click('Driving');
  assert.match(text(app.tree),/Driving route/);assert.doesNotMatch(text(app.tree),/Walking route/);
  assert.equal(app.calls.routes.length,2);app.click('Walking');assert.equal(app.calls.routes.length,3);
  app.click('Close place details');assert.equal(app.calls.routes[2].signal.aborted,true);
  assert.equal(app.calls.gps,0);app.dispose();
});

test('Picking a start and placing a pin never compete for the same map tap',()=>{
  const app=fixture();app.map.props.onSelect(poi(5));app.render();
  app.click('Choose start on map');app.click('Add pin');
  assert.doesNotMatch(text(app.tree),/Tap your route start/);
  assert.match(text(app.tree),/Tap the point you want/);
  app.map.props.onPoint({latitude:41.012,longitude:28.96});app.render();
  assert.equal(nodes(app.tree).find(n=>n.type==='Sheet').props.open,true);app.dispose();
});

test('Long lists reveal successive results without reducing map coverage or changing place IDs',async()=>{
  const app=fixture(),places=Array.from({length:37},(_,i)=>poi(i+1));
  app.click('Search this area');app.calls.find[0].resolve({places,limited:false});await app.flush();
  assert.equal(app.map.props.places.length,37);app.click('List');
  const rows=()=>nodes(app.tree).find(n=>n.props?.className==='um-results-list').props.children;
  for(const size of [12,24,36]){
    assert.equal(rows().length,size);app.click('Show more ('+(37-size)+')');
  }
  assert.deepEqual(plain(rows().map(n=>n.key)),places.map(p=>p.id));
  rows()[36].props.onClick();app.render();app.click('Show directions');
  assert.equal(app.calls.routes[0].destination.id,'node/37');
  app.click('Search this area');app.calls.find[1].resolve({places,limited:false});await app.flush();
  app.click('List');assert.equal(rows().length,12);app.dispose();
});

test('Closing a route returns to its result list even when the route camera has changed area',async()=>{
  const app=fixture(),places=[poi(8),poi(9)];
  app.click('Search this area');app.calls.find[0].resolve({places,limited:false});await app.flush();
  const rows=()=>nodes(app.tree).find(n=>n.props?.className==='um-results-list').props.children;
  app.click('List');rows()[1].props.onClick({currentTarget:{getBoundingClientRect:()=>({top:210})}});app.render();
  app.click('Show directions');app.calls.routes[0].resolve(route());await app.flush();
  app.map.props.onMove({latitude:41.15,longitude:29.04});app.render();
  app.click('Close place details');
  assert.deepEqual(plain(rows().map(n=>n.key)),['node/8','node/9']);
  app.click('Map');assert.deepEqual(plain(app.map.props.center),{latitude:41.01,longitude:28.98});
  assert.equal(app.map.props.route,undefined);app.dispose();
});


test('Explore selects Apple Maps on both native platforms, keeps the website and downloaded packs on MapLibre',async()=>{
  const web=fixture();
  assert.equal(web.map.type,'UnifiedMapCanvas');
  await web.flush();assert.equal(web.calls.find.length,0);web.dispose();
  for(const [platform,renderer] of [['ios','NativeTravelMapCanvas'],['android','AppleTravelMapCanvas']]){
    const app=fixture('apple-test',{},'en',{platform});
    assert.equal(app.map.type,renderer);
    assert.match(text(app.tree),/Apple Maps/);assert.doesNotMatch(text(app.tree),/OpenFreeMap/);
    await app.flush();
    assert.equal(app.calls.gps,0);
    assert.equal(app.calls.find.length,1);
    assert.equal(app.calls.find[0].category,'all');
    app.calls.find[0].resolve({places:[poi(79,'City museum')],limited:false});await app.flush();
    assert.equal(app.map.props.places[0].name,'City museum');
    app.click('List');assert.match(text(app.tree),/City museum/);app.click('Map');
    assert.equal(app.map.type,renderer);
    app.click('Downloads');
    const pack={id:'sample',name:'Area',center:{latitude:41.01,longitude:28.98},places:[],bounds:{west:28,east:30,south:40,north:42}};
    nodes(app.tree).find(n=>n.type==='TravelMapDownloads').props.onOpenPack(pack);app.render();
    assert.equal(app.map.type,'UnifiedMapCanvas');assert.equal(app.map.props.pack,pack);
    app.network(false);app.network(true);assert.equal(app.map.type,'UnifiedMapCanvas');
    app.click('Live map');assert.equal(app.map.type,renderer);
    app.click('Downloads');
    nodes(app.tree).find(n=>n.type==='TravelMapDownloads').props.onOpenLegacy(pack);app.render();
    assert.equal(app.map.type,'UnifiedMapCanvas');assert.equal(app.map.props.legacy,pack);
    app.dispose();
  }
});

test('Apple fallback and retry keep current place, camera and privacy, and remove stale tile results',async()=>{
  for(const [platform,renderer] of [['ios','NativeTravelMapCanvas'],['android','AppleTravelMapCanvas']]){
    const app=fixture(null,{},'en',{platform});await app.flush();
    const p=poi(1,'Saved stop');
    app.map.props.onSelect(p);app.render();
    const camera={latitude:41.0123,longitude:28.9845};
    app.map.props.onMove(camera);app.render();
    app.map.props.onUnavailable();app.render();
    assert.equal(app.map.type,'UnifiedMapCanvas');
    assert.equal(app.map.props.selectedId,p.id);assert.deepEqual(plain(app.map.props.center),camera);
    assert.ok(app.calls.find[0].signal.aborted);
    app.map.props.onTilePlaces([poi(12,'Sample tile')]);app.render();
    assert.ok(app.map.props.places.some(point=>point.name==='Sample tile'));
    app.click('Retry Apple Maps');
    assert.equal(app.map.type,renderer);
    assert.equal(app.map.props.selectedId,p.id);assert.deepEqual(plain(app.map.props.center),camera);
    assert.ok(!app.map.props.places.some(point=>point.name==='Sample tile'));
    assert.doesNotMatch(text(app.tree),/OpenFreeMap|Retry Apple Maps/);
    assert.equal(app.calls.gps,0);assert.equal(app.calls.providerSaves.length,0);
    app.dispose();
  }
});

test('Slow first Apple results cannot replace a newer place search or open a second request for a deep link',async()=>{
  const app=fixture(null,{},'en',{platform:'android'});await app.flush();
  app.search('Gallery');assert.equal(app.calls.find.length,2);
  app.calls.find[1].resolve({places:[poi(2,'Gallery')],limited:false});app.calls.areas[0].resolve([]);await app.flush();
  app.calls.find[0].resolve({places:[poi(1,'Obsolete')],limited:true});await app.flush();
  assert.deepEqual(plain(app.map.props.places.map(p=>p.name)),['Gallery']);app.dispose();
  const linked=fixture(null,{nearbySearch:{id:88,query:'Park',center:{latitude:41,longitude:29}}},'en',{platform:'ios'});
  await linked.flush();assert.equal(linked.calls.find.length,1);assert.equal(linked.calls.find[0].query,'Park');linked.dispose();
});

test('Apple retries once on reconnect, including when the WebView missed the online event',async()=>{
  const app=fixture(null,{},'en',{platform:'android'});
  app.network(false);app.map.props.onUnavailable();app.render();
  assert.equal(app.map.type,'UnifiedMapCanvas');
  assert.doesNotMatch(text(app.tree),/Retry Apple Maps/);
  app.resume(true);assert.equal(app.map.type,'AppleTravelMapCanvas');
  app.map.props.onUnavailable();app.render();app.resume(true);
  assert.equal(app.map.type,'UnifiedMapCanvas');
  assert.match(text(app.tree),/Retry Apple Maps/);
  app.dispose();
});
