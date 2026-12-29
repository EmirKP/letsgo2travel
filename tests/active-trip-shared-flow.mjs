import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { realLocaleModule } from './fixtures/real-locale-modules.mjs';

const plain = value => JSON.parse(JSON.stringify(value));
const jsx = (type, props) => ({ type, props });
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...[tree.props?.children].flat(Infinity).flatMap(nodes)] : [];
const text = tree => Array.isArray(tree) ? tree.map(text).join('') : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : tree?.props ? text(tree.props.children) : '';
const find = (tree, type, check = () => true) => nodes(tree).find(node => node.type === type && check(node.props));
const button = (tree, label) => find(tree, 'button', props => text(props.children).trim() === label);
const tick = () => new Promise(resolve => setImmediate(resolve));
const dates = { isCalendarDate: value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value, localIsoDate: () => '2026-10-01' };
function load(file, imports, globals = {}) {
  const loaded = { exports: {} };
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { Date, Intl, ...globals })(name => {
    if (Object.hasOwn(imports, name)) return imports[name];
    if (name === '../lib/sharedTripInviteClient') return load('mobile/src/lib/sharedTripInviteClient.ts', {});
    if (name === '../lib/sharedTripTools') return load('mobile/src/lib/sharedTripTools.ts', {});
    if (name === './SharedItinerary') return {SharedItinerary:'SharedItinerary'};
    if (name === '../../../lib/travel-assistant/money') return load('lib/travel-assistant/money.ts', {});
    const localeModule=realLocaleModule(name);if(localeModule)return localeModule;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name.endsWith('.css')) return {};
    throw Error(`Missing fixture ${name}`);
  }, loaded, loaded.exports);
  return loaded.exports;
}
function hooks() {
  const slots = []; let cursor = 0, effects = [], dirty, component, props;
  const changed = (a,b) => !a || !b || a.length !== b.length || b.some((value,i) => !Object.is(value,a[i]));
  const memo = (fn,deps) => { const i=cursor++; if (!slots[i] || changed(slots[i].deps,deps)) slots[i]={value:fn(),deps}; return slots[i].value; };
  return { react: {
    useState(initial) { const i=cursor++; if (!slots[i]) slots[i]={value:typeof initial === 'function' ? initial() : initial}; return [slots[i].value, next => { const value=typeof next === 'function' ? next(slots[i].value) : next; if (!Object.is(value,slots[i].value)) { slots[i].value=value; dirty=true; } }]; },
    useRef(initial) { const i=cursor++; return slots[i] || (slots[i]={current:initial}); },
    useMemo:memo,useCallback:(fn,deps)=>memo(()=>fn,deps),
    useEffect(fn,deps) { const i=cursor++,old=slots[i]; if (!old || changed(old.deps,deps)) { slots[i]={...old,deps}; effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();}); } },
  }, start(fn,initial) { component=fn;props=initial;return this.render(); },
  render(next) { if(next)props={...props,...next}; for(let i=0;i<20;i++) { cursor=0;effects=[];dirty=false;const tree=component(props);effects.forEach(fn=>fn());if(!dirty)return tree; } throw Error('Unstable fixture'); },
  close() { slots.forEach(slot=>slot?.cleanup?.()); } };
}
function device() {
  const values=new Map(),listeners=new Map();let denied=false;
  const localStorage={getItem:key=>{if(denied)throw Error('blocked');return values.get(key)??null;},setItem:(key,value)=>{if(denied)throw Error('blocked');values.set(key,value);},removeItem:key=>{if(denied)throw Error('blocked');values.delete(key);}};
  const window={addEventListener:(type,fn)=>{if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener:(type,fn)=>listeners.get(type)?.delete(fn),dispatchEvent:event=>{listeners.get(event.type)?.forEach(fn=>fn(event));return true;}};
  return {values,window,deny:value=>{denied=value;},globals:{localStorage,window,CustomEvent:class {constructor(type,options){this.type=type;this.detail=options?.detail;}}}};
}
const sourceTrip = (id='trip-a') => ({id,title:'Paris trip',destinationCity:'Paris',destinationCountry:'France',destinationCode:'FRA',startDate:'2026-10-10',endDate:'2026-10-12',adults:2,children:1,rooms:1,flightPnr:'PRIVATE',latitude:48.8,providerFlight:{secret:true}});
test('Shared route only reads while open and visible, sends explicit edits once and preserves drafts on concurrent changes',async()=>{
  const h=hooks(), calls=[],intervals=new Set();
  const document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const online=new Set(),offline=new Set(),navigator={onLine:true};
  const listeners = name => {
    assert.ok(name==='online'||name==='offline');
    return name==='online'?online:offline;
  };
  const window={setInterval(fn,ms){assert.equal(ms,8000);intervals.add(fn);return fn;},clearInterval(fn){intervals.delete(fn);},confirm:()=>true,
    addEventListener(name,fn){listeners(name).add(fn);},
    removeEventListener(name,fn){listeners(name).delete(fn);}};
  let route={revision:0,role:'owner',stops:[]},rejectWrite=false;
  const requestJson=async(path,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer fake');calls.push(opts.method||'GET');
    if(opts.method==='POST'){
      const {action,tripId,revision,stops}=opts.body;
      assert.equal(action,route.revision?'replace':'create');assert.equal(tripId,'trip-a');assert.equal(revision,route.revision);
      if(rejectWrite){route={...route,revision:route.revision+1};throw {status:409};}
      route={...route,revision:revision+1,stops:plain(stops)};
    }
    return {data:plain(route)};
  };
  const {ItineraryEditor}=load('mobile/src/components/ItineraryEditor.tsx',{
    react:h.react,'../lib/api':{requestJson},'../lib/id':{createId:()=> 'stop-id'},'../lib/dates':dates,'./DateTimeField':{DateTimeField:'DateTimeField'},
  },{document,window,navigator,AbortController,encodeURIComponent});
  const {SharedItinerary}=load('mobile/src/components/SharedItinerary.tsx',{
    react:{useCallback:fn=>fn},'../lib/api':{requestJson},'./DateTimeField':{DateTimeField:'DateTimeField'},'./ItineraryEditor':{ItineraryEditor},
  });
  const click=async name=>{button(h.render(),name).props.onClick();h.render();await tick();};
  const submit=()=>find(h.render(),'form').props.onSubmit({preventDefault(){}});
  const editor=SharedItinerary({trip:sourceTrip(),accessToken:'fake',label:(_tr,en)=>en,dateText:day=>day});
  assert.equal(editor.type,ItineraryEditor);
  h.start(editor.type,editor.props);
  assert.equal(calls.length,0);await click('Shared route +');assert.deepEqual(calls,['GET']);
  assert.equal(intervals.size,1);const poll=[...intervals][0];document.visibilityState='hidden';await poll();assert.equal(calls.length,1);
  document.visibilityState='visible';await click('Create empty shared route');assert.equal(route.revision,1);
  await click('Add stop');find(h.render(),'input').props.onChange({target:{value:' Louvre '}});
  find(h.render(),'DateTimeField').props.onChange('2026-10-11');
  submit();submit();await tick();assert.deepEqual(calls,['GET','POST','POST']);
  assert.deepEqual(route.stops,[{id:'stop-id',day:'2026-10-11',title:'Louvre'}]);
  await click('Edit');find(h.render(),'input').props.onChange({target:{value:'My draft'}});rejectWrite=true;
  submit();await tick();let view=h.render();assert.match(text(view),/Route changed/);
  assert.equal(find(view,'input').props.value,'My draft');assert.equal(button(view,'Save to route'),undefined);
  assert.equal(route.stops[0].title,'Louvre');assert.equal(calls.at(-1),'GET');
  rejectWrite=false;
  const writesBefore=calls.filter(method=>method==='POST').length;
  // A teammate moved the same stop and added one while our own name edit was pending.
  const other={id:'remote',title:'Eiffel',day:'2026-10-12'};
  route={...route,revision:4,stops:[{...route.stops[0],day:'2026-10-10'},other]};
  await poll();
  await click('Continue editing draft');
  assert.equal(calls.filter(method=>method==='POST').length,writesBefore);
  assert.equal(find(h.render(),'input').props.value,'My draft');
  assert.equal(find(h.render(),'DateTimeField').props.value,'2026-10-10');
  submit();await tick();
  assert.deepEqual(route.stops,[{id:'stop-id',title:'My draft',day:'2026-10-10'},other]);
  await click('Edit');find(h.render(),'input').props.onChange({target:{value:'Museum before lunch'}});
  const requestsBeforeMerge=calls.filter(method=>method==='POST').length;
  route={...route,revision:6,stops:[{...route.stops[0],day:'2026-10-11'},other]};
  await poll();view=h.render();
  assert.match(text(view),/Team changes merged/);
  assert.equal(find(view,'DateTimeField').props.value,'2026-10-11');
  assert.equal(find(view,'input').props.value,'Museum before lunch');
  assert.equal(calls.filter(method=>method==='POST').length,requestsBeforeMerge);
  assert.ok(button(view,'Save to route'));
  route={...route,revision:7,stops:[{...route.stops[0],title:'Conflicting change'},other]};
  await poll();view=h.render();
  assert.equal(button(view,'Save to route'),undefined);
  assert.equal(find(view,'input').props.value,'Museum before lunch');
  await click('Cancel');
  await click('Edit');find(h.render(),'input').props.onChange({target:{value:'Keep notes'}});
  route={...route,revision:8,stops:[other]};
  await poll();
  assert.equal(button(h.render(),'Continue editing draft'),undefined);
  assert.equal(button(h.render(),'Save to route'),undefined);
  await click('Edit as a new stop');
  assert.equal(find(h.render(),'input').props.value,'Keep notes');
  assert.equal(button(h.render(),'Remove stop'),undefined);
  assert.deepEqual(route.stops,[other]);
  await click('Cancel');route={...route,role:'viewer',revision:9,stops:[other]};
  navigator.onLine=false;const before=calls.length;await poll();assert.equal(calls.length,before);
  assert.equal(offline.size,1);[...offline][0]();
  assert.equal(button(h.render(),'Edit'),undefined);
  assert.doesNotMatch(text(h.render()),/Eiffel/);
  assert.equal(calls.length,before);
  navigator.onLine=true;assert.equal(online.size,1);await [...online][0]();assert.equal(calls.length,before+1);
  await poll();view=h.render();assert.match(text(view),/Eiffel/);assert.equal(button(view,'Add stop'),undefined);assert.equal(button(view,'Edit'),undefined);
  await click('Shared route −');h.render();assert.equal(intervals.size,0);assert.equal(online.size,0);assert.equal(offline.size,0);h.close();
});
function uncertainRoute() {
  const h=hooks(),writes=[];
  const document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const window={setInterval(){return 1;},clearInterval(){},confirm:()=>true,addEventListener(){},removeEventListener(){}};
  let route={revision:1,role:'editor',stops:[]},sequence=0,accept=true;
  const request=async(_path,options)=>{
    if(options.method==='POST'){
      const body=plain(options.body);
      writes.push(body);
      if(body.revision!==route.revision)throw {status:409};
      if(accept)route={...route,stops:body.stops,revision:route.revision+1};
      throw {status:0};
    }
    return {data:plain(route)};
  };
  const {ItineraryEditor}=load('mobile/src/components/ItineraryEditor.tsx',{
    react:h.react,'../lib/id':{createId:()=> 'stop-'+(++sequence)},'../lib/dates':dates,
  },{document,window,navigator:{onLine:true},AbortController,encodeURIComponent});
  h.start(ItineraryEditor,{request,DateField:'DateTimeField',trip:sourceTrip(),label:(_tr,en)=>en,dateText:day=>day});
  return {
    writes,h,get route(){return route;},set accept(value){accept=value;},
    async click(name){button(h.render(),name).props.onClick();h.render();await tick();},
    fill(title){find(h.render(),'input').props.onChange({target:{value:title}});},
    async submit(){find(h.render(),'form').props.onSubmit({preventDefault(){}});await tick();},
    get title(){return find(h.render(),'input')?.props.value;},
  };
}

test('Confirmed stop after lost POST response is not offered as a second addition, even if another stop has the same name',async()=>{
  const f=uncertainRoute();
  try{
    await f.click('Shared route +');
    await f.click('Add stop');f.fill('Louvre');await f.submit();
    assert.equal(f.route.stops.length,1);
    await f.click('Refresh');
    assert.equal(f.title,undefined);
    assert.doesNotMatch(text(f.h.render()),/Couldn’t confirm/);
    f.accept=false;
    await f.click('Add stop');f.fill('Louvre');await f.submit();await f.click('Refresh');
    assert.equal(f.title,'Louvre','Same title is not proof the new stop was saved');
    assert.equal(f.writes.length,2);
    assert.equal(f.route.stops.length,1);
    f.accept=true;await f.submit();
    assert.equal(f.writes[2].stops[1].id,f.writes[1].stops[1].id,'Retry of the same addition retains its identifier');
    await f.click('Refresh');assert.equal(f.title,undefined);
  }finally{f.h.close();}
});

test('A draft changed after a missing response stays editable against the original saved ID',async()=>{
  const f=uncertainRoute();
  try{
    await f.click('Shared route +');await f.click('Add stop');f.fill('Eiffel');await f.submit();
    f.fill('Eiffel before lunch');
    await f.click('Refresh');
    assert.equal(f.title,'Eiffel before lunch');
    assert.ok(button(f.h.render(),'Remove stop'));
    await f.submit();
    assert.deepEqual(f.route.stops,[{id:'stop-1',title:'Eiffel before lunch',day:'2026-10-10'}]);
    await f.click('Refresh');assert.equal(f.title,undefined);
    await f.click('Edit');await f.click('Remove stop');await f.click('Refresh');
    assert.equal(f.title,undefined);
    assert.deepEqual(f.route.stops,[]);
  }finally{f.h.close();}
});

test('A teammate changing a newly saved stop before the author reconnects requires an explicit review',async()=>{
  const f=uncertainRoute();
  try{
    await f.click('Shared route +');await f.click('Add stop');f.fill('Pantheon');await f.submit();
    f.route.stops[0].title='Pantheon at 10';f.route.revision++;
    await f.click('Refresh');
    assert.match(text(f.h.render()),/Current stop · Pantheon at 10/);
    assert.equal(f.title,'Pantheon');
    assert.equal(button(f.h.render(),'Save to route'),undefined);
    assert.equal(f.writes.length,1);
    await f.click('Continue editing draft');
    assert.equal(f.title,'Pantheon at 10');
    assert.ok(button(f.h.render(),'Remove stop'));
  }finally{f.h.close();}
});

test('Changing request credentials hides previous route while confirming the new access level',async()=>{
  const f=uncertainRoute();
  try{
    await f.click('Shared route +');await f.click('Add stop');f.fill('Private draft');
    const next=Promise.withResolvers();
    f.h.render({request:()=>next.promise});
    assert.equal(f.title,undefined);
    next.resolve({data:{...f.route,role:'viewer'}});await tick();
    assert.equal(f.title,undefined);
    assert.equal(button(f.h.render(),'Add stop'),undefined);
    assert.equal(f.writes.length,0);
  }finally{f.h.close();}
});

test('A retry meeting a 409 after an accepted addition restores the updated draft instead of locking it',async()=>{
  const f=uncertainRoute();
  try{
    await f.click('Shared route +');await f.click('Add stop');f.fill('Orsay');await f.submit();
    f.fill('Orsay at 11');await f.submit();
    assert.deepEqual(f.route.stops,[{id:'stop-1',title:'Orsay',day:'2026-10-10'}]);
    assert.equal(f.title,'Orsay at 11');
    assert.ok(button(f.h.render(),'Save to route'));
    await f.submit();
    assert.deepEqual(f.route.stops,[{id:'stop-1',title:'Orsay at 11',day:'2026-10-10'}]);
    await f.click('Refresh');
    assert.equal(f.title,undefined);
  }finally{f.h.close();}
});

test('A direct retry of a committed addition does not leave a false conflict warning',async()=>{
  const f=uncertainRoute();
  try{
    await f.click('Shared route +');await f.click('Add stop');f.fill('Orsay');await f.submit();
    await f.submit();
    assert.equal(f.title,undefined);
    assert.doesNotMatch(text(f.h.render()),/Route changed|Couldn’t confirm/);
    assert.equal(f.route.stops.length,1);
  }finally{f.h.close();}
});

test('A later team date change merges with more typing after a confirmed but unanswered title edit',async()=>{
  const f=uncertainRoute();
  try{
    await f.click('Shared route +');await f.click('Add stop');f.fill('Louvre');await f.submit();await f.click('Refresh');
    await f.click('Edit');f.fill('Museum');await f.submit();
    f.fill('Museum at noon');
    f.route.stops[0].day='2026-10-11';f.route.revision++;
    await f.click('Refresh');
    assert.equal(f.title,'Museum at noon');
    assert.ok(button(f.h.render(),'Save to route'));
    assert.equal(find(f.h.render(),'DateTimeField').props.value,'2026-10-11');
    assert.equal(f.writes.length,2);
    await f.submit();await f.click('Refresh');
    assert.deepEqual(f.route.stops,[{id:'stop-1',title:'Museum at noon',day:'2026-10-11'}]);
    await f.click('Edit');f.fill('My new title');await f.submit();
    f.route.stops[0].title='A different title';f.route.revision++;
    await f.click('Refresh');
    assert.equal(f.title,'My new title');
    assert.equal(button(f.h.render(),'Save to route'),undefined);
    assert.match(text(f.h.render()),/Current stop · A different title/);
  }finally{f.h.close();}
});

function contextFixture() {
  const h=hooks(),d=device();
  const context=load('mobile/src/lib/activeTripContext.ts',{react:h.react,'./dates':dates,'../data/countryIso':{alpha2FromAlpha3:code=>code==='FRA'?'FR':''}},d.globals);
  return {h,d,context};
}
test('Selected trip context is owner isolated, whitelisted, calendar-valid and keeps known same-trip party counts',()=>{
  const {d,context:c}=contextFixture(),trip=c.activeTripContextFromTrip(sourceTrip());
  assert.deepEqual(plain(trip),{tripId:'trip-a',title:'Paris trip',city:'Paris',countryCode:'FR',startDate:'2026-10-10',endDate:'2026-10-12',adults:2,children:1,rooms:1});
  assert.equal(c.writeActiveTripContext('owner-a',trip),true);
  assert.equal(c.readActiveTripContext('owner-b'),null);assert.equal(c.readActiveTripContext(null),null);
  assert.doesNotMatch([...d.values.values()].join(''),/PRIVATE|latitude|providerFlight/);
  c.writeActiveTripContext('owner-a',{tripId:'trip-a',title:'Updated Paris',countryCode:'FR',startDate:'2026-10-10',endDate:'2026-10-13'});
  assert.equal(c.readActiveTripContext('owner-a').adults,2);
  c.writeActiveTripContext('owner-a',{tripId:'trip-b',title:'Day trip',countryCode:'FR',startDate:'2026-10-10',endDate:'2026-10-10'});
  assert.equal(c.readActiveTripContext('owner-a').adults,undefined);
  assert.equal(c.normalizeActiveTripContext({...trip,startDate:'2026-02-30'}),null);
  assert.equal(c.normalizeActiveTripContext({...trip,startDate:'2026-10-10garbage'}),null);
  assert.equal(c.normalizeActiveTripContext({...trip,endDate:'2026-10-09'}),null);
  c.clearActiveTripContext('owner-a','trip-a');assert.equal(c.readActiveTripContext('owner-a').tripId,'trip-b');
  c.clearActiveTripContext('owner-a','trip-b');assert.equal(c.readActiveTripContext('owner-a'),null);
});
test('Context hook never flashes previous account data and storage failures preserve the stored selection',()=>{
  const {h,d,context:c}=contextFixture();
  c.writeActiveTripContext('owner-a',c.activeTripContextFromTrip(sourceTrip()));
  const read=props=>c.useActiveTripContext(props.owner);
  assert.equal(h.start(read,{owner:'owner-a'}).tripId,'trip-a');
  assert.equal(h.render({owner:'owner-b'}),null);
  c.writeActiveTripContext('owner-b',c.activeTripContextFromTrip(sourceTrip('trip-b')));
  assert.equal(h.render().tripId,'trip-b');
  d.deny(true);assert.equal(c.writeActiveTripContext('owner-b',c.activeTripContextFromTrip(sourceTrip('trip-c'))),false);
  d.deny(false);assert.equal(c.readActiveTripContext('owner-b').tripId,'trip-b');h.close();
});

test('A selected trip blocked on first access becomes available on reconnect or page restoration',()=>{
  for(const event of ['online','pageshow']){
    const {h,d,context:c}=contextFixture();
    try{
      c.writeActiveTripContext('owner-a',c.activeTripContextFromTrip(sourceTrip()));
      d.deny(true);
      const read=props=>c.useActiveTripContext(props.owner);
      assert.equal(h.start(read,{owner:'owner-a'}),null);
      d.deny(false);
      d.window.dispatchEvent({type:event});
      assert.equal(h.render()?.tripId,'trip-a',event);
      assert.equal(h.render({owner:'owner-b'}),null);
      d.window.dispatchEvent({type:event});
      assert.equal(h.render(),null);
    }finally{h.close();}
  }
});

function collaborationFixture({failCreate=false,performAction,options=[]}={}) {
  const h=hooks(),creates=[],actions=[],contexts=[],notices=[];
  const language={copy:(_tr,en)=>en,locale:'en',countryName:(_code,name)=>name};
  const trip={...sourceTrip(),destinationCode:'FR',userId:'owner-a',status:'upcoming',checklistItems:[]};
  const workspace={trip,myRole:'owner',members:[{userId:'owner-a',name:'Owner',role:'owner'}],options,budget:{currency:'EUR',targetAmount:0},expenses:[],balances:[]};
  const imports={react:h.react,'../lib/localeFormatting':{formatAppDate:date=>date.toISOString().slice(0,10)},'../lib/dates':dates,'../lib/i18n':{useI18n:()=>language},'../lib/native':{shareContent:async()=>true},
    '../lib/tripCollaboration':{listSharedTrips:async()=>[],getTripCollaboration:async()=>workspace,collaborationAction:async(_token,body)=>{actions.push(body);if(performAction)return performAction(body);return {data:{tripId:trip.id,inviteCode:'012345',serverNow:new Date().toISOString(),expiresAt:new Date(Date.now()+299000).toISOString()}};},tripInviteFromUrl:value=>value,rememberTripInvite:()=>{}},
    '../data/countries':{COUNTRY_LIST:[{alpha3:'FRA',name:'France'}]},'../data/countryIso':{alpha2FromAlpha3:()=> 'FR'},'../lib/supabaseData':{createCockpitTrip:async(...args)=>{creates.push(args);if(failCreate)throw Error('offline');return trip;},getSupabaseDataErrorMessage:(_cause,fallback)=>fallback},
    '../lib/activeTripContext':{activeTripContextFromTrip:()=>({tripId:trip.id}),writeActiveTripContext:(...args)=>contexts.push(args)},'../lib/id':{createId:()=> 'request-a'}};
  for(const name of ['DateTimeField','CountryPicker','Icon','TravelToolArtwork','CountryFlag','Sheet'])imports[`./${name}`]={[name]:name};
  const {TripCollaborationHub}=load('mobile/src/components/TripCollaborationHub.tsx',imports,{navigator:{},window:{setInterval:()=>1,clearInterval(){}},document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}}});
  h.start(TripCollaborationHub,{accessToken:'token',userId:'owner-a',refreshKey:'',initialEntry:'create',onNotice:notice=>notices.push(notice)});
  return {h,creates,actions,contexts,notices,trip};
}
test('Creating a shared trip reuses the ordinary trip record and opens its existing collaboration workspace',async()=>{
  const f=collaborationFixture();await tick();let tree=f.h.render();
  assert.ok(button(tree,'Create shared trip'));assert.ok(button(tree,'Join with code'));
  find(tree,'CountryPicker').props.onChange('FRA');find(tree,'DateTimeField',p=>p.label==='Start date').props.onChange('2026-10-10');
  tree=f.h.render();find(tree,'DateTimeField',p=>p.label==='End date').props.onChange('2026-10-12');
  tree=f.h.render();const submit=find(tree,'form',p=>p.className==='trip-create-form').props.onSubmit;
  const first=submit({preventDefault(){}});await submit({preventDefault(){}});await first;await tick();tree=f.h.render();
  assert.equal(f.creates.length,1);assert.equal(f.creates[0][0],'owner-a');
  assert.deepEqual(plain(f.creates[0][1]),{destinationCountry:'France',destinationCode:'FR',destinationCity:'',startDate:'2026-10-10',endDate:'2026-10-12',appLanguage:'en'});
  assert.equal(find(tree,'Sheet').props.open,true);assert.match(text(tree),/Use this trip/);assert.ok(button(tree,'Invite friends'));
  await button(tree,'Invite friends').props.onClick();
  assert.deepEqual(plain(f.actions[0]),{action:'create_invite',tripId:f.trip.id,role:'editor'});assert.equal(f.contexts.length,1);f.h.close();
});
test('A failed shared-trip creation preserves dates and country for a deliberate retry',async()=>{
  const f=collaborationFixture({failCreate:true});await tick();let tree=f.h.render();
  find(tree,'CountryPicker').props.onChange('FRA');find(tree,'DateTimeField',p=>p.label==='Start date').props.onChange('2026-10-10');tree=f.h.render();
  await find(tree,'form',p=>p.className==='trip-create-form').props.onSubmit({preventDefault(){}});tree=f.h.render();
  assert.equal(find(tree,'CountryPicker').props.value,'FRA');assert.equal(find(tree,'DateTimeField',p=>p.label==='Start date').props.value,'2026-10-10');
  assert.match(text(tree),/Your details are kept/);assert.equal(f.contexts.length,0);assert.equal(f.actions.length,0);f.h.close();
});

async function openCreatedWorkspace(f) {
  await tick();let tree=f.h.render();
  find(tree,'CountryPicker').props.onChange('FRA');find(tree,'DateTimeField',p=>p.label==='Start date').props.onChange('2026-10-10');
  tree=f.h.render();await find(tree,'form',p=>p.className==='trip-create-form').props.onSubmit({preventDefault(){}});await tick();
  return f.h.render();
}

test('Two rapid invite taps create one invitation and replace duplicate entry actions with its code',async()=>{
  const f=collaborationFixture();
  try {
    let tree=await openCreatedWorkspace(f);const invite=button(tree,'Invite friends').props.onClick;
    invite();invite();await tick();tree=f.h.render();
    assert.equal(f.actions.filter(action=>action.action==='create_invite').length,1);
    assert.equal(button(tree,'Invite friends'),undefined);
    assert.match(text(tree),/012345/);
    assert.ok(button(tree,'Copy'));assert.ok(button(tree,'Share'));
    assert.equal(f.actions.filter(action=>action.action==='create_invite').length,1);
  } finally {f.h.close();}
});

test('Two rapid join submissions accept an invitation once and open its exact shared trip',async()=>{
  const f=collaborationFixture();
  try {
    await tick();button(f.h.render(),'Join with code').props.onClick();let tree=f.h.render();
    find(find(tree,'form',p=>p.className==='trip-invite-join'),'input').props.onChange({target:{value:'012345'}});
    tree=f.h.render();const join=find(tree,'form',p=>p.className==='trip-invite-join').props.onSubmit;
    const first=join({preventDefault(){}});await join({preventDefault(){}});await first;await tick();tree=f.h.render();
    assert.deepEqual(plain(f.actions),[{action:'accept_invite',inviteCode:'012345'}]);
    assert.equal(find(tree,'Sheet').props.open,true);assert.match(text(tree),/Paris trip/);
  } finally {f.h.close();}
});

test('Shared packing and task assignments use only group-visible labels and own confirmations, separate from voting',async()=>{
  const options=[{id:'packed',type:'other',title:'Plug adapter',details:'#L2T-pack · Owner',createdBy:'owner-a',voteCount:1,votedByMe:true},
    {id:'normal',type:'other',title:'Sunday lunch',details:'Any place',createdBy:'owner-a',voteCount:0,votedByMe:false}];
  const f=collaborationFixture({options});
  try {
    const tree=await openCreatedWorkspace(f);button(tree,'List').props.onClick();
    let view=f.h.render();
    assert.match(text(view),/Plug adapter/);
    assert.doesNotMatch(text(view),/Sunday lunch/);
    const check=find(view,'button',p=>p.className==='prep-check');
    assert.equal(check.props['aria-pressed'],true);
    check.props.onClick();check.props.onClick();await tick();view=f.h.render();
    assert.deepEqual(plain(f.actions),[{action:'toggle_vote',tripId:f.trip.id,optionId:'packed'}]);
    find(view,'select',p=>p['aria-label']==='List type').props.onChange({target:{value:'task'}});
    find(view,'input',p=>p['aria-label']==='Item or task').props.onChange({target:{value:'Buy museum tickets'}});
    const submit=find(f.h.render(),'form',p=>p.className==='trip-option-form').props.onSubmit;
    const first=submit({preventDefault(){}}); await submit({preventDefault(){}}); await first;
    assert.deepEqual(plain(f.actions[1]),{action:'add_option',tripId:f.trip.id,type:'other',title:'Buy museum tickets',details:'#L2T-task · Owner'});
    assert.equal(f.actions.length,2);
    button(f.h.render(),'Voting').props.onClick();view=f.h.render();
    assert.match(text(view),/Sunday lunch/);
    assert.doesNotMatch(text(view),/Plug adapter/);
  } finally { f.h.close(); }
});

test('A rapid second vote cannot toggle the first vote back before the busy state renders',async()=>{
  const f=collaborationFixture({options:[{id:'option-a',type:'activity',title:'Visit the Louvre',details:'',creatorName:'Owner',createdBy:'owner-a',voteCount:0,votedByMe:false}]});
  try {
    const tree=await openCreatedWorkspace(f);button(tree,'Voting').props.onClick();
    const vote=find(f.h.render(),'button',props=>props['aria-pressed']===false).props.onClick;
    vote();vote();await tick();f.h.render();
    assert.deepEqual(plain(f.actions),[{action:'toggle_vote',tripId:f.trip.id,optionId:'option-a'}]);
  } finally {f.h.close();}
});

test('A failed shared-plan suggestion unlocks a deliberate retry and keeps the entered title',async()=>{
  let attempt=0;const f=collaborationFixture({performAction:async()=>{if(++attempt===1)throw Error('offline');return {data:{}};}});
  try {
    const tree=await openCreatedWorkspace(f);button(tree,'Voting').props.onClick();
    find(f.h.render(),'input',props=>props['aria-label']==='Suggestion title').props.onChange({target:{value:'Louvre visit'}});
    const submit=find(f.h.render(),'form',props=>props.className==='trip-option-form').props.onSubmit;
    const first=submit({preventDefault(){}});await submit({preventDefault(){}});await first;let view=f.h.render();
    assert.equal(f.actions.length,1);assert.equal(find(view,'input',props=>props['aria-label']==='Suggestion title').props.value,'Louvre visit');
    assert.equal(button(view,'Start vote').props.disabled,false);
    await find(view,'form',props=>props.className==='trip-option-form').props.onSubmit({preventDefault(){}});view=f.h.render();
    assert.equal(f.actions.length,2);assert.equal(find(view,'input',props=>props['aria-label']==='Suggestion title').props.value,'');
  } finally {f.h.close();}
});
