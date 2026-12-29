import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const jsx=(type,props,key)=>{if(props?.ref && typeof props.ref==='object')props.ref.current={};return{type,props,key};};
const nodes=value=>!value||typeof value!=='object'?[]:[value,...[value.props?.children].flat(Infinity).flatMap(nodes)];
const text=value=>Array.isArray(value)?value.map(text).join(''):value?.props?text(value.props.children):typeof value==='string'?value:'';
function hookHost(){
 const slots=[];let cursor,dirty,effects,tree;
 const changed=(a,b)=>!a||!b||a.length!==b.length||b.some((v,i)=>!Object.is(v,a[i]));
 const react={useState(initial){const i=cursor++;if(!slots[i])slots[i]={value:typeof initial==='function'?initial():initial};return[slots[i].value,next=>{const v=typeof next==='function'?next(slots[i].value):next;if(!Object.is(v,slots[i].value)){slots[i].value=v;dirty=true;}}];},useRef(initial){const i=cursor++;return slots[i]||(slots[i]={current:initial});},useEffect(fn,deps){const i=cursor++,old=slots[i];if(changed(old?.deps,deps)){slots[i]={...old,deps};effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}}};
 return{react,render(fn){for(let i=0;i<20;i++){cursor=0;dirty=false;effects=[];tree=fn();effects.forEach(f=>f());if(!dirty)return tree;}throw Error('render loop');},dispose(){slots.forEach(s=>s?.cleanup?.());}};
}
function harness({locale='en',accessToken='token',viewport=false}={}){
 let host,key,tree;const subscriptions=[],observers=[],timers=new Map(),events=new Map();let opened=0,time=0,timerId=0;
 const navigator={onLine:true};
 const window={setTimeout(fn,ms){timers.set(++timerId,{fn,at:time+ms});return timerId;},clearTimeout(id){timers.delete(id);},addEventListener(name,fn){if(!events.has(name))events.set(name,new Set());events.get(name).add(fn);},removeEventListener(name,fn){events.get(name)?.delete(fn);}};
 class Clock extends Date {static now(){return time;}}
 const react=Object.fromEntries(['useState','useRef','useEffect'].map(name=>[name,(...args)=>host.react[name](...args)]));
 const imports={react,'react/jsx-runtime':{jsx,jsxs:jsx},'../lib/i18n':{useI18n:()=>({locale,copy:(tr,en,sq)=>locale==='tr'?tr:locale==='sq'?sq:en})},'../lib/communityTranslation':{communityTranslationQueue:{subscribe(input,listener,retry){const entry={input,listener,retry,cancelled:false};subscriptions.push(entry);return()=>entry.cancelled=true;}}}};
 const result={exports:{}};const source=ts.transpileModule(readFileSync('mobile/src/components/ForumTranslation.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 class Observer{constructor(callback){this.callback=callback;observers.push(this);}observe(){this.observed=true;}disconnect(){this.disconnected=true;}}
 vm.runInNewContext(`(function(require,module,exports){${source}\n})`,{window,navigator,Date:Clock,...(viewport?{IntersectionObserver:Observer}:{})})(name=>{if(name.endsWith('.css'))return{};assert.ok(imports[name],name);return imports[name];},result,result.exports);
 let props={text:'Merhaba gezgin',title:'Yeni soru',accessToken,children:(display,title)=>jsx('button',{onClick:()=>opened++,children:[jsx('h3',{children:title}),jsx('p',{children:display})]})};
 const h={subscriptions,observers,get tree(){return tree;},get opened(){return opened;},render(next={}){props={...props,...next};const outer=result.exports.ForumTranslation(props);if(typeof outer.type!=='function'){host?.dispose();host=undefined;tree=outer;return tree;}if(!host||key!==outer.key){host?.dispose();host=hookHost();key=outer.key;}tree=host.render(()=>outer.type(outer.props));return tree;},locale(next){locale=next;return h.render();},resolve(index,result){subscriptions[index].listener(result);return h.render();},advance(ms){time+=ms;for(const[id,timer]of timers)if(timer.at<=time){timers.delete(id);timer.fn();}return h.render();},online(){navigator.onLine=true;for(const fn of events.get('online')||[])fn();return h.render();},dispose(){host?.dispose();}};
 h.render();return h;
}
test('visible community text translates automatically into app language without controls and preserves clickable title/body layout',()=>{
 const h=harness();try{
  assert.equal(h.subscriptions.length,1);assert.equal(h.subscriptions[0].input.locale,'en');assert.match(text(h.tree),/Loading content/);assert.ok(!text(h.tree).includes('Merhaba'));
  h.resolve(0,{status:'ready',text:'Hello traveller',title:'New question'});assert.match(text(h.tree),/New questionHello traveller/);assert.equal(h.tree.props.lang,'en');
  assert.equal(nodes(h.tree).filter(n=>n.type==='select').length,0);assert.equal(nodes(h.tree).filter(n=>n.type==='button').length,1);
  nodes(h.tree).find(n=>n.type==='button').props.onClick();assert.equal(h.opened,1);assert.equal(h.subscriptions[0].input.text,'Merhaba gezgin');
 }finally{h.dispose();}
});
test('viewport gate defers provider work for off-screen rows and cleans observation on exit',()=>{
 const h=harness({viewport:true});try{
  assert.equal(h.subscriptions.length,0);assert.equal(h.observers[0].observed,true);
  h.observers[0].callback([{isIntersecting:false}]);h.render();assert.equal(h.subscriptions.length,0);
  h.observers[0].callback([{isIntersecting:true}]);h.render();assert.equal(h.subscriptions.length,1);assert.equal(h.observers[0].disconnected,undefined);
  h.observers[0].callback([{isIntersecting:false}]);h.render();assert.equal(h.subscriptions[0].cancelled,true);
 }finally{h.dispose();}assert.equal(h.subscriptions[0].cancelled,true);
});

test('a slow question stays operable during pending translation and never reuses the old body after edit',()=>{
 const h=harness();
 try{
  h.advance(1200);
  const button=nodes(h.tree).find(node=>node.type==='button');
  assert.ok(button,'open question without waiting for the translation service');
  assert.match(text(button),/Yeni soruMerhaba gezgin/);
  button.props.onClick();assert.equal(h.opened,1);
  h.render({text:'Yeni içerik',title:'Başlık'});
  h.resolve(0,{status:'ready',text:'Ignored translation',title:'Old question'});
  assert.doesNotMatch(text(h.tree),/Merhaba|Ignored|Old question/);
  h.advance(1200);
  assert.match(text(h.tree),/BaşlıkYeni içerik/);
  h.resolve(1,{status:'ready',text:'New body',title:'New topic'});
  assert.match(text(h.tree),/New topicNew body/);
  assert.doesNotMatch(text(h.tree),/Yeni içerik|Translating/);
 }finally{h.dispose();}
});

test('returning to a mounted translated row keeps it readable without starting new work after cache expiry',()=>{
 const h=harness({viewport:true});
 const scroll=visible=>{h.observers[0].callback([{isIntersecting:visible}]);h.render();};
 try{
  scroll(true);h.resolve(0,{status:'ready',text:'First result',title:'Question'});
  scroll(false);h.advance(601000);scroll(true);
  assert.equal(h.subscriptions.length,1);assert.match(text(h.tree),/First result/);
 }finally{h.dispose();}
});

test('scrolling away and returning cannot reset the two-retry cap on the same failed row',()=>{
 const h=harness({viewport:true});
 const scroll=visible=>{h.observers.at(-1).callback([{isIntersecting:visible}]);h.render();};
 try{
  scroll(true);
  for(let i=0;i<3;i++){h.resolve(i,{status:'failed',retryAt:5000,retryOnReconnect:true});h.online();}
  assert.equal(h.subscriptions.length,3);
  scroll(false);h.advance(61000);scroll(true);h.online();
  assert.equal(h.subscriptions.length,3);assert.match(text(h.tree),/Merhaba gezgin/);
  h.render({text:'New text'});scroll(true);
  assert.equal(h.subscriptions.length,4);
 }finally{h.dispose();}
});

test('temporary failures recover on reconnect or backoff with a strict two-retry cap and no extra controls',()=>{
 const h=harness();try{
  h.resolve(0,{status:'failed',retryAt:60000,retryOnReconnect:true});h.online();assert.equal(h.subscriptions.length,2);assert.equal(h.subscriptions[1].retry,true);
  h.advance(1000);h.online();assert.equal(h.subscriptions.length,2,'A pending retry is never aborted/replaced by the previous failure timer');
  h.resolve(1,{status:'failed',retryAt:60000,retryOnReconnect:false});h.online();assert.equal(h.subscriptions.length,2);
  h.advance(60051);assert.equal(h.subscriptions.length,3);h.resolve(2,{status:'failed',retryAt:120100,retryOnReconnect:true});h.online();h.advance(120000);assert.equal(h.subscriptions.length,3);
  assert.match(text(h.tree),/original text/);
 }finally{h.dispose();}
 const success=harness();try{success.resolve(0,{status:'failed',retryAt:60000});success.advance(60051);success.resolve(1,{status:'ready',text:'Recovered',title:'Recovered title'});assert.match(text(success.tree),/Recovered titleRecovered/);assert.doesNotMatch(text(success.tree),/unavailable/);}finally{success.dispose();}
});

test('retry waits offscreen and account/language changes cancel timers and ignore late results',()=>{
 const h=harness({viewport:true});try{
  h.observers[0].callback([{isIntersecting:true}]);h.render();h.resolve(0,{status:'failed',retryAt:60000,retryOnReconnect:true});
  h.observers[0].callback([{isIntersecting:false}]);h.render();h.advance(61000);h.online();assert.equal(h.subscriptions.length,1);
  h.observers[0].callback([{isIntersecting:true}]);h.render();h.resolve(1,{status:'failed',retryAt:61000});h.advance(51);assert.equal(h.subscriptions.length,3);
  h.render({accessToken:'OTHER'});h.resolve(2,{status:'ready',text:'Old account',title:'Private'});assert.doesNotMatch(text(h.tree),/Old account/);h.advance(120000);assert.equal(h.subscriptions.length,3);
  h.locale('sq');assert.match(text(h.tree),/ngarkohet/);
 }finally{h.dispose();}
});
test('language/session/text changes clear previous display immediately and unsubscribe obsolete work',()=>{
 const h=harness();try{
  h.resolve(0,{status:'ready',text:'Hello traveller',title:'New question'});h.locale('sq');assert.equal(h.subscriptions[0].cancelled,true);assert.ok(!text(h.tree).includes('Hello'));assert.match(text(h.tree),/ngarkohet/);
  assert.equal(h.subscriptions[1].input.locale,'sq');h.resolve(1,{status:'ready',text:'Përshëndetje',title:'Pyetje'});assert.match(text(h.tree),/Përshëndetje/);
  h.render({accessToken:'other',text:'Yeni metin'});assert.equal(h.subscriptions[1].cancelled,true);assert.ok(!text(h.tree).includes('Përshëndetje'));assert.equal(h.subscriptions[2].input.accessToken,'other');
 }finally{h.dispose();}
});
test('guests translate automatically; a failed translation plainly falls back to unchanged original without a false translated label',()=>{
 const h=harness({accessToken:''});try{
  assert.equal(h.subscriptions.length,1);assert.equal(h.subscriptions[0].input.accessToken,'');h.resolve(0,{status:'failed'});
  assert.match(text(h.tree),/Merhaba gezgin/);assert.match(text(h.tree),/Translation unavailable; showing the original text/);assert.equal(h.tree.props.lang,undefined);assert.equal(nodes(h.tree).some(n=>n.type==='select'),false);
 }finally{h.dispose();}
});

test('known route source locale renders immediately and changing app locale translates only display text',()=>{
 const h=harness({locale:'tr',viewport:true});try{
  h.render({sourceLocale:'tr',inline:true,children:undefined});assert.equal(h.subscriptions.length,0);assert.match(text(h.tree),/Merhaba gezgin/);
  h.locale('en');h.observers.at(-1).callback([{isIntersecting:true}]);h.render();assert.equal(h.subscriptions.length,1);
  assert.equal(h.tree.type,'span');assert.equal(nodes(h.tree).some(node=>node.type==='div'||node.type==='p'),false);
  h.resolve(0,{status:'ready',text:'Hello traveller',title:'New question'});assert.match(text(h.tree),/Hello traveller/);
  h.locale('tr');assert.match(text(h.tree),/Merhaba gezgin/);assert.equal(h.subscriptions[0].cancelled,true);assert.equal(h.subscriptions.length,1);
  h.locale('sq');h.observers.at(-1).callback([{isIntersecting:true}]);h.render();assert.equal(h.subscriptions[1].input.locale,'sq');assert.equal(h.subscriptions[1].input.text,'Merhaba gezgin');
 }finally{h.dispose();}
});

test('a standalone inline route still shows its own failure and clears the notice on recovery',()=>{
 const h=harness();
 try{
  h.render({inline:true,children:undefined,title:undefined});
  h.resolve(1,{status:'failed',retryAt:60000,retryOnReconnect:true});
  assert.equal(h.tree.type,'span');
  assert.match(text(h.tree),/Merhaba gezginTranslation unavailable/);
  h.online();
  h.resolve(2,{status:'ready',text:'Hello traveller'});
  assert.equal(text(h.tree),'Hello traveller');
 }finally{h.dispose();}
});

test('an itinerary reports one failure across visible rows until the last retry succeeds or the row leaves',()=>{
 const host=hookHost(), result={exports:{}};
 const imports={
  react:{...host.react,createContext:()=>({Provider:'Provider'}),useCallback:fn=>fn,useContext:()=>report},
  'react/jsx-runtime':{jsx,jsxs:jsx},
  './ForumTranslation':{ForumTranslation:'ForumTranslation'},
  '../lib/i18n':{useI18n:()=>({locale:'en',copy:(_tr,en)=>en})},
  '../../../lib/travel-assistant/journey-plan-labels':{localizeQuotedJourneyInterests:value=>value},
 };
 const code=ts.transpileModule(readFileSync('mobile/src/components/RouteTranslation.tsx','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
 }).outputText;
 vm.runInNewContext(code,{exports:result.exports,require:name=>imports[name]});
 const render=()=>host.render(()=>result.exports.RouteTranslationGroup({children:null}));
 const report=render().props.value;
 const status=()=>nodes(render()).filter(n=>n.props?.role==='status'&&text(n));
 const rows=Array.from({length:5},()=>harness());
 try{
  assert.equal(status().length,0);
  rows.forEach((row,i)=>{
   const original='Original: day '+i;
   const field=result.exports.RouteTranslation({text:original,accessToken:'token'});
   row.render({title:undefined,children:undefined,...field.props});
   row.resolve(1,{status:'failed',retryAt:60000,retryOnReconnect:true});
   assert.equal(text(row.tree),original);
   assert.equal(status().length,1);
  });
  assert.match(text(status()),/original language/);
  rows[0].render({sourceLocale:'en'});
  for(const row of rows.slice(1)){
   row.online();
   assert.equal(status().length,1);
   row.resolve(2,{status:'ready',text:'Recovered'});
   assert.equal(text(row.tree),'Recovered');
  }
  assert.equal(status().length,0);
  rows[0].render({sourceLocale:undefined});
  rows[0].resolve(2,{status:'failed'});
  assert.equal(status().length,1);
  rows[0].dispose();
  assert.equal(status().length,0);
 }finally{rows.slice(1).forEach(row=>row.dispose()); host.dispose();}
});
