import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const jsx = (type, props, key) => ({ type, props, key });
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
function load(filename, imports, globals = {}) {
  const code = ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX }}).outputText;
  const result = {exports:{}};
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`,{Date,Intl,...globals})(name => {
    if(name.endsWith('.css')) return {};
    if(Object.hasOwn(imports,name)) return imports[name];
    throw Error(name);
  },result,result.exports);
  return result.exports;
}
function nodes(value) { return !value || typeof value !== 'object' ? [] : [value,...[value.props?.children].flat(Infinity).flatMap(nodes)]; }
function text(value) { return Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : typeof value === 'string' || typeof value === 'number' ? String(value) : ''; }
const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && (text(node.props.children).trim() === label || node.props['aria-label'] === label));
function hookHost() {
  const slots = []; let cursor,dirty,effects,tree;
  const changed=(a,b)=>!a||!b||a.length!==b.length||b.some((value,i)=>!Object.is(value,a[i]));
  const react={
    useState(initial){const i=cursor++; if(!slots[i])slots[i]={value:typeof initial==='function'?initial():initial}; return [slots[i].value,next=>{const value=typeof next==='function'?next(slots[i].value):next;if(!Object.is(value,slots[i].value)){slots[i].value=value;dirty=true;}}];},
    useRef(initial){const i=cursor++; if(!slots[i])slots[i]={current:initial};return slots[i];},
    useMemo(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps))slots[i]={value:fn(),deps};return slots[i].value;},
    useCallback(fn,deps){return react.useMemo(()=>fn,deps);},
    useEffect(fn,deps){const i=cursor++,old=slots[i];if(changed(old?.deps,deps)){slots[i]={...old,deps};effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}},
  };
  return {react,render(fn){for(let i=0;i<20;i++){cursor=0;dirty=false;effects=[];tree=fn();effects.forEach(e=>e());if(!dirty)return tree;}throw Error('Render loop');},dispose(){slots.forEach(s=>s?.cleanup?.());}};
}
const fixture = overrides => ({id:'a1',origin_code:'IST',destination_code:'LHR',origin_label:'Istanbul',destination_label:'London',departure_date:'2099-01-01',created_at:'2026-10-01',is_active:true,status:'active',notify_email:true,notify_push:false,...overrides});
function harness(storage, supportsReturnDates = false, options = {}) {
  const host=hookHost(), requests=[], notices=[], timers=new Map(); let timerId=0;
  const call=(kind,...args)=>{const task=deferred();requests.push({kind,args,...task});return task.promise;};
  const copy=(_,en)=>en;
  class ApiError extends Error {}
  const api={ApiError,requestJson:async()=>({data:{price_alert_email:true,price_alert_push:false,comments:true,replies:true,follows:true}}),listAlerts:token=>call('list',token),deleteAlert:(...a)=>call('delete',...a),restoreAlert:(...a)=>call('restore',...a),updateAlert:(...a)=>call('patch',...a),createAlert:(...a)=>call('create',...a)};
  const listAlerts=api.listAlerts;
  api.listAlerts=(token,supported,signal)=>{supported?.(supportsReturnDates);const response=listAlerts(token);requests.at(-1).signal=signal;return response;};
  if(options.preferences)api.requestJson=options.preferences;
  const {PriceAlertsScreen}=load('mobile/src/screens/PriceAlertsScreen.tsx',{
    '../lib/alertWindow':load('mobile/src/lib/alertWindow.ts',{'./dates':load('mobile/src/lib/dates.ts',{})},{localStorage:storage}),
    react:{...host.react, lazy:()=> 'FlightFareMap', Suspense:'Suspense'},'react/jsx-runtime':{jsx,jsxs:jsx},
    '../components/AirportField':{AirportField:'AirportField'},'../components/DateTimeField':{DateTimeField:'DateTimeField'},'../components/Icon':{Icon:'Icon'},'../components/TravelToolArtwork':{TravelToolArtwork:'TravelToolArtwork'},'../components/PageHero':{PageHero:'PageHero'},
    '../lib/api':api,'../components/NotificationPreferences':{NotificationPreferences:'NotificationPreferences'},'../lib/dates':load('mobile/src/lib/dates.ts',{}),'../lib/push':{enablePushForUser:options.enablePush|| (async()=>({ok:true})),isPushAvailable:()=>!!options.enablePush},
    '../lib/localeFormatting':{formatAppDate:(date)=>date.toISOString()},'../lib/i18n':{useI18n:()=>({copy,dateLocale:'en-GB',locale:'en'})},'../lib/locale':{translateCopy:(_,__,en)=>en},
  },{AbortController,window:{setTimeout:(fn)=>{timers.set(++timerId,fn);return timerId;},clearTimeout:id=>timers.delete(id)}});
  const props={user:{id:'owner'},accessToken:'token',online:options.online,onOpenAccount(){},onNotice:msg=>notices.push(msg)};
  let tree;
  const h={requests,notices,render(next={}){Object.assign(props,next);tree=host.render(()=>PriceAlertsScreen(props));return tree;},get tree(){return tree;},async settle(){await tick();return h.render();},dispose:()=>host.dispose(),expire(){for(const fn of timers.values())fn();h.render();}};
  h.render(); return h;
}
async function ready(overrides) {const h=harness();h.requests[0].resolve([fixture(overrides)]);await h.settle();return h;}

const dates = load("mobile/src/lib/dates.ts",{});
const tracking = load("mobile/src/lib/alertWindow.ts",{"./dates":dates});
const day = n => dates.localIsoDate(14 + n);

test('Web alerts require explicit date approval and never fall back to an arbitrary single return',async()=>{
  const host=hookHost(),requests=[];
  const client=load('app/components/FiyatAlarmClient.tsx',{
    react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
    '../../mobile/src/lib/alertWindow':tracking,
    './AirportAutocomplete':{default:'AirportAutocomplete'},
    '@/lib/supabase-client':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fixture',user:{email:'a@example.test'}}}})}}},
  },{fetch:async(_,options)=>{
    const payload=JSON.parse(options.body);requests.push(payload);
    return {ok:true,json:async()=>({success:true,createdDates:payload.returnDates})};
  }}).default;
  const render=()=>host.render(client);
  render();await tick();
  button(render(),'İstanbul → Roma').props.onClick();
  const set=(node,value)=>node.props.onChange({target:{value}});
  const field=i=>nodes(render()).filter(n=>n.props?.type==='date')[i];
  set(field(0),day(1));set(field(1),day(5));
  set(nodes(render()).find(n=>n.type==='select'),'3');
  const send=()=>nodes(render()).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
  await send();assert.equal(requests.length,0);
  nodes(render()).find(n=>n.props?.name==='confirmDates').props.onChange({target:{checked:true}});
  await Promise.all([send(),send()]);
  assert.equal(requests.length,1);assert.equal(requests[0].departureDate,day(1));
  assert.equal(requests[0].returnDate,undefined);
  assert.deepEqual(requests[0].returnDates,[day(5),day(6),day(7)]);
  assert.match(text(render()),/Kayıt doğrulanamadı/);
  host.dispose();
});

test('A provider response cannot attach an unrelated or invalid fare to a return alert',async()=>{
  let ticket;
  const {fetchCheapestPrice}=load('lib/travelpayouts.ts',{},{
    URL,process:{env:{TRAVELPAYOUTS_TOKEN:'fixture'}},
    fetch:async()=>({ok:true,json:async()=>({success:true,data:[ticket]})}),
  });
  const request={origin:'IST',destination:'LHR',departDate:day(0),returnDate:day(4)};
  const good={depart_date:day(0),return_date:day(4),value:2800};
  for(const override of [{value:-1},{return_date:null},{return_date:day(5)},{depart_date:day(1)}]){
    ticket={...good,...override};assert.equal(await fetchCheapestPrice(request),null);
  }
  ticket=good;assert.equal((await fetchCheapestPrice(request)).price,2800);
});

test('Native HTTP sends a bearer token and exactly one date field so old servers cannot create part of a range', async () => {
  const requests = [];
  const {createAlert} = load('mobile/src/lib/api.ts',{
    './locale':{translateCopy:(_,tr,en)=>en},'./i18n':{localeFromStorage:()=> 'en'},
    './config':{config:{apiBaseUrl:'https://example.test'}},
    './capacitor':{isNativePlatform:()=>true,plugin:()=>({request:async request=>{
      requests.push(request);
      return {status:200,data:{success:true,createdDates:request.data.departureDates}};
    }})},
  },{window:{setTimeout,clearTimeout}});
  const input = {originCode:'IST',destinationCode:'LHR',notifyEmail:true,notifyPush:false,targetPrice:2100};
  const departureDates = Array.from({length:7},(_,i)=>day(i));
  const result = await createAlert({...input,departureDates},'fixture');
  assert.deepEqual(result.createdDates,departureDates);
  await createAlert({...input,departureDate:day(1)},'fixture');
  assert.equal(requests.length,2);
  for (const request of requests) {
    assert.equal(request.url,'https://example.test/api/flight-alerts');
    assert.equal(request.method,'POST');
    assert.equal(request.headers.Authorization,'Bearer fixture');
    assert.equal(request.data.tripType,'one_way');
    assert.equal(request.data.targetPrice,2100);
    assert.equal(request.data.timeZone,Intl.DateTimeFormat().resolvedOptions().timeZone);
  }
  assert.equal(Object.hasOwn(requests[0].data,'departureDate'),false);
  assert.equal(Object.hasOwn(requests[1].data,'departureDates'),false);
  assert.equal(requests[1].data.departureDate,day(1));
  await createAlert({...input,departureDate:day(1),returnDates:[day(3),day(4)]},'fixture');
  assert.equal(requests[2].data.tripType,'round_trip');
  assert.equal(Object.hasOwn(requests[2].data,'returnDate'),false);
  assert.equal(requests[2].data.departureDate,day(1));
  assert.deepEqual([...requests[2].data.returnDates],[day(3),day(4)]);
  await createAlert({...input,departureDate:day(1),returnDate:day(3)},'fixture');
  assert.equal(requests[3].data.tripType,'round_trip');
  assert.equal(requests[3].data.returnDate,day(3));
});

test('Fare map accepts only recorded checks for current trips and excludes errors, cleared history, expired and unsupported input', () => {
  const now = Date.parse('2027-01-25T12:00:00Z');
  const scan = fixture({last_checked_at:'2027-01-24T14:10:00Z', last_checked_price:276.25, currency:'EUR', departure_date:'2027-01-28'});
  const history = tracking.observePrices({}, [scan], now);
  const fares = (change={}, previous=history) => tracking.fareChecks([{...scan,...change}], previous, '2027-01-25', now);
  assert.deepEqual(JSON.parse(JSON.stringify(fares())), [{
    id:'a1', from:'IST', to:'LHR', price:276.25, currency:'EUR', date:'2027-01-28', at:Date.parse(scan.last_checked_at)
  }]);
  for (const change of [
    {origin_code:'LHR'}, {destination_code:'?'}, {status:'cancelled'}, {status:'expired'},
    {last_error_message:'scan failed'}, {error_count:1}, {departure_date:'2027-01-24'},
    {last_checked_price:null,target_price:200,base_price:900}, {last_checked_price:275.5},
    {currency:'USD'}, {currency:'invalid'}, {last_checked_at:'2027-01-26T12:00:00Z'}
  ]) assert.equal(fares(change).length,0);
  assert.equal(fares({}, {}).length,0);
  assert.equal(fares({}, {a1:{...history.a1,clearedThrough:now}}).length,0);
});

test('Fare map retains the last known scan during reconnect and hides it when cleared or account changes', async () => {
  const h = await ready({last_checked_at:'2026-02-01T12:00:00Z',last_checked_price:1300});
  const map = () => nodes(h.tree).find(node => node.type === 'FlightFareMap');
  try {
    assert.equal(map().props.checks[0].price, 1300);
    button(h.tree, 'Refresh').props.onClick();
    h.requests.at(-1).reject(Error('offline')); await h.settle();
    assert.equal(map().props.checks[0].price, 1300);
    button(h.tree,'Clear history on this device').props.onClick();h.render();
    assert.equal(map(),undefined);
    button(h.tree,'Refresh').props.onClick();
    h.requests.at(-1).resolve([fixture({last_checked_at:'2026-02-02T12:00:00Z',last_checked_price:1275})]);await h.settle();
    assert.equal(map().props.checks[0].price,1275);
    h.render({user:{id:'another'},accessToken:'other'});
    assert.equal(map(),undefined);
  } finally {h.dispose();}
});

test('Offline projected positions use the local airport catalog and preserve both Chișinău identifiers', () => {
  const points = JSON.parse(readFileSync('mobile/src/data/fareMapPoints.json','utf8'));
  const catalog = new Set(JSON.parse(readFileSync('lib/airports-dataset.json','utf8')).map(item => item.iata));
  assert.ok(Object.keys(points).length >= 6800);
  for (const [iata,[x,y]] of Object.entries(points)) {
    assert.ok(catalog.has(iata));
    assert.ok(Number.isFinite(x) && x >= 0 && x <= 800 && Number.isFinite(y) && y >= 0 && y <= 400);
  }
  assert.deepEqual(points.KIV, points.RMO);
  assert.ok(points.LHR[0] < points.IST[0] && points.IST[0] < points.DXB[0]);
  assert.ok(points.IST[1] > points.LHR[1]);
});
function flexibleForm(h) {
  button(h.tree,'Create alert').props.onClick(); h.render();
  for (const [index,iata] of ['IST','LHR'].entries()) {
    nodes(h.tree).filter(n=>n.type==='AirportField')[index].props.onChange({iata,city:iata});
    h.render();
  }
  nodes(h.tree).find(n=>n.type==='DateTimeField').props.onChange(day(0));h.render();
  button(h.tree,'3 days').props.onClick();h.render();
}
function authorize(h) {
  const label=nodes(h.tree).find(n=>n.props?.className==='alert-batch-confirm');
  nodes(label).find(n=>n.type==='input').props.onChange({target:{checked:true}});h.render();
}
function submit(h) {
  void nodes(h.tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
  h.render();
}

test('Flexible returns require fresh consent and recover from a lost response using the exact travel pairs',async()=>{
  const existing=fixture({departure_date:day(0),return_date:day(5),trip_type:'round_trip'});
  const h=harness(undefined,true);h.requests[0].resolve([existing]);await h.settle();
  try {
    flexibleForm(h);
    authorize(h);
    nodes(h.tree).filter(n=>n.type==='DateTimeField')[1].props.onChange(day(4));h.render();
    submit(h);assert.equal(h.requests.length,1);
    assert.match(text(h.tree),/Return dates to track/);
    authorize(h);submit(h);
    const sent=h.requests.at(-1).args[0];
    assert.equal(sent.departureDate,day(0));
    assert.deepEqual([...sent.returnDates],[day(4),day(6)]);
    assert.equal(sent.departureDates,undefined);
    h.requests.at(-1).reject(Error('offline'));await h.settle();
    h.requests.at(-1).resolve([existing,fixture({id:'a2',departure_date:day(0),return_date:day(4)}),
      fixture({id:'a3',departure_date:day(1),return_date:day(6)})]);await h.settle();
    authorize(h);submit(h);
    assert.equal(h.requests.at(-1).args[0].returnDate,day(6));
    assert.equal(h.requests.at(-1).args[0].departureDate,day(0));
  } finally {h.dispose();}
});

test('Legacy APIs get a single round trip even if the user previously chose several departures',async()=>{
  const h=await ready({departure_date:day(7)});
  try {
    flexibleForm(h);
    nodes(h.tree).filter(n=>n.type==='DateTimeField')[1].props.onChange(day(4));h.render();
    assert.doesNotMatch(text(h.tree),/3 days/);
    submit(h);
    const sent=h.requests.at(-1).args[0];
    assert.equal(sent.returnDates,undefined);
    assert.equal(sent.departureDate,day(0));
    assert.equal(sent.returnDate,day(4));
  } finally {h.dispose();}
});

test('Flexible dates skip notified or retrying alerts and release expired slots',()=>{
  const active = ['active','paused','triggered','error'].map((status,i)=>fixture({status,departure_date:day(i)}));
  const past = Array.from({length:10},(_,i)=>fixture({departure_date:dates.localIsoDate(-i-1)}));
  const plan=tracking.alertWindow([...active,...past,fixture({status:'cancelled',departure_date:day(4)})],'IST','LHR',day(0),7);
  assert.deepEqual([...plan.pending],[day(4),day(5),day(6)]);
  assert.equal(plan.available,6);
});

test('Flexible departures roll through month, year and leap-day boundaries without timezone drift',()=>{
  for(const [start,end] of [['2028-02-28','2028-03-01'],['2027-12-31','2028-01-02'],['2027-03-27','2027-03-29']]){
    assert.equal(tracking.alertWindow([],'IST','LHR',start,3).dates.at(-1),end);
  }
  assert.equal(tracking.alertWindow([],'IST','LHR','2027-02-29',3).dates.length,0);
  assert.equal(tracking.alertWindow([],'IST','LHR','2027-02-28',4).dates.length,0);
  assert.equal(tracking.alertWindow([],'IST','LHR','2027-12-31',7).dates.at(-1),'2028-01-06');
  assert.equal(tracking.alertWindow([],'IST','LHR','2028-02-26',5).dates.at(-1),'2028-03-01');
  assert.equal(tracking.alertWindow([],'IST','LHR','2028-02-26',8).dates.length,0);
});

test("Consent and quotas guard multiple alerts. On partial failure, retry skips paused and confirmed dates",async()=>{
  const existing=fixture({departure_date:day(1),status:"paused",is_active:false});
  const h=await ready(existing);
  try {
    flexibleForm(h);
    assert.match(text(h.tree),/Already tracked/);
    submit(h); assert.equal(h.requests.length,1);
    authorize(h);submit(h);
    assert.deepEqual([...h.requests.at(-1).args[0].departureDates],[day(0),day(2)]);
    assert.equal(h.requests.at(-1).args[0].departureDate,undefined);
    h.requests.at(-1).reject(Error("offline"));await h.settle();
    assert.equal(h.requests.at(-1).kind,"list");
    h.requests.at(-1).resolve([existing,fixture({id:"a2",departure_date:day(0)})]);await h.settle();
    assert.match(text(h.tree),/Confirmed 1\/2/);
    submit(h);assert.equal(h.requests.at(-1).kind,"list");
    authorize(h);submit(h);
    assert.deepEqual(h.requests.filter(r=>r.kind==="create").flatMap(r=>r.args[0].departureDates??[r.args[0].departureDate]),[day(0),day(2),day(2)]);
    h.requests.at(-1).resolve({success:true});await h.settle();
    assert.equal(h.requests.at(-1).kind,"list");
    assert.match(h.notices.at(-1),/Alerts created: 1/);
  } finally { h.dispose(); }
  const limited=harness();
  try {
    limited.requests[0].resolve(Array.from({length:9},(_,i)=>fixture({id:String(i)})));await limited.settle();
    flexibleForm(limited);submit(limited);
    assert.match(text(limited.tree),/Available slots: 1/);
    assert.equal(limited.requests.length,1);
  } finally {limited.dispose();}
});

test("Five and seven day selections require confirmation and submit all new dates in one request",async()=>{
  for(const n of [5,7]){
    const h=await ready();
    try{
      flexibleForm(h);authorize(h);
      button(h.tree,n+' days').props.onClick();h.render();
      submit(h);assert.equal(h.requests.length,1);
      authorize(h);submit(h);submit(h);
      const expected=Array.from({length:n},(_,i)=>day(i));
      assert.equal(h.requests.filter(r=>r.kind==="create").length,1);
      assert.deepEqual([...h.requests.at(-1).args[0].departureDates],expected);
      assert.equal(h.requests.at(-1).args[0].departureDate,undefined);
      h.requests.at(-1).resolve({success:true,createdDates:expected});await h.settle();
      assert.equal(h.requests.at(-1).kind,"list");
      assert.equal(h.notices.at(-1),"Alerts created: "+n);
    }finally{h.dispose()}
  }
});

test("An ambiguous batch result requires reconciliation and never claims an unconfirmed success",async()=>{
  for(const response of [{success:true},{success:true,createdDates:[day(0)]},{success:true,createdDates:[day(0),day(1),day(4)]}]){
    const h=await ready();
    try{
      flexibleForm(h);authorize(h);submit(h);
      h.requests.at(-1).resolve(response);await h.settle();
      assert.equal(h.requests.at(-1).kind,"list");
      assert.equal(h.notices.length,0);
      h.requests.at(-1).resolve([0,1,2].map(i=>fixture({id:'saved'+i,departure_date:day(i)})));await h.settle();
      assert.match(h.notices.at(-1),/All selected dates/);
      assert.equal(h.requests.filter(r=>r.kind==="create").length,1);
    }finally{h.dispose()}
  }
});

test("Leaving the screen during creation prevents late account reads, notices or additional requests",async()=>{
  const h=await ready();
  flexibleForm(h);authorize(h);submit(h);
  h.dispose();
  h.requests.at(-1).resolve({success:true,createdDates:[day(0),day(1),day(2)]});await tick();
  assert.equal(h.requests.filter(r=>r.kind==="create").length,1);
  assert.equal(h.requests.length,2);
  assert.equal(h.notices.length,0);
});

test('Only verified, unique observations are charted. Stale failed scans, future dates, mixed currencies and unrelated alerts cannot add values',()=>{
  const scan=(n,more={})=>fixture({last_checked_at:new Date(1000*n).toISOString(),last_checked_price:1500+n,...more});
  let history={};
  for(let i=1;i<=42;i++)history=tracking.observePrices(history,[scan(i)]);
  assert.equal(history.a1.points.length,30);
  assert.equal(history.a1.points[0].price,1513);
  for(const extra of [scan(42),scan(43,{last_error_message:'error'}),scan(44,{error_count:1}),scan(45,{last_checked_price:NaN}),scan(46,{last_checked_at:'invalid'}),scan(1e10)]){
    assert.equal(JSON.stringify(tracking.observePrices(history,[extra])),JSON.stringify(history));
  }
  assert.equal(tracking.observePrices(history,[scan(42,{currency:"EUR"})]).a1.points.length,1);
  assert.equal(Object.keys(tracking.observePrices(history,[])).length,0);
  const flat=tracking.priceChart([{at:1,price:2},{at:4,price:2}]);
  assert.ok(flat.every(point=>Number.isFinite(point.x)&&point.y===44));
});

test("Device chart persists only account-scoped fare checks and clearing it survives reloading the same scan",async()=>{
  const map=new Map();
  const local={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const scan=n=>fixture({last_checked_at:new Date(n*10000).toISOString(),last_checked_price:1200+n});
  const h=harness(local);
  try{
    h.requests[0].resolve([scan(1)]);await h.settle();
    assert.match(text(h.tree),/two separate checks/);
    button(h.tree,"Refresh").props.onClick();h.requests.at(-1).resolve([scan(2)]);await h.settle();
    assert.equal(nodes(h.tree).filter(n=>n.type==='circle').length,2);
    const [storageKey,value]=[...map.entries()][0];
    assert.match(storageKey,/owner$/);assert.doesNotMatch(value,/IST|LHR|London|Istanbul|token/);
    button(h.tree,"Clear history on this device").props.onClick();h.render();
    assert.equal(button(h.tree,"Clear history on this device"),undefined);
  }finally{h.dispose();}
  const again=harness(local);
  try {
    again.requests[0].resolve([scan(2)]);await again.settle();
    assert.equal(button(again.tree,"Clear history on this device"),undefined);
    button(again.tree,"Refresh").props.onClick();again.requests.at(-1).resolve([scan(3)]);await again.settle();
    assert.ok(button(again.tree,"Clear history on this device"));
    button(again.tree,"Delete alert").props.onClick();again.requests.at(-1).resolve({success:true});await again.settle();
    assert.equal(map.size,0);
  } finally {again.dispose();}
});

test('Expired alert shows a clear state and no resume/channel controls, while deletion remains available',async()=>{
  const h=await ready({departure_date:'2020-01-01',is_active:false,status:'paused'});
  try {assert.match(text(h.tree),/EXPIRED/);assert.equal(button(h.tree,'Resume'),undefined);assert.equal(nodes(h.tree).filter(n=>n.type==='input'&&n.props.type==='checkbox').length,0);assert.ok(button(h.tree,'Delete alert'));}finally{h.dispose();}
});

test('Confirmed deletion remains hidden when an older refresh finishes; rapid duplicate taps issue one delete',async()=>{
  const h=await ready();try{
    button(h.tree,'Refresh').props.onClick();h.render();const stale=h.requests.at(-1);
    const remove=button(h.tree,'Delete alert');remove.props.onClick();remove.props.onClick();h.render();
    assert.equal(h.requests.filter(r=>r.kind==='delete').length,1);
    h.requests.at(-1).resolve({success:true});await h.settle();assert.ok(button(h.tree,'Undo'));assert.equal(button(h.tree,'Delete alert'),undefined);
    stale.resolve([fixture()]);await h.settle();assert.equal(button(h.tree,'Delete alert'),undefined);
  }finally{h.dispose();}
});

test('Failed delete keeps the alert visible and provides an error, no misleading undo/success state',async()=>{
  const h=await ready();try{button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).reject(Error('offline'));await h.settle();assert.ok(button(h.tree,'Delete alert'));assert.equal(button(h.tree,'Undo'),undefined);assert.match(text(h.tree),/could not be deleted/);}finally{h.dispose();}
});

test('Undo waits for server confirmation and restores the original paused state',async()=>{
  const h=await ready({is_active:false,status:'paused'});try{
    button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).resolve({success:true});await h.settle();
    button(h.tree,'Undo').props.onClick();h.render();const request=h.requests.at(-1);assert.equal(request.kind,'restore');assert.equal(request.args[1],false);assert.equal(button(h.tree,'Delete alert'),undefined);
    request.resolve({success:true});await h.settle();assert.ok(button(h.tree,'Resume'));assert.ok(button(h.tree,'Delete alert'));
  }finally{h.dispose();}
});

test('Undo expires without restoring and failed undo never creates a phantom local alert',async()=>{
  for(const fail of [false,true]){const h=await ready();try{
    button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).resolve({success:true});await h.settle();
    if(fail){button(h.tree,'Undo').props.onClick();h.requests.at(-1).reject(Error('failed'));await h.settle();assert.match(text(h.tree),/could not be restored/);}else h.expire();
    assert.equal(button(h.tree,'Undo'),undefined);assert.equal(button(h.tree,'Delete alert'),undefined);
  }finally{h.dispose();}}
});

test('Lost restore response does not hide a server-confirmed restored alert after refresh',async()=>{
  const h=await ready();try{
    button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).resolve({success:true});await h.settle();
    button(h.tree,'Undo').props.onClick();h.requests.at(-1).reject(Error('response lost'));await h.settle();
    assert.equal(button(h.tree,'Delete alert'),undefined);
    button(h.tree,'Refresh').props.onClick();h.requests.at(-1).resolve([fixture()]);await h.settle();
    assert.ok(button(h.tree,'Delete alert'));assert.ok(button(h.tree,'Pause'));
  }finally{h.dispose();}
});

test('Globally muted channel is explained even when the per-alert checkbox is selected',async()=>{
  const h=await ready({notify_push:true});try{
    assert.match(text(h.tree),/Phone notification · muted in settings/);
    assert.match(text(h.tree),/A globally muted channel will not send notifications/);
    const preferences=nodes(h.tree).find(n=>n.type==='NotificationPreferences');assert.ok(preferences);
    button(h.tree,'Create alert').props.onClick();h.render();
    assert.doesNotMatch(text(h.tree),/You'll get an instant notification/);
    assert.match(text(h.tree),/general preference and device permission/);
    preferences.props.onSaved({price_alert_email:true,price_alert_push:true,comments:true,replies:true,follows:true});h.render();
    assert.doesNotMatch(text(h.tree),/Phone notification · muted in settings/);
    assert.equal(nodes(h.tree).find(n=>n.type==='NotificationPreferences'),undefined);
  }finally{h.dispose();}
});

const alertCard = tree => nodes(tree).find(node => node.type === 'article' && node.props.className?.includes('alert-card'));
const channelField = (tree, index) => nodes(alertCard(tree)).filter(node => node.type === 'input' && node.props.type === 'checkbox')[index];
const patchCases = [
  { name: 'Pause', initial: { is_active: true }, change: h => button(h.tree, 'Pause').props.onClick(), body: { is_active: false }, confirmed: tree => !!button(tree, 'Resume') },
  { name: 'Resume', initial: { is_active: false, status: 'paused' }, change: h => button(h.tree, 'Resume').props.onClick(), body: { is_active: true }, confirmed: tree => !!button(tree, 'Pause') },
  { name: 'email channel', initial: { notify_email: true, notify_push: true }, change: h => channelField(h.tree, 0).props.onChange({ target: { checked: false } }), body: { notify_email: false }, confirmed: tree => channelField(tree, 0).props.checked === false },
  { name: 'push channel', initial: { notify_email: true, notify_push: true }, change: h => channelField(h.tree, 1).props.onChange({ target: { checked: false } }), body: { notify_push: false }, confirmed: tree => channelField(tree, 1).props.checked === false },
];

for (const operation of patchCases) test(`${operation.name} acknowledgement survives a token-refresh read started during its PATCH in either response order`, async () => {
  for (const order of ['patch-first', 'read-first']) {
    const h = await ready(operation.initial);
    try {
      button(h.tree, 'Create alert').props.onClick(); h.render();
      nodes(h.tree).find(node => node.type === 'input' && node.props.type === 'number').props.onChange({ target: { value: '1234' } }); h.render();
      operation.change(h); h.render();
      const patch = h.requests.find(request => request.kind === 'patch');
      assert.ok(patch); assert.deepEqual(JSON.parse(JSON.stringify(patch.args[1])), operation.body);
      assert.equal(channelField(h.tree, 0).props.disabled, true);
      h.render({ accessToken: 'fresh-token' });
      const refreshedRead = h.requests.filter(request => request.kind === 'list').at(-1);
      assert.equal(refreshedRead.args[0], 'fresh-token');
      if (order === 'read-first') { refreshedRead.resolve([fixture(operation.initial)]); await h.settle(); }
      patch.resolve({ success: true }); await h.settle();
      assert.equal(operation.confirmed(h.tree), true, 'PATCH acknowledgement must be visible');
      if (order === 'patch-first') { refreshedRead.resolve([fixture(operation.initial)]); await h.settle(); }
      assert.equal(operation.confirmed(h.tree), true, 'An earlier snapshot cannot roll back acknowledged fields');
      assert.equal(nodes(h.tree).find(node => node.props?.className?.split(' ').includes('alert-list')).props['aria-busy'], false);
      assert.equal(button(h.tree, 'Refresh').props.disabled, false, 'Discarded reads cannot leave loading stuck');
      assert.equal(nodes(h.tree).find(node => node.type === 'input' && node.props.type === 'number').props.value, '1234');
      assert.equal(h.requests.filter(request => request.kind === 'patch').length, 1, 'Token rotation never repeats the mutation');
      assert.equal(h.notices.length, 1);
    } finally { h.dispose(); }
  }
});

test('A genuine explicit refresh after PATCH acknowledgement remains authoritative', async () => {
  const h = await ready();
  try {
    button(h.tree, 'Pause').props.onClick(); h.render();
    h.requests.find(request => request.kind === 'patch').resolve({ success: true }); await h.settle();
    assert.ok(button(h.tree, 'Resume'));
    button(h.tree, 'Refresh').props.onClick(); h.render();
    h.requests.at(-1).resolve([fixture({ is_active: true, status: 'active' })]); await h.settle();
    assert.ok(button(h.tree, 'Pause'), 'A truly later server state must not be pinned behind a local mutation cache');
    assert.equal(h.requests.filter(request => request.kind === 'patch').length, 1);
  } finally { h.dispose(); }
});

test('Failed PATCH preserves a token-refresh authoritative result, error and busy recovery in either response order', async () => {
  for (const order of ['patch-first', 'read-first']) {
    const h = await ready();
    try {
      button(h.tree, 'Pause').props.onClick(); h.render(); const patch = h.requests.find(request => request.kind === 'patch');
      h.render({ accessToken: 'fresh-token' }); const refreshedRead = h.requests.filter(request => request.kind === 'list').at(-1);
      if (order === 'read-first') { refreshedRead.resolve([fixture({ is_active: false, status: 'paused' })]); await h.settle(); }
      patch.reject(Error('response lost')); await h.settle();
      if (order === 'patch-first') { refreshedRead.resolve([fixture({ is_active: false, status: 'paused' })]); await h.settle(); }
      assert.ok(button(h.tree, 'Resume'), 'Failed mutation must not undo a newer successful server read');
      assert.match(text(h.tree), /Alert status could not be updated/);
      assert.equal(h.notices.length, 0); assert.equal(button(h.tree, 'Refresh').props.disabled, false);
      assert.equal(h.requests.filter(request => request.kind === 'patch').length, 1);
    } finally { h.dispose(); }
  }
});

test('Ordinary old-token read remains fenced while a same-owner alert draft survives token refresh and form close', async () => {
  const h = harness();
  try {
    h.render({ accessToken: 'fresh-token' });
    h.requests[1].resolve([fixture({ destination_label: 'Current city' })]); await h.settle();
    h.requests[0].resolve([fixture({ destination_label: 'Old city' })]); await h.settle();
    assert.match(text(h.tree), /Current city/); assert.doesNotMatch(text(h.tree), /Old city/);
    button(h.tree, 'Create alert').props.onClick(); h.render();
    nodes(h.tree).find(node => node.type === 'input' && node.props.type === 'number').props.onChange({ target: { value: '1234' } }); h.render();
    button(h.tree, 'Close form').props.onClick(); h.render(); button(h.tree, 'Create alert').props.onClick(); h.render();
    assert.equal(nodes(h.tree).find(node => node.type === 'input' && node.props.type === 'number').props.value, '1234');
    assert.ok(h.requests.every(request => request.kind === 'list'));
  } finally { h.dispose(); }
});

test('Undo acknowledgement survives a token-refresh read begun during restore while later explicit reads remain authoritative', async () => {
  for (const active of [false, true]) for (const order of ['restore-first', 'read-first']) {
    const h = await ready({ is_active: active, status: active ? 'active' : 'paused' });
    try {
      button(h.tree, 'Delete alert').props.onClick(); h.render(); h.requests.at(-1).resolve({ success: true }); await h.settle();
      button(h.tree, 'Undo').props.onClick(); h.render(); const restore = h.requests.find(request => request.kind === 'restore');
      assert.equal(restore.args[1], active, 'Undo retains the original paused or active status');
      h.render({ accessToken: 'fresh-token' }); const refreshedRead = h.requests.filter(request => request.kind === 'list').at(-1);
      if (order === 'read-first') { refreshedRead.resolve([]); await h.settle(); }
      restore.resolve({ success: true }); await h.settle(); assert.ok(button(h.tree, 'Delete alert'));
      if (order === 'restore-first') { refreshedRead.resolve([]); await h.settle(); }
      assert.ok(button(h.tree, 'Delete alert'), 'A pre-restore empty snapshot cannot erase the acknowledged restored row');
      assert.ok(button(h.tree, active ? 'Pause' : 'Resume'));
      assert.doesNotMatch(text(h.tree), /No price alerts yet/);
      assert.equal(button(h.tree, 'Refresh').props.disabled, false);
      assert.equal(h.requests.filter(request => request.kind === 'restore').length, 1);
      assert.deepEqual(h.notices, ['Alert restored.']);
      button(h.tree, 'Refresh').props.onClick(); h.render(); h.requests.at(-1).resolve([]); await h.settle();
      assert.equal(button(h.tree, 'Delete alert'), undefined, 'A genuinely later authoritative empty list is still accepted');
      assert.match(text(h.tree), /No price alerts yet/);
    } finally { h.dispose(); }
  }
});

test('Lost restore acknowledgement keeps the refreshed authoritative row in either response order without automatic restore retry', async () => {
  for (const order of ['restore-first', 'read-first']) {
    const h = await ready();
    try {
      button(h.tree, 'Delete alert').props.onClick(); h.render(); h.requests.at(-1).resolve({ success: true }); await h.settle();
      button(h.tree, 'Undo').props.onClick(); h.render(); const restore = h.requests.find(request => request.kind === 'restore');
      h.render({ accessToken: 'fresh-token' }); const refreshedRead = h.requests.filter(request => request.kind === 'list').at(-1);
      if (order === 'read-first') { refreshedRead.resolve([fixture()]); await h.settle(); }
      restore.reject(Error('response lost')); await h.settle();
      if (order === 'restore-first') { refreshedRead.resolve([fixture()]); await h.settle(); }
      assert.ok(button(h.tree, 'Delete alert'), 'Tombstone is removed before the uncertain restore attempt, so a successful fresh GET is authoritative');
      assert.ok(button(h.tree, 'Pause')); assert.match(text(h.tree), /could not be restored/);
      assert.equal(h.notices.length, 0); assert.equal(button(h.tree, 'Refresh').props.disabled, false);
      assert.equal(h.requests.filter(request => request.kind === 'restore').length, 1);
    } finally { h.dispose(); }
  }
});

test('A malformed native GET never reports a successful empty list or changes the advertised date support',async()=>{
  let payload;
  const {listAlerts}=load('mobile/src/lib/api.ts',{
    './locale':{translateCopy:(_,tr,en)=>en},'./i18n':{localeFromStorage:()=> 'en'},
    './config':{config:{apiBaseUrl:'https://example.test'}},
    './capacitor':{isNativePlatform:()=>true,plugin:()=>({request:async()=>({status:200,data:payload})})},
  },{window:{setTimeout,clearTimeout}});
  const features=[],read=()=>listAlerts('local',value=>features.push(value));
  for(const data of [null,{},'error',[null],[{}],[fixture(),fixture()],[fixture({origin_code:null})],[fixture({destination_label:{}})]]){
    payload={data,supportsReturnDates:true};
    await assert.rejects(read());
  }
  assert.deepEqual(features,[]);
  payload={data:[fixture(),fixture({id:'cancelled',status:'cancelled'})],supportsReturnDates:true};
  assert.equal((await read()).length,1);
  payload={data:[]};assert.equal((await read()).length,0);
  assert.deepEqual(features,[true,false]);
});

test('Offline launch makes no reads or false empty claim, reconnect only refreshes lists and preferences',async()=>{
  const reads=[];
  const h=harness(undefined,false,{online:false,preferences:async(_path,options)=>{reads.push(options);return {data:{price_alert_email:true,price_alert_push:true}};}});
  try{
    assert.equal(h.requests.length,0);
    assert.equal(reads.length,0);
    assert.doesNotMatch(text(h.tree),/No price alerts yet/);
    assert.match(text(h.tree),/offline/i);
    flexibleForm(h);
    assert.equal(nodes(h.tree).find(n=>n.props?.type==='submit').props.disabled,true);
    submit(h);assert.equal(h.requests.length,0);
    h.render({online:true});
    assert.deepEqual(h.requests.map(r=>r.kind),['list']);assert.equal(reads.length,1);
    h.requests[0].resolve([fixture()]);await h.settle();
    assert.equal(nodes(h.tree).find(n=>n.type==='AirportField').props.value.iata,'IST');
    assert.ok(button(h.tree,'Pause'));
    assert.equal(h.notices.length,0);
  }finally{h.dispose();}
});

test('Going offline cancels reads, keeps the last list and prevents stale callbacks from replaying a mutation',async()=>{
  const h=await ready({destination_label:'Last confirmed'});
  try{
    button(h.tree,'Refresh').props.onClick();h.render();const previous=h.requests.at(-1);
    h.render({online:false});
    assert.equal(previous.signal?.aborted,true);
    for(const name of ['Pause','Delete alert','Refresh'])assert.equal(button(h.tree,name).props.disabled,true,name);
    assert.match(text(h.tree),/Last confirmed/);
    h.render({online:true});const next=h.requests.at(-1);
    assert.notEqual(next,previous);
    next.resolve([fixture({destination_label:'Current city'})]);await h.settle();
    previous.resolve([fixture({destination_label:'Ignored'})]);await h.settle();
    assert.match(text(h.tree),/Current city/);assert.doesNotMatch(text(h.tree),/Ignored/);
    assert.deepEqual(h.requests.map(r=>r.kind),['list','list','list']);
  }finally{h.dispose();}
});

test('A fresh credential is used for both successful creation refresh and ambiguous multi-date reconciliation',async()=>{
  for(const success of [true,false]){
    const h=await ready();
    try{
      flexibleForm(h);authorize(h);submit(h);
      const write=h.requests.at(-1);assert.equal(write.kind,'create');
      h.render({accessToken:'rotated'});
      const prior=h.requests.at(-1);
      if(success)write.resolve({success:true,createdDates:[day(0),day(1),day(2)]});
      else write.reject(Error('lost acknowledgement'));
      await h.settle();
      const read=h.requests.at(-1);
      assert.equal(read.kind,'list');assert.equal(read.args[0],'rotated');
      assert.equal(prior.signal.aborted,true);
      read.resolve([0,1,2].map(i=>fixture({id:'new'+i,departure_date:day(i)})));await h.settle();
      prior.resolve([]);await h.settle();
      assert.equal(nodes(h.tree).filter(n=>n.type==='article').length,3);
      assert.equal(h.requests.filter(r=>r.kind==='create').length,1);
      assert.equal(h.notices.length,1);
    }finally{h.dispose();}
  }
});

test('Changing owner or closing before a delayed channel opt-in never writes for the previous screen',async()=>{
  for(const dispose of [true,false]){
    const task=deferred();let readToken;
    const h=harness(undefined,false,{enablePush:getToken=>{readToken=getToken;return task.promise;}});
    h.requests[0].resolve([fixture()]);await h.settle();
    channelField(h.tree,1).props.onChange({target:{checked:true}});h.render();
    assert.equal(readToken(),'token');
    if(dispose)h.dispose();else h.render({user:{id:'two'},accessToken:'token-two'});
    const tokenAfter=readToken();
    task.resolve({ok:true});await tick();
    assert.equal(h.requests.filter(r=>r.kind==='patch').length,0);
    assert.equal(tokenAfter,'');
    assert.equal(h.notices.length,0);
    if(!dispose)h.dispose();
  }
});

test('Delayed pause or undo success cannot notify another account after exit',async()=>{
  for(const undo of [false,true]){
    const h=await ready();
    if(undo){
      button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).resolve({success:true});await h.settle();
    }
    button(h.tree,undo?'Undo':'Pause').props.onClick();h.render();h.dispose();
    h.requests.at(-1).resolve({success:true});await tick();
    assert.deepEqual(h.notices,[]);
  }
});

test('An unconfirmed successful HTTP status cannot commit the local pause, delete or undo',async()=>{
  for(const op of ['Pause','Delete alert','Undo']){
    const h=await ready();
    try{
      if(op==='Undo'){
        button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).resolve({success:true});await h.settle();
      }
      button(h.tree,op).props.onClick();h.requests.at(-1).resolve({success:false});await h.settle();
      assert.equal(!!button(h.tree,'Pause'),op!=='Undo',op);
      assert.equal(button(h.tree,'Undo'),undefined);
      assert.equal(h.notices.length,0);
      assert.ok(nodes(h.tree).some(n=>n.props?.role==='alert'));
    }finally{h.dispose();}
  }
});

test('A known single-date duplicate is explained before consuming a request, and changing the date unblocks it',async()=>{
  const h=await ready({departure_date:day(0)});
  try{
    flexibleForm(h);button(h.tree,'One day').props.onClick();h.render();
    assert.match(text(h.tree),/Already tracked/);
    submit(h);assert.equal(h.requests.length,1);
    nodes(h.tree).find(n=>n.type==='DateTimeField').props.onChange(day(3));h.render();
    submit(h);assert.equal(h.requests.at(-1).kind,'create');
    assert.equal(h.requests.at(-1).args[0].departureDate,day(3));
  }finally{h.dispose();}
});

test('Undo restores the exact device chart after confirmation, including the user’s prior clear cutoff',async()=>{
  for(const clear of [false,true])for(const concurrentRead of [false,true]){
    const values=new Map();
    const h=harness({getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)});
    const scan=n=>fixture({last_checked_at:new Date(n*10000).toISOString(),last_checked_price:1200+n});
    try{
      h.requests[0].resolve([scan(1)]);await h.settle();
      button(h.tree,'Refresh').props.onClick();h.requests.at(-1).resolve([scan(2)]);await h.settle();
      if(clear){button(h.tree,'Clear history on this device').props.onClick();h.render();}
      const before=[...values.values()][0];
      button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).resolve({success:true});await h.settle();
      assert.equal(values.size,0);
      button(h.tree,'Undo').props.onClick();h.render();const undo=h.requests.at(-1);
      assert.equal(values.size,0,'Undone samples must wait for confirmation');
      if(concurrentRead){
        h.render({accessToken:'renewed'});
        h.requests.at(-1).resolve([scan(2)]);await h.settle();
        assert.equal([...values.values()][0],before);
      }
      undo.resolve({success:true});await h.settle();
      assert.equal([...values.values()][0],before);
      button(h.tree,'Refresh').props.onClick();h.requests.at(-1).resolve([scan(2)]);await h.settle();
      assert.equal([...values.values()][0],before);
      assert.equal(nodes(h.tree).filter(n=>n.type==='circle').length,clear?0:2);
    }finally{h.dispose();}
  }
});

test('Failed undo never restores a deleted local chart by itself',async()=>{
  const values=new Map();
  const h=harness({getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)});
  try{
    h.requests[0].resolve([fixture({last_checked_at:'2026-02-02T12:00:00Z',last_checked_price:1200})]);await h.settle();
    assert.equal(values.size,1);
    button(h.tree,'Delete alert').props.onClick();h.requests.at(-1).resolve({success:true});await h.settle();
    button(h.tree,'Undo').props.onClick();h.requests.at(-1).reject(Error('failed'));await h.settle();
    assert.equal(values.size,0);
    button(h.tree,'Refresh').props.onClick();h.requests.at(-1).resolve([]);await h.settle();
    assert.equal(values.size,0);
  }finally{h.dispose();}
});
