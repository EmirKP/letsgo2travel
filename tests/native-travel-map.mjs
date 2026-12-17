import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync('mobile/src/components/NativeTravelMapCanvas.tsx', 'utf8'), {
  fileName: 'NativeTravelMapCanvas.tsx',
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));
const center = { latitude: 41.011, longitude: 28.975 };
const route = [[28.975, 41.011], [28.98, 41.02]];
const place = { ...center, id: 'node/1', name: 'Topkapı Sarayı', category: 'palace', privateNote: 'not a map label' };
const rect = (left,top,width,height) => ({ left, top, width, height, right:left+width, bottom:top+height });
const box = bounds => ({ getBoundingClientRect:()=>bounds });

function fixture(options={}) {
  const calls = [], hidden = [], events = [], timers = new Map(), frames = new Map();
  const observers = [], slots = [], effects = [];
  let callback, removed = false, id = 0, cursor = 0, theme = 'light', refresh, blocked = false;
  const eventsFor = () => {
    const handlers = new Map();
    return {
      addEventListener(key,handler){handlers.set(key,handler);},
      removeEventListener(key,handler){if(handlers.get(key)===handler)handlers.delete(key);},
      dispatch(key){handlers.get(key)?.();},handlers,
    };
  };
  const viewport={...eventsFor(),offsetLeft:0,offsetTop:0,width:390,height:844};
  const motion={...eventsFor(),matches:false};
  const window={...eventsFor(),visualViewport:viewport,matchMedia:()=>motion,
    getComputedStyle:()=>({borderTopLeftRadius:'14px'}),
    requestAnimationFrame(fn){frames.set(++id,fn);return id;},cancelAnimationFrame:n=>frames.delete(n),
    setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout:n=>timers.delete(n),
  };
  const body = {};
  const document={...eventsFor(),body,visibilityState:'visible',querySelectorAll:()=>[],
    querySelector:selector=>selector==='.bottom-nav'?box(rect(0,760,390,84)):box(rect(0,0,390,116))};
  const canvas={
    isConnected:true, y:400,
    getBoundingClientRect(){return rect(20,this.y,350,445);},
    closest(selector){return selector==='.um-map-stage'?{querySelector:()=>box(rect(32,this.y+64,46,46))}:blocked?{}:null;},
  };
  class Observer {
    constructor(fn){this.fn=fn; observers.push(this);}
    observe(){}
    disconnect(){this.removed=true;}
  }
  const react = {
    useRef(value){return slots[cursor++]??={current:value};},
    useLayoutEffect(fn,deps){const index=cursor++;if(!deps || !slots[index])effects.push(()=>{slots[index]={cleanup:fn()};});},
  };
  const bridge = {
    async sync(data){calls.push(JSON.parse(JSON.stringify(data)));if(options.sync)await options.sync(data);},
    async hide(data){hidden.push(data);},
  };
  const imports = {
    react, 'react/jsx-runtime':{jsx:(type,props)=>({type,props})},
    '../lib/capacitor':{
      isIOSNative:()=>true,plugin:name=>!options.missing&&name==='AppleTravelMap'?bridge:null,
      async addPluginListener(name,event,fn){
        assert.equal(name,'AppleTravelMap');assert.equal(event,'travelEvent');callback=fn;
        if(options.listener)await options.listener();
        return {async remove(){removed=true;}};
      },
    },
    '../lib/id':{createId:()=> 'session'},
    '../lib/i18n':{useI18n:()=>({locale:'tr',copy:tr=>tr})},
    '../lib/theme':{getThemeSnapshot:()=>({resolved:theme}),subscribeTheme:fn=>{refresh=fn;return ()=>{refresh=null;};}},
    './journeyMapCategory':{journeyMapCategory:kind=>({symbol:kind==='palace'?'building.2.fill':'mappin',label:'Yer'})},
  };
  const exports={};
  vm.runInNewContext('(function(require,exports){'+source+'\n})',
    {window,document,ResizeObserver:Observer,MutationObserver:Observer})(name=>imports[name],exports);
  let props={center,places:[place],focusRequest:0,route,
    onSelect:p=>events.push(['select',p]),onPoint:p=>events.push(['point',p]),onMove:p=>events.push(['move',p]),
    onUnavailable:()=>events.push(['fallback'])};
  const api={
    calls,hidden,events,canvas,window,document,motion,observers,timers,
    get removed(){return removed;},
    render(patch){
      props={...props,...patch};cursor=0;
      const tree=exports.NativeTravelMapCanvas(props);
      assert.match(tree.props.className,/um-canvas-wrap um-apple-map/);
      tree.props.children.props.ref.current=canvas;
      effects.splice(0).forEach(run=>run());
    },
    async flush(){await tick();const queued=[...frames.values()];frames.clear();queued.forEach(fn=>fn());await tick();},
    block(value){blocked=value;observers.forEach(o=>o.fn());},
    theme(value){theme=value;refresh();},
    emit(event){callback({sessionId:'session',...event});},
    cleanup(){slots.forEach(slot=>slot?.cleanup?.());},
  };
  api.render(options.props);
  return api;
}

test('Tools MapKit keeps the full camera frame and masks location, header and footer while scrolling', async()=>{
  const h=fixture();await h.flush();
  const [initial]=h.calls;
  assert.deepEqual(initial.layout.frame,{x:20,y:400,width:350,height:445,viewportWidth:390});
  assert.equal(initial.layout.clipTop,116);
  assert.equal(initial.layout.clipBottom,760);
  assert.deepEqual(initial.layout.occlusions,[{x:32,y:464,width:46,height:46,radius:14}]);
  assert.deepEqual(initial.pins,[{...center,id:place.id,name:place.name,categorySymbol:'building.2.fill'}]);
  assert.deepEqual(initial.route,route);
  assert.equal(initial.model.zoomIn,'Yakınlaştır');
  for(let i=0;i<30;i++){h.canvas.y-=12;h.window.dispatch('scroll');}
  await h.flush();
  assert.equal(h.calls.length,2);
  const layout=h.calls[1];
  assert.equal(layout.layout.frame.y,40);
  assert.equal(layout.layout.frame.height,445);
  assert.equal(layout.layout.occlusions[0].y,104);
  for(const field of ['route','pins','model'])assert.ok(!(field in layout));
  h.window.dispatch('scroll');await h.flush();assert.equal(h.calls.length,2);
  h.block(true);await h.flush();assert.equal(h.calls.at(-1).layout,null);
  h.emit({kind:'select',id:place.id});assert.deepEqual(h.events,[]);
  h.render({selectedId:place.id,route:undefined});await h.flush();assert.equal(h.calls.length,3);
  h.block(false);await h.flush();assert.equal(h.calls.at(-1).model.selectedId,place.id);
  assert.deepEqual(h.calls.at(-1).route,[]);
  h.cleanup();assert.equal(h.removed,true);assert.equal(h.timers.size,0);
  assert.equal(h.window.handlers.size,0);assert.equal(h.document.handlers.size,0);
  assert.ok(h.observers.every(o=>o.removed));
  assert.equal(h.hidden[0].sessionId,initial.sessionId);
});

test('Native events are bounded, session-specific and use current selection and pin mode',async()=>{
  const h=fixture();await h.flush();
  h.emit({kind:'select',id:place.id,sessionId:'old'});
  h.emit({kind:'select',id:'unknown'});
  h.emit({kind:'point',...center});
  h.emit({kind:'move',latitude:40,longitude:181});
  h.emit({kind:'move',latitude:'40',longitude:30});
  assert.equal(h.events.length,0);
  const latest={...place,name:'Yeni ad'};
  h.render({places:[latest],pinMode:true,location:center,focusRequest:2});
  h.theme('dark');h.motion.matches=true;h.motion.dispatch('change');await h.flush();
  const {model}=h.calls.at(-1);
  assert.equal(model.focus,2);assert.equal(model.dark,true);assert.equal(model.reduceMotion,true);
  assert.equal(model.pinMode,true);assert.deepEqual(model.location,center);
  assert.ok(!('route' in h.calls.at(-1)));
  h.emit({kind:'select',id:place.id});h.emit({kind:'move',...center});h.emit({kind:'point',...center});
  assert.deepEqual(JSON.parse(JSON.stringify(h.events)),[['point',center],['move',center],['point',center]]);
  h.render({pinMode:false});await h.flush();
  h.emit({kind:'select',id:place.id});
  assert.deepEqual(JSON.parse(JSON.stringify(h.events.at(-1))),['select',latest]);
  h.cleanup();h.emit({kind:'move',...center});assert.equal(h.events.length,4);
});

test('An offscreen canvas does no bridge work and GPS updates do not rebuild or transmit pin geometry',async()=>{
  let reads=0;
  const marker={...place,get name(){reads++;return place.name;}};
  const h=fixture({props:{places:[marker]}});
  h.canvas.y=900;await h.flush();
  assert.equal(h.calls.length,0);assert.equal(reads,0);
  h.canvas.y=170;h.window.dispatch('scroll');await h.flush();
  assert.equal(h.calls.length,1);assert.equal(reads,1);
  for(let i=0;i<10;i++){
    h.render({location:{...center,longitude:28.975+i/1000}});await h.flush();
    assert.ok(!('pins' in h.calls.at(-1)));assert.ok(!('route' in h.calls.at(-1)));
  }
  assert.equal(reads,1);
  h.document.visibilityState='hidden';h.document.dispatch('visibilitychange');await h.flush();
  assert.equal(h.calls.at(-1).layout,null);
  h.document.visibilityState='visible';h.document.dispatch('visibilitychange');await h.flush();
  assert.equal(h.calls.at(-1).layout.frame.y,170);
  h.cleanup();
});

test('Selected personal places outside the cap remain accessible without exposing unrelated fields',async()=>{
  const places=Array.from({length:400},(_,index)=>({...place,id:'personal/'+index}));
  const h=fixture({props:{places,selectedId:'personal/393'}});await h.flush();
  const {pins}=h.calls[0];assert.equal(pins.length,350);
  assert.equal(pins.at(-1).id,'personal/393');assert.equal(pins.at(-1).categorySymbol,'mappin');
  assert.ok(!JSON.stringify(pins).includes('privateNote'));
  h.cleanup();
});

test('Registration, late bridge completion and initial errors cannot resurrect a retired map',async()=>{
  const missing=fixture({missing:true});assert.deepEqual(missing.events,[['fallback']]);missing.cleanup();
  let resume;
  const pending=fixture({listener:()=>new Promise(resolve=>{resume=resolve;})});
  pending.cleanup();resume();await pending.flush();
  assert.equal(pending.removed,true);assert.equal(pending.calls.length,0);
  const started=fixture({sync:()=>new Promise(resolve=>{resume=resolve;})});await started.flush();
  started.window.dispatch('scroll');await started.flush();
  assert.equal(started.calls.length,1);
  for(const expire of started.timers.values())expire();
  resume();await started.flush();started.emit({kind:'error'});
  assert.deepEqual(started.events,[['fallback']]);assert.equal(started.hidden[0].sessionId,'session');started.cleanup();
  const h=fixture();await h.flush();h.emit({kind:'error'});h.emit({kind:'error'});
  assert.deepEqual(h.events,[['fallback']]);h.cleanup();
});

test('The embedded MapKit plugin is in the app target, scoped to its own session, with no native GPS requests',()=>{
  const swift=readFileSync('ios/App/App/AppleTravelMapPlugin.swift','utf8');
  const controller=readFileSync('ios/App/App/MainViewController.swift','utf8');
  const project=readFileSync('ios/App/App.xcodeproj/project.pbxproj','utf8');
  assert.match(controller,/registerPluginInstance\(travelMap\)/);
  const entry=project.match(/([A-F0-9]{24}) \/\* AppleTravelMapPlugin.swift in Sources \*\/ = \{isa = PBXBuildFile; fileRef = ([A-F0-9]{24})/);
  assert.ok(entry);
  assert.ok(project.split('/* Begin PBXSourcesBuildPhase section */')[1].split('/* End PBXSourcesBuildPhase section */')[0].includes(entry[1]));
  assert.ok(project.split('/* Begin PBXGroup section */')[1].split('/* End PBXGroup section */')[0].includes(entry[2]));
  assert.match(swift,/generation == self.generation && self.session == session && revision > self.revision/);
  assert.match(swift,/full.intersection\(web.bounds\).intersection\(clip\)/);
  assert.match(swift,/wrapper.setOcclusions\(layout.holes/);
  assert.match(swift,/mapCoordinate\(\["longitude": pair\[0\], "latitude": pair\[1\]\]\)/);
  assert.match(swift,/mapView === map, !rendered, initialFailure == nil/);
  assert.match(swift,/reason.code == NSURLErrorCancelled/);
  assert.doesNotMatch(swift,/CLLocationManager|showsUserLocation = true|requestWhenInUseAuthorization/);
});
