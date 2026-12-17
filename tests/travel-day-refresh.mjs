import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true, moduleTypes:{'**':'cjs'}, compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const travel = require('../mobile/src/lib/travelDay.ts');
const source = ts.transpileModule(readFileSync('mobile/src/hooks/useTravelDay.ts','utf8'), {
  compilerOptions: { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 },
}).outputText;

const now = Date.parse('2026-12-16T20:00:00Z');
const city = {code:'CDG',countryCode:'FR',name:'Paris',center:{latitude:48.85,longitude:2.34}};
const trip = {id:'trip',userId:'owner',status:'active',startDate:'2026-12-15',endDate:'2026-12-17',
  destinationCity:'Paris',destinationIata:'CDG',destinationCode:'FR'};
const route = {id:'plan',city:'Paris',center:city.center,dayCount:3,startDate:trip.startDate,
  stops:['Louvre','Orsay','Montmartre'].map((name,i)=>({id:name,place:{name},day:i+1,order:0}))};
const details = {ownerId:trip.userId,tripId:trip.id,route:{route:{mapJourney:route}},
  budget:{displayTotal:600,displayCurrency:'EUR',city:'Paris',countryCode:'FR',estimate:{days:3}}};
const workspace = {trip:{id:trip.id},members:[{userId:trip.userId}],budget:{currency:'EUR',targetAmount:300},
  expenses:[{spentAt:'2026-12-16',amount:23,currency:'EUR'}]};
const settle = ()=>new Promise(resolve=>setImmediate(resolve));

// Run the actual hook and travel-day projection. Network completion and device
// events are explicit so assertions can target the intermediate frames.
function fixture() {
  const slots=[], reads=[], groups=[], cached=[];
  let i, effects, time=now, timer, resume;
  const changed=(index,deps)=>!slots[index]||deps.some((v,n)=>!Object.is(v,slots[index].deps[n]));
  const react = {
    useRef(initial) {
      const index=i++;
      return slots[index]??={current:initial};
    },
    useState(initial) {
      const index=i++;
      if (!(index in slots)) slots[index]={value:typeof initial==='function'?initial():initial};
      const slot=slots[index];
      return [slot.value,next=>{slot.value=typeof next==='function'?next(slot.value):next;}];
    },
    useEffect(fn,deps) {
      const index=i++;
      if (changed(index,deps)) effects.push(()=>{
        slots[index]?.stop?.();
        slots[index]={deps,stop:fn()};
      });
    },
    useMemo(fn,deps) {
      const index=i++;
      if(changed(index,deps)) slots[index]={deps,value:fn()};
      return slots[index].value;
    },
  };
  const events=new EventTarget();
  events.setInterval=fn=>{timer=fn;};
  events.clearInterval=()=>{timer=undefined;};
  const wait=(list,args)=>new Promise((resolve,reject)=>list.push({args,resolve,reject}));
  const imports={
    react,
    '../lib/travelDay':travel,
    '../lib/mapJourneyStorage':{readMapJourneys:()=>({items:[]})},
    '../lib/journeyProgress':{readStoredJourneyProgress:()=>[],subscribeJourneyProgress:()=>()=>{}},
    '../lib/accountResume':{onAccountResume:fn=>{resume=fn;return ()=>{resume=undefined;};}},
    '../lib/activeTripContext':{useActiveTripContext:()=>null},
    '../data/artwork':{destinationArtwork:()=>''},
    '../lib/cockpitJourney':{readCockpitJourney:(...args)=>wait(reads,args)},
    '../lib/tripCollaboration':{getTripCollaboration:(...args)=>wait(groups,args)},
    '../lib/offlineTrips':{readOfflineTripDetails:()=>details,cacheTripDetails:(...args)=>cached.push(args)},
  };
  const exports={};
  vm.runInNewContext('(function(require,exports){'+source+'\n})',{
    window:events,document:{hidden:false},AbortController,TypeError,
    Date:class extends Date {static now(){return time;}},
  })(id=>imports[id],exports);
  const props={owner:'owner',rows:[trip],token:'local',catalog:[city],refresh:0,offline:false};
  function render(update) {
    Object.assign(props,update);
    i=0;
    effects=[];
    const value=exports.useTravelDay(props.catalog,props.owner,props.token,props.rows,props.refresh,props.offline);
    effects.forEach(run=>run());
    return value;
  }
  async function ready() {
    assert.equal(render().loading,true);
    reads[0].resolve(details);
    await settle();
    groups[0].resolve(workspace);
    await settle();
    const view=render();
    assert.equal(view.next.id,'Orsay');
    assert.equal(view.budget.kind,'group');
    assert.equal(view.budget.spent,2300);
  }
  return {render,reads,groups,cached,ready,resume:()=>resume(),advance:t=>{time=t;timer();},
    unmount:()=>slots.forEach(slot=>slot.stop?.())};
}

test('A refreshed trip list keeps the linked stop, route action and group balance throughout both reads',async()=>{
  const h=fixture();
  await h.ready();
  h.render({refresh:1});
  const changed={...trip,checklistItems:[{label:'Train'}]};
  const pending=h.render({rows:[changed]});
  assert.equal(pending.trip,changed);
  assert.equal(pending.next?.id,'Orsay');
  assert.equal(pending.intent?.journeyId,'plan');
  assert.equal(pending.loading,false);
  assert.equal(pending.budget?.spent,2300);
  assert.equal(h.reads.length,2);
  h.reads[1].resolve({...details,route:{route:{mapJourney:{...route,id:'updated'}}}});
  await settle();
  const linked=h.render();
  assert.equal(linked.intent.journeyId,'updated');
  assert.equal(linked.budget.kind,'group');
  h.groups[1].resolve({...workspace,expenses:[]});
  await settle();
  assert.equal(h.render().budget.spent,0);
});

test('Resume does not briefly replace a group balance with a personal estimate',async()=>{
  const h=fixture();
  await h.ready();
  h.resume();
  h.render();
  h.reads[1].resolve(details);
  await settle();
  assert.equal(h.render().budget?.kind,'group');
  h.groups[1].reject(new Error('workspace unavailable'));
  await settle();
  assert.equal(h.render().budget.kind,'estimate');
});

test('A new trip, new dates, a changed destination or lost login cannot reuse a stale card',async()=>{
  for (const row of [{...trip,id:'elsewhere'},{...trip,startDate:'2026-12-16'},
    {...trip,destinationCity:'Nice',destinationIata:'NCE'},{...trip,userId:'new-owner'}]){
    const h=fixture();
    await h.ready();
    const view=h.render({rows:[row],owner:row.userId});
    assert.equal(view.next,undefined);
    assert.equal(view.budget,undefined);
    assert.equal(view.loading,true);
  }
  const h=fixture();
  await h.ready();
  const signedOut=h.render({token:undefined});
  assert.equal(signedOut.plan,undefined);
  assert.equal(signedOut.budget,undefined);
  assert.equal(h.render({token:'new-session'}).plan,undefined);
});

test('Late reads never repopulate removed trips and an authorization error clears the previous details',async()=>{
  const h=fixture();
  await h.ready();
  h.resume();
  h.render();
  assert.equal(h.render({rows:[]}),null);
  assert.ok(h.reads[1].args[3].aborted);
  h.reads[1].resolve(details);
  await settle();
  assert.equal(h.cached.length,1);
  assert.equal(h.render({rows:[{...trip}]}).plan,undefined);
  h.reads[2].reject({status:403});
  await settle();
  const view=h.render();
  assert.equal(view.intent,undefined);
  assert.equal(view.budget,undefined);
  assert.equal(view.loading,false);
  assert.equal(h.groups.length,1);
});

test('Local midnight changes the route day and discards yesterday’s balance before any request resolves',async()=>{
  const h=fixture();
  await h.ready();
  h.advance(Date.parse('2026-12-16T22:31:00Z'));
  h.render();
  assert.equal(h.reads.length,1);
  h.advance(Date.parse('2026-12-16T23:01:00Z'));
  const view=h.render();
  assert.equal(view.next.id,'Montmartre');
  assert.equal(view.budget,undefined);
  assert.equal(h.reads.length,2);
});

test('Offline details never show the live group balance and are replaced only by a successful fresh read',async()=>{
  const h=fixture();
  await h.ready();
  h.render({offline:true});
  await settle();
  const offline=h.render();
  assert.ok(offline.cached);
  assert.equal(offline.next.id,'Orsay');
  assert.equal(offline.budget,undefined);
  assert.equal(h.reads.length,1);
  const waiting=h.render({offline:false,rows:[{...trip}]});
  assert.ok(waiting.cached);
  assert.equal(waiting.next?.id,'Orsay');
  h.reads[1].resolve(null);
  await settle();
  assert.equal(h.render().plan,undefined);
  assert.equal(h.render().cached,false);
});

test('An online event, resume and refreshed list share an overlapping read, but a changed trip revision restarts it',async()=>{
  const h=fixture();
  h.render({offline:true});
  await settle();
  h.render({offline:false});
  h.resume();
  h.render();
  h.render({rows:[{...trip}]});
  assert.equal(h.reads.length,1);
  assert.equal(h.reads[0].args[3].aborted,false);
  h.render({rows:[{...trip,updatedAt:'2026-12-16T20:00:00Z'}]});
  assert.equal(h.reads[0].args[3].aborted,true);
  assert.equal(h.reads.length,2);
  h.reads[0].resolve(null);
  h.reads[1].resolve(details);
  await settle();
  assert.equal(h.groups.length,1);
  assert.equal(h.cached.length,1);
  h.groups[0].resolve(workspace);
  await settle();
  assert.equal(h.render().next.id,'Orsay');
  h.resume();
  h.render();
  assert.equal(h.reads.length,3);
});

test('A token change, a deliberate refresh and unmount cancel older work even for an identical itinerary',async()=>{
  const h=fixture();
  h.render();
  h.render({token:'rotated'});
  assert.equal(h.reads.length,2);
  assert.equal(h.reads[0].args[3].aborted,true);
  h.render({refresh:1});
  h.render({rows:[{...trip}]});
  assert.equal(h.reads.length,3);
  assert.equal(h.reads[1].args[3].aborted,true);
  h.unmount();
  assert.equal(h.reads[2].args[3].aborted,true);
  h.reads.forEach(read=>read.resolve(details));
  await settle();
  assert.equal(h.groups.length,0);
  assert.equal(h.cached.length,0);
});

test('A late shared-budget result cannot displace a newer account or overwrite its ongoing request',async()=>{
  const h=fixture();
  h.render();
  h.reads[0].resolve(details);
  await settle();
  h.render({owner:'another',rows:[{...trip,userId:'another'}],token:'new-owner'});
  h.groups[0].resolve(workspace);
  await settle();
  h.resume();
  const pending=h.render();
  assert.equal(h.reads.length,2);
  assert.equal(pending.next,undefined);
  assert.equal(pending.budget,undefined);
  assert.equal(pending.loading,true);
  h.reads[1].resolve(null);
  await settle();
  h.groups[1].resolve(workspace);
  await settle();
  assert.equal(h.render().budget,undefined);
});
