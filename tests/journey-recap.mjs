import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
require('ts-node').register({transpileOnly:true,moduleTypes:{'**':'cjs'},compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const {createMapJourney,addJourneyStop}=require('../mobile/src/lib/mapJourney.ts');
const {startJourneyProgress,completeJourneyStop}=require('../mobile/src/lib/journeyProgress.ts');
const {readJourneyStamps,recordJourneyStamp,subscribeStamps}=require('../mobile/src/lib/journeyStamps.ts');
const {personalExpenses,recapDistance}=require('../mobile/src/lib/journeyRecap.ts');
const {filmChapters,filmCodec}=require('../mobile/src/lib/journeyMovie.ts');

test('stamp requires all stops, persists only city and date, deduplicates and isolates accounts',()=>{
  const storage=new Map();
  globalThis.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
  globalThis.window=new EventTarget();
  const center={latitude:41.01,longitude:28.98};
  let plan=createMapJourney({city:'İstanbul',center,dayCount:1,interests:['culture']});
  for (const n of [1,2]) plan=addJourneyStop(plan,{
    ...center,id:'node/'+n,name:'Private stop '+n,group:'culture',category:'monument',hours:null,
    website:null,free:null,description:null,accessible:null,representedCountry:null,
    sourceUrl:'https://www.openstreetmap.org/node/'+n,fetchedAt:new Date().toISOString(),
  },1);
  const owner='fixture1';
  let updates=0;
  const unsubscribe=subscribeStamps(owner,()=>updates++);
  recordJourneyStamp(plan,1,owner);
  startJourneyProgress(owner,plan,1);
  completeJourneyStop(owner,plan,1,plan.stops[0].id,true);
  recordJourneyStamp(plan,1,owner);
  assert.deepEqual(readJourneyStamps(owner),[]);
  completeJourneyStop(owner,plan,1,plan.stops[1].id,true);
  recordJourneyStamp(plan,1,owner);
  recordJourneyStamp({...plan,city:'Istanbul'},1,owner);
  const stamps=readJourneyStamps(owner);
  assert.equal(stamps.length,1);
  assert.deepEqual(stamps[0],{city:'İstanbul',key:'istanbul',date:stamps[0].date});
  assert.match(stamps[0].date,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(updates,1);
  assert.deepEqual(readJourneyStamps('fixture2'),[]);
  assert.deepEqual(readJourneyStamps(null),[]);
  unsubscribe();
  const key=[...storage.keys()].find(key=>key.includes('city-stamps'));
  storage.set(key,'invalid');
  recordJourneyStamp(plan,1,owner);
  assert.equal(storage.get(key),'invalid');
  delete globalThis.window;
  delete globalThis.localStorage;
});

test('recap excludes other people’s expenses, separates currencies and rejects wrong accounts',()=>{
  const userId='a',other='b';
  const workspace={trip:{id:'t'},members:[{userId}],expenses:[
    {currency:'EUR',amount:100,shares:[{userId,amount:32.11},{userId:other,amount:67.89}]},
    {currency:'EUR',shares:[{userId,amount:2.21}]},
    {currency:'TRY',shares:[{userId,amount:34}]},
    {currency:'USD',shares:[{userId:other,amount:75}]},
  ]};
  assert.deepEqual(personalExpenses(workspace,'t',userId),[{amount:34.32,currency:'EUR'},{amount:34,currency:'TRY'}]);
  assert.throws(()=>personalExpenses(workspace,'another',userId));
  assert.throws(()=>personalExpenses(workspace,'t',other));
  workspace.expenses[0].shares.push({userId,amount:10});
  assert.throws(()=>personalExpenses(workspace,'t',userId));
  assert.equal(recapDistance(0,'en'),'');
  assert.equal(recapDistance(NaN,'en'),'');
  assert.equal(recapDistance(510,'tr'),'510 m');
  assert.equal(recapDistance(3210,'tr'),'3,21 km');
});

test('film has ordered highlights including the last stop and is optional without recording support',()=>{
  const names=Array.from({length:17},(_,n)=>'Stop '+(n+1));
  const scenes=filmChapters(names);
  assert.equal(scenes.length,8);
  assert.deepEqual(scenes[0],{order:1,name:'Stop 1'});
  assert.deepEqual(scenes.at(-1),{order:17,name:'Stop 17'});
  assert.ok(scenes.every(({order,name},i)=>name===names[order-1]&&(!i||order>scenes[i-1].order)));
  assert.deepEqual(filmChapters(['One']),[{order:1,name:'One'}]);
  assert.equal(filmCodec(),undefined);
});

// Exercise the real form handlers with a controllable recorder. A detached
// button drops browser focus to body, even while the enclosing sheet is open.
function recapFilm(){
  const source=readFileSync('mobile/src/components/JourneyRecap.tsx','utf8');
  const code=ts.transpileModule(source,{fileName:'JourneyRecap.tsx',compilerOptions:{
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
  }}).outputText;
  const exports={},document={body:{}},slots=[],jobs=[],scrolls=[];
  document.activeElement=document.body;
  let cursor,layouts,updates=0,nodes;
  const jsx=(type,props)=>{
    const node={type,props,focus:()=>{document.activeElement=node;}};
    if(props.ref)props.ref.current=node;
    nodes.push(node);return node;
  };
  const modules={
    'react/jsx-runtime':{jsx,jsxs:jsx},
    react:{
      useState(value){
        const i=cursor++;
        if(!(i in slots))slots[i]=typeof value==='function'?value():value;
        return [slots[i],next=>{updates++;slots[i]=next;}];
      },
      useRef:value=>slots[cursor++]??={current:value},
      useLayoutEffect:fn=>layouts.push(fn),useEffect:()=>{},
    },
    '../lib/i18n':{useI18n:()=>({copy:(_tr,en)=>en,locale:'en',dateLocale:'en'})},
    '../lib/journeyStamps':{readJourneyStamps:()=>[]},
    '../lib/mapJourney':{journeyDayStops:()=>[{place:{id:'one',name:'One'}}]},
    '../lib/journeyRecap':{recapDistance},
    '../lib/journeyMovie':{
      filmCodec:()=>true,
      renderFilm:(_canvas,_data,signal,progress)=>new Promise((resolve,reject)=>{
        jobs.push({resolve,reject,progress});
        signal.addEventListener('abort',()=>reject(Error('cancelled')));
      }),
    },
  };
  vm.runInNewContext(code,{require:id=>modules[id]||{},exports,document,AbortController,URL:{createObjectURL:()=> 'blob:example'}});
  const find=name=>nodes.find(n=>n.props.className===name||n.type===name);
  const render=()=>{
    cursor=0;layouts=[];nodes=[];
    const body=exports.default({journey:{city:'Paris'},day:1,completedIds:['one']});
    body.type(body.props);
    Object.assign(find('jr-stage'),{
      querySelector:selector=>selector==='video'?find('video'):find('jr-rendering')?.props.children.at(-1)??find('jr-primary'),
      scrollIntoView:options=>scrolls.push(options.behavior),
    });
    layouts.forEach(fn=>fn());
  };
  return {render,find,document,scrolls,jobs,get updates(){return updates;}};
}

test('The film meter updates without rerendering the ticket and cancel, retry and preview replace lost focus',async()=>{
  const app=recapFilm(),{render,find,jobs,document}=app;
  render();
  assert.equal(document.activeElement,document.body,'JourneyTour chooses the initial control');
  for(const outcome of ['cancel','fail','success']){
    const create=find('jr-primary');
    create.props.onClick();create.props.onClick();
    assert.equal(jobs.length,1);
    const job=jobs.pop();document.activeElement=document.body;render();
    const cancel=find('jr-rendering').props.children.at(-1);
    assert.equal(document.activeElement,cancel);
    const count=app.updates;
    for(let i=0;i<=99;i++)job.progress(i);
    assert.equal(find('progress').value,99);
    assert.equal(app.updates,count);
    if(outcome==='cancel')cancel.props.onClick();
    else if(outcome==='fail')job.reject(Error('test'));
    else job.resolve({});
    await new Promise(resolve=>setImmediate(resolve));
    document.activeElement=document.body;render();
    assert.equal(document.activeElement,find(outcome==='success'?'video':'jr-primary'));
    assert.equal(!!find('p'),outcome==='fail');
  }
  assert.deepEqual(app.scrolls,Array(6).fill('instant'));
});

test('A completed movie does not pull focus back from the route controls',async()=>{
  const app=recapFilm();app.render();app.find('jr-primary').props.onClick();app.render();
  const elsewhere={};app.document.activeElement=elsewhere;
  app.jobs[0].resolve({});await new Promise(resolve=>setImmediate(resolve));app.render();
  assert.equal(app.document.activeElement,elsewhere);
  assert.deepEqual(app.scrolls,['instant']);
});
