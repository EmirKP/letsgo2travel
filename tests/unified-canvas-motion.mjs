import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Run the production hooks without touching a real WebGL context, storage or provider.
const source = ts.transpileModule(
  readFileSync(new URL('../mobile/src/components/UnifiedMapCanvas.tsx',import.meta.url),'utf8').replaceAll('import.meta.env.DEV','false'),
  {fileName:'UnifiedMapCanvas.tsx',compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}
).outputText;
const noop = () => {};
const fakePoint = i => ({latitude:41 + i/100000, longitude:29 + i/100000});
const places = n => Array.from({length:n},(_,i)=>({...fakePoint(i), id:'node/'+(i+1), name:'Point '+i, category:'park'}));

function element() {
  const attributes = new Map();
  return {
    title:'', className:'', style:{}, children:[],
    get classList(){
      const words=new Set(this.className.split(' ').filter(Boolean));
      return {contains:word=>words.has(word),toggle:(word,on)=>{
        if (on) words.add(word); else words.delete(word);
        this.className=[...words].join(' ');
      }};
    },
    setAttribute(k,v){attributes.set(k,String(v));},removeAttribute(k){attributes.delete(k);},
    getAttribute(k){return attributes.get(k)??null;},
    appendChild(node){this.children.push(node);},
    replaceChildren(...nodes){this.children=nodes;},
  };
}
async function fixture(initial = {},reduceMotion=false) {
  const counters={added:0,removed:0,positioned:0};
  const maps=[],selected=[],moves=[],slots=[],camera=[],live=new Set();
  let index=0,effects=[],props={center:fakePoint(0),focusRequest:0,places:[],onSelect:p=>selected.push(p),onMove:c=>moves.push(c),...initial};
  const react={
    useRef(value){return slots[index++]??={current:value};},
    useState(value){
      const entry=slots[index++]??={value:typeof value==='function'?value():value};
      return [entry.value,next=>{entry.value=typeof next==='function'?next(entry.value):next;}];
    },
    useEffect(fn,deps){
      const i=index++,old=slots[i];
      if(deps&&old?.deps&&deps.every((d,j)=>Object.is(d,old.deps[j])))return;
      effects.push(()=>{old?.cleanup?.();slots[i]={deps,cleanup:fn()};});
    },
  };
  react.useLayoutEffect=react.useEffect;
  class Renderer {
    events=new Map();zoom=14;
    constructor(options){maps.push(this);this.center={lng:options.center[0],lat:options.center[1]};}
    on(name,fn){this.events.set(name,fn);}
    emit(name,arg){this.events.get(name)?.(arg);}
    getCenter(){return this.center;}
    getZoom(){return this.zoom;}
    isStyleLoaded(){return true;}
    easeTo(o){camera.push({type:'focus',zoom:o.zoom,duration:o.duration});}
    fitBounds(_,o){camera.push({type:'route',duration:o.duration});}
    addControl(){}addSource(){}addLayer(){}getSource(){}getLayer(){}remove(){}
  }
  class Pin {
    constructor({element}){this.button=element;}
    getElement(){return this.button;}
    setLngLat(pos){counters.positioned++;this.pos=Array.from(pos);return this;}
    addTo(){counters.added++;live.add(this);return this;}
    remove(){counters.removed++;live.delete(this);}
  }
  const host=element(),jsx=(_,p)=>{if(p.ref)p.ref.current=host;};
  const imports={
    react,'react/jsx-runtime':{jsx,jsxs:jsx},
    'maplibre-gl':{Map:Renderer,Marker:Pin,NavigationControl:class{},AttributionControl:class{},addProtocol:noop,setWorkerUrl:noop},
    '../lib/i18n':{useI18n:()=>({copy:(_,en)=>en,locale:'en'})},
    '../lib/theme':{getThemeSnapshot:()=>({resolved:'dark'}),subscribeTheme:noop},
    '../lib/openMapOffline':{loadOpenMapStyle:async()=>({}),preparedMapStyle:s=>s},
    '../lib/openMapAppearance':{openMapAppearanceStyle:s=>s,applyOpenMapAppearance:noop},
    './journeyMapCategory':{journeyMapCategory:kind=>({path:'icon-'+kind,label:'Label '+kind})},
    './Icon':{},'../../../lib/maps/open-map-pois':{},
  };
  const api={};
  vm.runInNewContext(source,{exports:api,AbortController,
    document:{createElement:element,createElementNS:element},
    window:{matchMedia:query=>({matches:reduceMotion&&query==='(prefers-reduced-motion: reduce)'})},
    require:id=>{if(id.startsWith('maplibre-gl/'))return {};assert.ok(Object.hasOwn(imports,id),id);return imports[id];}
  });
  function render(patch){
    index=0;effects=[];props={...props,...patch};api.UnifiedMapCanvas(props);
    effects.forEach(run=>run());
  }
  function ready(){maps.at(-1).emit('load');render();}
  render();await new Promise(r=>setImmediate(r));
  return {counters,camera,maps,live,render,selected,moves,ready,
    dispose:()=>slots.forEach(slot=>slot?.cleanup?.())};
}

test('Panning and selection keep marker buttons mounted, including the focused pin',async()=>{
  const rows=places(250),h=await fixture({places:rows});
  h.ready();const first=[...h.live][0];
  for(let i=0;i<12;i++)h.render({places:rows.map(p=>({...p})),selectedId:rows[i].id});
  assert.deepEqual(h.counters,{added:250,positioned:250,removed:0});
  assert.ok(h.live.has(first));
  assert.ok(!first.button.classList.contains('selected'));
  assert.equal(first.button.getAttribute('aria-current'),null);
  assert.equal([...h.live].filter(m=>m.button.classList.contains('selected')).length,1);
  assert.equal([...h.live][11].button.getAttribute('aria-current'),'true');
  h.dispose();assert.equal(h.live.size,0);assert.equal(h.counters.removed,250);
});

test('Changed places keep their buttons and callbacks, names, symbols and coordinates stay current',async()=>{
  const rows=places(3),h=await fixture({places:rows});
  h.ready();const [first,second,third]=[...h.live];
  const updated={...rows[0],name:'',category:'museum',...fakePoint(90)},clicked=[];
  h.render({places:[updated,rows[2]],onSelect:p=>clicked.push(p)});
  assert.ok(h.live.has(first));assert.ok(h.live.has(third));assert.ok(!h.live.has(second));
  assert.deepEqual(h.counters,{added:3,positioned:4,removed:1});
  assert.equal(first.button.getAttribute('aria-label'),'Label museum');
  assert.equal(first.button.title,'Label museum');
  assert.equal(first.button.children[0].children[0].getAttribute('d'),'icon-museum');
  assert.deepEqual(first.pos,[updated.longitude,updated.latitude]);
  const fresh={...updated,hours:'10:00'};
  h.render({places:[fresh,rows[2]]});
  second.button.onclick({stopPropagation:noop});
  first.button.onclick({stopPropagation:noop});
  assert.deepEqual(clicked,[fresh]);
  assert.deepEqual(h.selected,[]);h.dispose();
});

test('The selected saved place beyond the marker budget displaces only the last marker',async()=>{
  const rows=places(375);
  rows[374].id='personal/375';
  const h=await fixture({places:rows});
  h.ready();assert.equal(h.live.size,350);
  h.render({selectedId:rows[374].id});
  const match=[...h.live].find(m=>m.button.classList.contains('selected'));
  assert.equal(match?.button.title,rows[374].name);
  assert.ok(match.button.classList.contains('personal'));
  assert.equal(h.live.size,350);assert.equal(h.counters.added,351);assert.equal(h.counters.removed,1);
  h.render({selectedId:undefined});
  assert.equal(h.live.size,350);assert.ok(!h.live.has(match));h.dispose();
});

test('Initial load leaves the camera alone, explicit focus and pre-load requests still work',async()=>{
  const h=await fixture();h.maps[0].zoom=11;h.maps[0].center={lng:29.2,lat:41.1};h.ready();
  assert.equal(h.camera.length,0,'load must not undo a previous zoom or force a second movement');
  assert.deepEqual({...h.moves[0]},{longitude:29.2,latitude:41.1},'Nearby results use the current viewport');
  h.render({focusRequest:1});
  assert.equal(h.camera.length,1);assert.equal(h.camera[0].zoom,14);h.dispose();
  const late=await fixture();
  late.render({center:fakePoint(15),focusRequest:2});late.ready();
  assert.equal(late.camera.length,1);late.dispose();
  const route=await fixture({route:[[29,41],[29.01,41.01]]});route.ready();
  assert.deepEqual(route.camera.map(x=>x.type),['route']);route.dispose();
});

test('Explicit focus and route framing respect reduced motion without changing the chosen zoom',async()=>{
  for(const reduce of [true,false]){
    const h=await fixture({},reduce);
    h.ready();h.maps[0].zoom=16;
    h.render({center:fakePoint(5)});
    h.render({route:[[29,41],[29.01,41.01]]});
    const duration=reduce?0:400;
    assert.deepEqual(h.camera,[{type:'focus',duration,zoom:16},{type:'route',duration}]);
    h.dispose();
  }
});

test('A replaced map cannot recenter its successor or inherit old markers',async()=>{
  const rows=places(3),h=await fixture({places:rows});h.ready();
  const initialMoves=h.moves.length;
  h.render({pack:{id:'download',style:{},bounds:{north:42,south:40,west:28,east:30}},places:rows.slice(1)});
  assert.equal(h.maps.length,2);
  assert.equal(h.live.size,0,'Do not attach new pins before the replacement map loads');
  h.maps[0].emit('moveend');
  assert.equal(h.moves.length,initialMoves);
  h.render();h.ready();assert.equal(h.live.size,2);
  const newMoves=h.moves.length;
  h.maps[1].emit('moveend');assert.equal(h.moves.length,newMoves+1);
  h.dispose();assert.equal(h.live.size,0);
});
