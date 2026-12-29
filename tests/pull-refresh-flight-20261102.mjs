import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const appSource=readFileSync('mobile/src/App.tsx','utf8');
const appAst=ts.createSourceFile('App.tsx',appSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const appNodes=[];function visit(node){appNodes.push(node);ts.forEachChild(node,visit);}visit(appAst);
function variable(name){const node=appNodes.find(n=>ts.isVariableDeclaration(n)&&n.name.getText(appAst)===name);assert.ok(node,`Actual App handler ${name}`);return node.initializer.getText(appAst);}
function evaluate(code,scope={}){const compiled=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;const exports={};vm.runInNewContext(compiled,Object.assign(scope,{exports}));return exports;}
const helpers=evaluate(readFileSync('mobile/src/lib/pullRefresh.ts','utf8'));
function fixture(overrides={}){
 const timers=new Map();let timerId=0;
 const scope={...helpers,useCallback:fn=>fn,Element:class{},onboardingOpen:false,releaseOpen:false,notificationsOpen:false,accountOpen:false,hasOpenSheet:()=>false,pendingPull:{current:null},pullFinishTimer:{current:null},profileOwnerRef:{current:'owner-a'},activeViewRef:{current:'home'},pullStart:{current:0},edgeSwipeStart:{current:null},activeView:'home',ownerId:'owner-a',refreshTick:7,pullDistance:70,refreshing:false,nestedView:false,historyDepth:{current:0},goBack(){throw Error('Unexpected back');},navigate(){throw Error('Unexpected navigation');},Date:{now:()=>1000},window:{scrollY:0,setTimeout:(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;},clearTimeout:id=>timers.delete(id)},...overrides};
 scope.pullDistance={current:scope.pullDistance};
 scope.setRefreshing=value=>{scope.refreshing=value;};scope.setRefreshTick=value=>{scope.refreshTick=value;};scope.setPullDistance=value=>{scope.pullDistance.current=value;};
 const handlers=evaluate(`export const finishPull=${variable('finishPull')}; export const startPull=${variable('startPull')}; export const movePull=${variable('movePull')}; export const endPull=${variable('endPull')}; export const cancelPull=${variable('cancelPull')};`,scope);
 return{scope,timers,...handlers};
}
test('Pull distance and flight progress clamp direction, invalid coordinates and threshold',()=>{
 assert.equal(helpers.pullRefreshDistance(100,80),0);assert.equal(helpers.pullRefreshDistance(100,1000),96);assert.equal(helpers.pullRefreshDistance(NaN,120),0);
 assert.equal(helpers.pullRefreshProgress(31),.5);assert.equal(helpers.pullRefreshProgress(99),1);assert.equal(helpers.pullRefreshProgress(NaN),0);
 assert.equal(helpers.pullRefreshFinishDelay(1000,1200),350);assert.equal(helpers.pullRefreshFinishDelay(1000,2000),0);
});
test('Release starts exactly one refresh and keeps flight active until the real completion callback',()=>{
 const f=fixture();f.endPull({changedTouches:[]});assert.equal(f.scope.refreshTick,8);assert.equal(f.scope.refreshing,true);assert.equal(f.timers.size,0,'No pretend-success timer on release');
 f.scope.pullDistance.current=80;f.endPull({changedTouches:[]});assert.equal(f.scope.refreshTick,8,'Second release cannot start a parallel request');
 f.finishPull(8);assert.equal(f.timers.size,1);const timer=[...f.timers.values()][0];assert.equal(timer.delay,550);timer.fn();assert.equal(f.scope.refreshing,false);assert.equal(f.scope.pendingPull.current,null);
});
test('Short/cancelled pulls never trigger network refresh and navigation blocks release',()=>{
 for(const overrides of [{pullDistance:61},{activeView:'community'}]){const f=fixture(overrides);f.endPull({changedTouches:[]});assert.equal(f.scope.refreshTick,7);assert.equal(f.scope.refreshing,false);}
 const f=fixture();f.cancelPull();assert.equal(f.scope.pullDistance.current,0);assert.equal(f.scope.pullStart.current,null);assert.equal(f.scope.refreshTick,7);
});
test('A pending refresh still allows the existing edge-back gesture without starting another pull',()=>{
 const f=fixture();f.endPull({changedTouches:[]});f.startPull({touches:[{clientX:12,clientY:20}],target:null});assert.equal(f.scope.pullStart.current,null);assert.equal(f.scope.edgeSwipeStart.current.x,12);assert.equal(f.scope.refreshTick,8);
});
test('A backgrounded drag cannot refresh on a late release, and a submitted request is not cancelled',()=>{
 const effect=appNodes.find(node=>ts.isCallExpression(node)&&node.expression.getText(appAst)==='useEffect'
   && node.arguments[0].getText(appAst).includes('addEventListener("pagehide", cancelPull)'));
 assert.ok(effect);
 for(const event of ['visibilitychange','pagehide','blur']){
   const f=fixture(),document=new EventTarget(),window=new EventTarget();
   const interrupt=()=>{document.visibilityState='hidden';(event==='visibilitychange'?document:window).dispatchEvent(new Event(event));};
   const {listen}=evaluate('export const listen='+effect.arguments[0].getText(appAst),{window,document,activeView:'home',cancelPull:f.cancelPull});
   const stop=listen();
   document.visibilityState='visible';
   document.dispatchEvent(new Event('visibilitychange'));
   assert.equal(f.scope.pullDistance.current,70);
   interrupt();
   assert.equal(f.scope.pullStart.current,null);
   assert.equal(f.scope.pullDistance.current,0);
   f.endPull({changedTouches:[]});
   assert.equal(f.scope.refreshTick,7);
   f.startPull({touches:[{clientX:150,clientY:20}],target:null});
   f.movePull({touches:[{clientY:250}]});
   f.endPull({changedTouches:[]});
   const request=f.scope.pendingPull.current;
   assert.ok(request);interrupt();
   assert.equal(f.scope.pendingPull.current,request);
   assert.equal(f.scope.refreshing,true);
   f.finishPull(8);
   assert.equal(f.timers.size,1);
   stop();f.scope.pullDistance.current=45;interrupt();
   assert.equal(f.scope.pullDistance.current,45);
 }
});
test('Reversing into page scroll or starting an excluded gesture disarms an old pull',()=>{
 const scrolling=fixture();scrolling.scope.window.scrollY=12;scrolling.movePull({touches:[{clientY:160}]});scrolling.endPull({changedTouches:[]});assert.equal(scrolling.scope.refreshTick,7);assert.equal(scrolling.scope.pullStart.current,null);
 const excluded=fixture();const target=new excluded.scope.Element();target.closest=()=>true;excluded.startPull({touches:[{clientX:100,clientY:20}],target});excluded.endPull({changedTouches:[]});assert.equal(excluded.scope.refreshTick,7);assert.equal(excluded.scope.pullDistance.current,0);
});
test('Ordinary map, page and panel movements skip all pull-to-refresh layout reads',()=>{
 let reads=0;
 for(const view of ['home','trips','cockpit','companion']){
   const f=fixture({activeView:view,pullStart:{current:null},pullDistance:0});
   Object.defineProperty(f.scope.window,'scrollY',{get(){reads++;return 100;}});
   for(let sample=0;sample<120;sample++) f.movePull({touches:[{clientY:sample}]});
   assert.equal(f.scope.pullDistance.current,0);
 }
 assert.equal(reads,0);
});
test('A second finger or sheet opening mid-pull cannot refresh the screen underneath',()=>{
 for(const sheet of [false,true]){
   const f=fixture({hasOpenSheet:()=>sheet});
   f.movePull({touches:sheet?[{clientY:170}]:[{clientY:170},{clientY:220}]});
   f.endPull({changedTouches:[]});
   assert.equal(f.scope.refreshTick,7);
   assert.equal(f.scope.pullDistance.current,0);
 }
 const h=fixture({hasOpenSheet:()=>true});
 h.endPull({changedTouches:[]});
 assert.equal(h.scope.refreshTick,7);
});
test('Old tokens, different owners and other screens cannot finish a pending flight',()=>{
 for(const change of [f=>f.finishPull(7),f=>{f.scope.profileOwnerRef.current='owner-b';f.finishPull(8);},f=>{f.scope.activeViewRef.current='profile';f.finishPull(8);}]){const f=fixture();f.endPull({changedTouches:[]});change(f);assert.equal(f.timers.size,0);assert.equal(f.scope.refreshing,true);}
 const f=fixture();f.endPull({changedTouches:[]});f.finishPull(8);const old=[...f.timers.values()][0];f.scope.pendingPull.current={token:9,owner:'owner-a',startedAt:1000};old.fn();assert.equal(f.scope.refreshing,true,'Queued callback cannot finish a replacement request');
});

const homeSource=readFileSync('mobile/src/screens/HomeScreen.tsx','utf8');
const homeAst=ts.createSourceFile('HomeScreen.tsx',homeSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let effect;
function findEffect(node){if(ts.isCallExpression(node)&&node.expression.getText(homeAst)==='useEffect'&&node.arguments[0]?.getText(homeAst).includes('listCockpitTrips'))effect=node.arguments[0].getText(homeAst);ts.forEachChild(node,findEffect);}findEffect(homeAst);assert.ok(effect);
async function homeFixture({owner='owner-a',failure=false,cleanup=false,offline=false,closeDuringRefresh=false}={}){
 const completed=[],trips=[],states=[],cached=[],requests=[],reads=[];let resolve,reject;const pending=new Promise((yes,no)=>{resolve=yes;reject=no;});
 const closedDuringRead={current:null};
 const {run}=evaluate(`export const run=${effect};`,{closedDuringRead,offline,ownerId:owner,accessToken:owner?'token':undefined,refreshToken:8,onRefreshSettled:token=>completed.push(token),listCockpitTrips:id=>{requests.push(id);return pending},cacheTripList:(id,rows)=>cached.push([id,rows]),readOfflineTrips:id=>{reads.push(id);return [{id:'saved'}]},nextHomeJourney:rows=>rows[0]||null,localIsoDate:()=> '2026-11-02',setTrip:v=>trips.push(typeof v==='function'?v(trips.at(-1)):v),setTripRequest:v=>states.push(v)});
 const stop=run();
 if(cleanup)stop();
 if(closeDuringRefresh)closedDuringRead.current=new Set(['trip-a']);
 if(failure)reject(Error('offline'));
 else resolve(closeDuringRefresh?[{id:'trip-a'},{id:'trip-b'}]:[{id:'trip-a'}]);
 await pending.catch(()=>{});await new Promise(done=>setImmediate(done));
 return{completed,trips,states,cached,reads,requests};
}
test('Completing a trip during pull refresh keeps the other trip on Home and in the offline cache',async()=>{
 const latest=await homeFixture({closeDuringRefresh:true});
 assert.deepEqual(latest.completed,[8]);
 assert.equal(latest.states[0].state,'ready');
 assert.equal(latest.trips[0].value.id,'trip-b');
 assert.deepEqual(latest.trips[0].rows,[{id:'trip-b'}]);
 assert.deepEqual(latest.cached,[['owner-a',[{id:'trip-b'}]]]);
});
test('Home flight completion follows success, failure and local guest loading without false success claims',async()=>{
 const success=await homeFixture();assert.deepEqual(success.completed,[8]);assert.equal(success.states[0].state,'ready');assert.deepEqual(success.cached,[['owner-a',[{id:'trip-a'}]]]);
 const failure=await homeFixture({failure:true});assert.deepEqual(failure.completed,[8]);assert.equal(failure.states[0].state,'error');
 assert.deepEqual((await homeFixture({owner:null})).completed,[8]);
});
test('Offline refresh reads only the active owner cache and skips requests for guests too',async()=>{
 const offline=await homeFixture({offline:true});assert.deepEqual(offline.completed,[8]);assert.deepEqual(offline.reads,['owner-a']);assert.equal(offline.trips[0].value.id,'saved');assert.deepEqual(offline.requests,[]);assert.deepEqual(offline.cached,[]);
 const guest=await homeFixture({offline:true,owner:null});assert.deepEqual(guest.completed,[8]);assert.deepEqual(guest.reads,[]);assert.deepEqual(guest.requests,[]);assert.deepEqual(guest.trips,[]);
 const stale=await homeFixture({offline:true,cleanup:true});assert.deepEqual(stale.completed,[]);assert.deepEqual(stale.trips,[]);
});
test('An unmounted or replaced Home request cannot acknowledge the next screen/owner',async()=>{
 for(const failure of [true,false]){const stale=await homeFixture({cleanup:true,failure});assert.deepEqual(stale.completed,[]);assert.deepEqual(stale.states,[]);assert.deepEqual(stale.trips,[]);assert.deepEqual(stale.cached,[]);}
});
test('Airplane is decorative, reflects only busy/drag state and reduced motion removes flight animation',()=>{
 const source=readFileSync('mobile/src/components/PullRefreshIndicator.tsx','utf8');const css=readFileSync('mobile/src/components/pull-refresh.css','utf8');
 assert.match(source,/role="status"/);assert.match(source,/aria-hidden=\{!visible/);assert.match(source,/aria-hidden="true"/);assert.match(source,/viewBox="0 0 48 48"/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)[\s\S]*animation:none!important/);assert.match(css,/\[data-refreshing\] \.pull-flight-plane\{animation:pull-flight-takeoff/);
 assert.match(css,/color:var\(--theme-ink,#17304d\)/,'Label uses the actual light/dark text token');
 assert.doesNotMatch(appSource,/showNotice\(online \? copy\("Yenileme istendi/,'Request acknowledgement no longer creates a duplicate toast');
});

test('The indicator tracks the finger without restarting a transform transition or queuing the same phase',()=>{
 const output=ts.transpileModule(readFileSync('mobile/src/components/PullRefreshIndicator.tsx','utf8'),{
   fileName:'PullRefreshIndicator.tsx',compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},
 }).outputText;
 const phases=[],writes=[],ref={},exports={};
 const jsx=(type,props)=>({type,props});
 const imports={
   react:{useRef:current=>({current}),useState:init=>[init(),v=>phases.push(v)],useImperativeHandle:(ref,get)=>{ref.current=get();}},
   'react/jsx-runtime':{jsx,jsxs:jsx},'../lib/i18n':{useI18n:()=>({copy:(_,en)=>en})},'../lib/pullRefresh':helpers,'./pull-refresh.css':{},
 };
 vm.runInNewContext(output,{exports,require:name=>imports[name]});
 const tree=exports.PullRefreshIndicator({ref,refreshing:false});
 tree.props.ref.current={style:{setProperty:(name,value)=>{assert.equal(name,'--pull-progress');writes.push(Number(value));}}};
 for(const value of [0,12,21,21,32,62,75,96,96,19,0])ref.current.update(value);
 assert.deepEqual(writes,[12/62,21/62,32/62,1,19/62,0]);
 assert.deepEqual(phases,['pulling','ready','pulling','idle']);
 const css=readFileSync('mobile/src/components/pull-refresh.css','utf8');
 assert.match(css,/\.pull-flight\[data-visible\]\{[^}]*transition:opacity [^,}]+\}/);
 assert.doesNotMatch(css,/\.pull-flight-plane\{[^}]*transition:transform/);
});
