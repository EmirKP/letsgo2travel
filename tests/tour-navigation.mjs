import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const require=createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {awayFromPath,movement,routeSignal}=require('../mobile/src/lib/tourNavigation.ts');
const {appendFix,traceFile,traceRows,frameReport,MAX_SAMPLES}=require('../mobile/src/lib/walkTrace.ts');
test('Walk recording drops noise, splits gaps, caps samples and exports no user or time data',()=>{
  const fixes=[],point={latitude:41.011137,longitude:29.006945};
  assert.equal(appendFix(fixes,point,65,1),false);
  assert.equal(appendFix(fixes,point,12,1),true);
  assert.equal(appendFix(fixes,point,10,11001),false);
  assert.equal(appendFix(fixes,{...point,latitude:41.01135},10,15001),true);
  assert.equal(appendFix(fixes,{...point,latitude:41.0116},8,92001),true);
  const file=traceFile(fixes);
  assert.equal(file.match(/<trkseg>/g).length,2);
  assert.equal(file.match(/<trkpt /g).length,3);
  assert.doesNotMatch(file,/41\.011137|92001|<time>|owner/i);
  assert.equal(traceRows(fixes),'1,41.0111,29.0069\n0,41.0114,29.0069\n1,41.0116,29.0069');
  assert.equal(appendFix(new Array(MAX_SAMPLES),point,10,99999),false);
  assert.equal(frameReport([]),null);
  assert.deepEqual(frameReport([0,10,20,30,100]),{fps:40,p95:70,slow:1});
});
const {partyCipher,newPartyCode,partyExpiry,partyName}=require('../mobile/src/lib/journeyParty.ts');


// Exercise the real hooks with a deterministic foreground clock. No device
// permission, provider, live position or storage service is touched.
function walkingHarness(platform='ios',low=false) {
  const emitted={},slots=[],queue=[],timers=new Map(),delays=new Map(),frames=new Map(),intervals=new Map();
  let i=0,id=0,now=200000,watch,policy;
  const battery=Object.assign(new EventTarget(),{level:low ? .16 : .64,charging:false});
  const react={
    useRef(value){return slots[i++]??={current:value};},
    useState(value){
      const slot=slots[i++]??={value:typeof value==='function'?value():value};
      return [slot.value,update=>{slot.value=typeof update==='function'?update(slot.value):update;}];
    },
    useEffect(run,deps){
      const slot=slots[i++]??={};
      if(!slot.deps||deps.some((dep,j)=>!Object.is(dep,slot.deps[j]))){
        queue.push(()=>{slot.release?.();slot.release=run();slot.deps=deps;});
      }
    },
  };
  const appListeners=new Set();
  const window=Object.assign(new EventTarget(),{
    setTimeout(fn,delay){timers.set(++id,fn);delays.set(id,delay);return id;},clearTimeout(key){timers.delete(key);delays.delete(key);},
    setInterval(fn){intervals.set(++id,fn);return id;},clearInterval(key){intervals.delete(key);},
  });
  const context={
    window,document:Object.assign(new EventTarget(),{visibilityState:'visible'}),
    Date:{now:()=>now},performance:{now:()=>now},
    requestAnimationFrame(fn){frames.set(++id,fn);return id;},cancelAnimationFrame(key){frames.delete(key);},
    navigator:{getBattery:async()=>battery,geolocation:{
      watchPosition(update,fail,options){watch={update,fail};policy=options;return ++id;},clearWatch(){watch=undefined;},
    }},
  };
  const modules={
    react,'./tourNavigation':{movement},'../../../lib/travel-assistant/places':require('../lib/travel-assistant/places.ts'),
    './capacitor':{isNativePlatform:()=>true,isIOSNative:()=>platform==='ios',plugin:()=>({mapPower:async()=>({conserve:low})}),
      async addPluginListener(plugin,event,fn) {
        assert.equal(plugin,'App');assert.equal(event,'appStateChange');
        appListeners.add(fn);
        return {async remove(){appListeners.delete(fn);}};
      }},
  };
  const visibility=ts.transpileModule(readFileSync('mobile/src/lib/journeyVisibility.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  runInNewContext('(function(require,exports){'+visibility+'})',context)(key=>modules[key],modules['./journeyVisibility']={});
  const code=ts.transpileModule(readFileSync('mobile/src/lib/journeyTour.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  runInNewContext('(function(require,exports){'+code+'})',context)(key=>modules[key],emitted);
  const render=(fn,...args)=>{i=0;const output=fn(...args);while(queue.length)queue.shift()();return output;};
  const stop={id:'gate',latitude:0,longitude:0};
  return {
    transport:emitted.stopTransportLink,
    location:(conserve=false,visible=true,target=stop,run='run')=>render(emitted.useTourLocation,true,visible,'day-1',run,conserve,target),
    delays,
    play:(paused=false)=>render(emitted.useTourPlayback,true,true,paused,false),
    guide:()=>render(()=>{
      const playback=emitted.useTourPlayback(false,true,false,false);
      return emitted.useTourLocation(true,playback.visible,'day-1','run',playback.conserve,stop);
    }),
    appListeners, active:isActive=>appListeners.forEach(fn=>fn({isActive})),
    page:event=>window.dispatchEvent(new Event(event)),
    get watch(){return watch;},get policy(){return policy;},battery,intervals,frames,timers,
    push:(meters,after=1000,accuracy=6,heading=0)=>{
      now+=after;
      watch.update({coords:{latitude:meters/111195,longitude:0,accuracy,heading,speed:1},timestamp:now});
    },
    frame:ms=>{now+=ms;const callbacks=[...frames.values()];frames.clear();callbacks.forEach(fn=>fn(now));},
    dispose:()=>slots.forEach(slot=>slot?.release?.()),
  };
}

test('Pausing the app alone stops preview ticks and power polling until the page and app both return',async()=>{
  const h=walkingHarness();
  try{
    h.play().setMapReady(true);h.play();h.frame(50);
    const progress=h.play().progress;
    assert.equal(h.frames.size,1);assert.equal(h.intervals.size,1);
    h.active(false);
    assert.equal(h.play().visible,false);
    assert.equal(h.frames.size,0);assert.equal(h.intervals.size,0);
    h.page('pageshow');h.frame(30000);
    assert.equal(h.play().progress,progress);
    h.page('pagehide');h.active(true);
    assert.equal(h.play().visible,false);
    h.page('pageshow');
    assert.equal(h.play().visible,true);
    assert.equal(h.frames.size,1);assert.equal(h.intervals.size,1);
    h.frame(40);assert.ok(h.play().progress>progress);
  }finally{h.dispose();}
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.appListeners.size,0);
});

for(const platform of ['ios','android']){
  test(platform+' GPS stops on app suspension without a DOM visibility event and cannot resume by itself',async()=>{
    const h=walkingHarness(platform);
    try{
      h.guide().toggle();h.guide();h.push(120);
      assert.ok(h.guide().location);
      const old=h.watch;
      h.active(false);
      assert.equal(h.guide().enabled,false);
      assert.equal(h.watch,undefined);assert.equal(h.timers.size,0);
      old.update({coords:{latitude:.003,longitude:0,accuracy:5},timestamp:201500});
      h.active(true);
      assert.equal(h.guide().location,undefined);assert.equal(h.watch,undefined);
      h.guide().toggle();h.guide();
      assert.ok(h.watch);assert.equal(h.guide().location,undefined);
      h.page('pagehide');h.guide();assert.equal(h.watch,undefined);
    }finally{h.dispose();}
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.appListeners.size,0);
  });
}

test('Next-stop transit and driving links send only the target to the chosen map provider',()=>{
  const {transport}=walkingHarness();
  for (const [mode,flag] of [['walking','w'],['transit','r'],['driving','d']]){
    const dest={latitude:48.85,longitude:2.35};
    const apple=new URL(transport(dest,false,mode)), google=new URL(transport(dest,true,mode));
    assert.equal(apple.hostname,'maps.apple.com');
    assert.deepEqual(Object.fromEntries(apple.searchParams),{dirflg:flag,daddr:'48.85,2.35'});
    assert.equal(google.hostname,'www.google.com');
    assert.deepEqual(Object.fromEntries(google.searchParams),{api:'1',travelmode:mode,destination:'48.85,2.35'});
  }
  assert.equal(transport({latitude:400,longitude:20},true,'driving'),'');
});

test('Foreground GPS coalesces jitter but preserves turns, accuracy changes, approach and real expiry',()=>{
  const h=walkingHarness();
  try{
    assert.equal(h.location().enabled,false);
    assert.equal(h.watch,undefined);
    h.location().toggle();h.location();
    assert.equal(h.policy.enableHighAccuracy,true);
    h.push(146);
    const first=h.location();
    assert.ok(first.location);assert.equal(first.approaching,false);
    for(let i=0;i<5;i++){h.push(146+i*.18,900);assert.equal(h.location().location,first.location);}
    h.push(146,500,6,90);assert.equal(h.location().heading,90);
    h.push(146,500,37);assert.equal(h.location().accuracy,37);
    h.push(146);h.push(116,10000);h.push(88,10000);assert.equal(h.location().approaching,false);
    h.push(82,3000);assert.equal(h.location().approaching,true);
    h.push(84);assert.equal(h.location().approaching,true);
    assert.equal(h.location(false,true,{id:'another',latitude:0,longitude:0}).approaching,false);
    assert.equal(h.timers.size,1);
    [...h.timers.values()][0]();assert.equal(h.location().location,undefined);assert.equal(h.location().failed,true);
    h.push(80);assert.ok(h.location().location);
    h.location(false,false);assert.equal(h.watch,undefined);assert.equal(h.timers.size,0);
  }finally{h.dispose();}
});

test('Re-rendering the guide cannot turn a rejected GPS fix into a later walking sample',()=>{
  const h=walkingHarness(), track=[];
  const save=()=>{
    const {location,accuracy,measuredAt}=h.location();
    return appendFix(track,location,accuracy,measuredAt);
  };
  try{
    h.location().toggle();h.location();
    h.push(140);assert.equal(save(),true);
    h.push(160,1000);assert.equal(save(),false);
    const stamp=h.location().measuredAt;
    h.frame(6500);
    assert.equal(h.location().measuredAt,stamp);
    assert.equal(save(),false);
    h.push(180,5000);assert.equal(save(),true);
    assert.equal(track.length,2);
    assert.equal(h.location(false,false).measuredAt,undefined);
    assert.equal(h.watch,undefined);
  }finally{h.dispose();}
});

test('A cold start beside the stop or an inaccurate jump never starts a camera approach',()=>{
  const h=walkingHarness();
  try {
    h.location().toggle();h.location();h.push(35);
    assert.equal(h.location().approaching,false);
    h.push(146,9000,60);h.push(35);
    assert.equal(h.location().approaching,false);
    h.push(151);h.push(83);assert.equal(h.location().approaching,false,'a teleport is not a walk');
    const before=h.location();
    h.location(true);assert.equal(h.policy.enableHighAccuracy,false);
    assert.equal(h.location(true).location,before.location);
    assert.equal(h.location(true).focusKey,before.focusKey);
    assert.equal(h.timers.size,1);
    h.push(155);h.push(83,30000);assert.equal(h.location(true).approaching,false);
  }finally{h.dispose();}
});

test('Changing power mode mid-walk retains the last real movement segment',()=>{
  const h=walkingHarness();
  try{
    h.location().toggle();h.location();h.push(150);
    h.location(true);h.push(135,6000);
    assert.equal(h.location(true).walkedMeters,15);
    h.location(false);h.push(120,6000);
    assert.equal(h.location(false).walkedMeters,30);
  }finally{h.dispose();}
});

test('An accurate suppressed fix still sets the real expiry across power modes, without accepting older fixes',()=>{
  const h=walkingHarness();
  try{
    h.location().toggle();h.location();h.push(140);
    const point=h.location().location;
    h.push(140.1,5000);
    assert.equal(h.location().location,point);
    h.frame(1500);
    h.location(true);
    assert.deepEqual([...h.delays.values()],[28500]);
    h.watch.update({coords:{latitude:0,longitude:0,accuracy:5},timestamp:203000});
    assert.equal(h.location(true).location,point);
    assert.deepEqual([...h.delays.values()],[28500]);
  }finally{h.dispose();}
});

test('Restarting a walk on the same day cannot expose the previous fix or reactivate tracking',()=>{
  const h=walkingHarness();
  try{
    h.location().toggle();h.location();h.push(140);h.push(125,6000);
    const old=h.watch;
    assert.ok(h.location().location);
    const restarted=h.location(false,true,undefined,'restart');
    assert.equal(restarted.location,undefined);
    assert.equal(restarted.enabled,false);
    assert.equal(restarted.walkedMeters,0);
    assert.equal(h.watch,undefined);
    old.update({coords:{latitude:0,longitude:0,accuracy:5},timestamp:208000});
    assert.equal(h.location(false,true,undefined,'restart').location,undefined);
  }finally{h.dispose();}
});

test('Power saving disables playback on iOS and Android, and listeners stop with the screen',async()=>{
  for(const platform of ['ios','android']){
    const h=walkingHarness(platform,true);
    try{
      h.play();await new Promise(resolve=>setImmediate(resolve));
      const state=h.play();assert.equal(state.conserve,true);assert.equal(state.running,false);
      assert.equal(h.frames.size,0);
      if(platform==='android'){
        h.battery.charging=true;h.battery.dispatchEvent(new Event('chargingchange'));assert.equal(h.play().conserve,false);
      }else assert.equal(h.intervals.size,1);
      h.play(true);assert.equal(h.intervals.size,0);
    }finally{h.dispose();}
  }
});

test('Preview updates at display-paced intervals and never accumulates time while paused',async()=>{
  const h=walkingHarness('ios');
  try{
    h.play().setMapReady(true);h.play();
    h.frame(16);assert.equal(h.play().progress,0);
    h.frame(17);assert.equal(h.play().progress,33/10000);
    h.play().pause();h.play();assert.equal(h.frames.size,0);
    h.frame(7000);assert.equal(h.play().progress,33/10000);
    h.play().pause();h.play();h.frame(34);assert.equal(h.play().progress,67/10000);
  }finally{h.dispose();}
});

test('A replacement map suspends the preview clock until ready, with the same bounded wait as launch',()=>{
  const h=walkingHarness('ios');
  try{
    h.play().setMapReady(true);h.play();h.frame(50);
    h.play().setMapReady(undefined);
    const waiting=h.play();
    assert.equal(waiting.running,true);assert.equal(waiting.waiting,true);
    assert.equal(h.frames.size,0);assert.equal(h.timers.size,1);
    h.frame(2000);assert.equal(waiting.clock.read(),.005);
    waiting.setMapReady(true);h.play();
    assert.equal(h.timers.size,0);h.frame(50);assert.equal(waiting.clock.read(),.01);
    waiting.setMapReady(undefined);h.play();
    assert.equal(h.timers.size,1);
    [...h.timers.values()][0]();
    assert.equal(h.play().running,false);
    waiting.setMapReady(true);assert.equal(h.play().running,false);
  }finally{h.dispose();}
});

test('The preview clock publishes samples without a parent render and detaches on skip or unmount',()=>{
  const h=walkingHarness('ios');
  try{
    h.play().setMapReady(true);
    const player=h.play(), seen=[];
    const off=player.clock.subscribe(()=>seen.push(player.clock.read()));
    h.frame(33);h.frame(33);h.frame(33);
    assert.deepEqual(seen,[.0033,.0066,.0099]);
    player.pause();h.play();h.frame(600);
    assert.equal(seen.length,3);
    player.pause();h.play();h.frame(33);
    assert.equal(seen.at(-1),.0132);
    player.skip();h.play();h.frame(600);
    assert.equal(h.frames.size,0);
    assert.equal(seen.length,4);
    player.replay();assert.equal(seen.at(-1),0);
    assert.equal(h.play().clock,player.clock);
    off();h.frame(33);
    assert.equal(player.clock.read(),.0033);assert.equal(seen.at(-1),0);
  }finally{h.dispose();}
  assert.equal(h.frames.size,0);
});

test('Only plausible walks count. Jitter, large gaps, bad accuracy and jumps never accumulate',()=>{
  const fix={latitude:0,longitude:0,accuracy:6,at:1000};
  const east={...fix,longitude:.0001,at:10000};
  const leg=movement(fix,east);
  assert.ok(leg.meters>11&&leg.meters<12);
  assert.equal(leg.heading,90);
  assert.equal(movement(fix,{...east,longitude:.00002}),'still');
  for(const change of [{at:1000},{at:50000},{at:2500},{accuracy:78}])
    assert.equal(movement(fix,{...east,...change}),undefined);
});
test('Check the closest part of each map polyline, without bridging legs or wrapping around the globe',()=>{
  const path=(...coordinates)=>({coordinates});
  const p={latitude:0,longitude:0};
  assert.equal(awayFromPath(p,[]),false);
  assert.equal(awayFromPath(p,[path([0,-.1],[0,.1])]),false);
  assert.equal(awayFromPath(p,[path([0,-.1],[0,-.01]),path([0,.01],[0,.1])]),true);
  assert.equal(awayFromPath({...p,longitude:180},[path([0,179.99],[0,-179.99])]),false);
});
test('An off-route alert needs two consecutive fixes on the same target and resets when near',()=>{
  let state=routeSignal(undefined,'one',105,true);
  assert.equal(state.outside,1);
  assert.equal(routeSignal(state,'two',100,true).outside,1);
  state=routeSignal(state,'one',100,true);
  assert.equal(state.outside,2);
  state=routeSignal(state,'one',53,true);
  assert.equal(state.outside,0);assert.equal(state.near,true);
  assert.equal(routeSignal(state,'one',78,true).near,true);
  assert.equal(routeSignal(state,'one',98,true).near,false);
});
test('Ephemeral groups reject expired and malformed codes, forged or stale fixes and cross-group payloads',async()=>{
  const code=newPartyCode(),expiry=partyExpiry(code);
  assert.ok(expiry>Date.now()+3500000);
  assert.equal(partyExpiry(code,expiry),0);
  assert.equal(partyExpiry(code+'!'),0);
  assert.equal(partyName('  T\u200eest\n'),'Test');
  const a=await partyCipher(code),b=await partyCipher(code),other=await partyCipher(newPartyCode());
  assert.equal(a.topic,b.topic);
  assert.notEqual(a.topic,other.topic);
  assert.ok(!a.topic.includes(code.slice(-22)));
  const fix={id:'0123456789abcdef',name:'Companion',at:Date.now(),latitude:1.25,longitude:2.5};
  const encrypted=await a.seal(fix);
  assert.notEqual(await a.seal(fix),encrypted);
  assert.deepEqual(await b.read(encrypted),fix);
  assert.equal(await other.read(encrypted),undefined);
  assert.equal(await b.read((encrypted[0]==='a'?'b':'a')+encrypted.slice(1)),undefined);
  for(const patch of [{name:''},{at:Date.now()-24000},{at:Date.now()+50000},{longitude:181},{id:'a'}])
    assert.equal(await b.read(await a.seal({...fix,...patch})),undefined);
});
test('All featured models include four original stories, visit times, photo attribution and source links',()=>{
  const {landmarkStories}=require('../mobile/src/lib/landmarkStories.ts');
  const guides=require('../mobile/src/data/journeyGuides.json');
  assert.ok(Object.keys(guides).length>=55);
  for(const [key,item] of Object.entries(guides)){
    for(const lang of ['tr','en','ro','sq'])assert.ok(landmarkStories[key]?.[lang]?.trim().length>32,key+':'+lang);
    assert.ok(item.minutes>0&&item.image.credit&&item.image.license);
    for(const link of [item.image.url,item.image.source,item.image.terms])assert.equal(new URL(link).protocol,'https:');
  }
});
