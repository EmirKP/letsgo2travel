import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=ts.transpileModule(readFileSync('mobile/src/lib/theme.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;
const bootstrap=/<script>([\s\S]*?)<\/script>/.exec(readFileSync('mobile/index.html','utf8'))[1];

function device({dark=false,stored=null}={}){
  const media=Object.assign(new EventTarget(),{matches:dark});
  const state={stored,denied:false,blocked:false,reads:0,writes:0,dom:0};
  const store={
    getItem(key){assert.equal(key,'l2t-theme');state.reads++;if(state.blocked)throw Error('blocked');return state.stored;},
    setItem(key,value){assert.equal(key,'l2t-theme');if(state.denied)throw Error('full');state.writes++;state.stored=value;},
  };
  const window=Object.assign(new EventTarget(),{localStorage:store,matchMedia:()=>media});
  const track=obj=>new Proxy(obj,{set(target,key,value){state.dom++;return Reflect.set(target,key,value);}});
  const meta=content=>track({content,setAttribute(key,value){this[key]=value;}});
  const color=meta('#0877b8'),scheme=meta('light');
  const root={dataset:track({}),style:track({})};
  const document=Object.assign(new EventTarget(),{
    documentElement:root,hidden:false,defaultView:window,
    querySelector:selector=>selector.includes('theme-color')?color:scheme,
  });
  window.document=document;
  const globals={window,document,exports:{}};
  vm.runInNewContext(bootstrap,globals);
  state.dom=0;
  vm.runInNewContext(source,globals);
  const theme=globals.exports;
  const show=()=>window.dispatchEvent(new Event('pageshow'));
  const visible=value=>{document.hidden=!value;document.dispatchEvent(new Event('visibilitychange'));};
  const storage=(newValue,key='l2t-theme')=>window.dispatchEvent(Object.assign(new Event('storage'),{storageArea:store,key,newValue}));
  function expect(preference,resolved){
    const snap=theme.getThemeSnapshot();
    assert.equal(snap.preference,preference);assert.equal(snap.resolved,resolved);
    assert.equal(root.dataset.theme,resolved);assert.equal(root.style.colorScheme,resolved);
    assert.equal(scheme.content,resolved);assert.equal(color.content,resolved==='dark'?'#101b2d':'#0877b8');
  }
  return {state,media,theme,visible,show,storage,expect};
}

test('Bootstrap, duplicate device events and preference-only changes avoid repeating root and meta writes',()=>{
  for(const dark of [true,false]){
    const f=device({dark}),{theme,state}=f,appearance=dark?'dark':'light';
    const stop=theme.initializeTheme();f.expect('system',appearance);
    assert.equal(state.dom,0,'runtime reused the first-paint palette');
    let changes=0;const unsubscribe=theme.subscribeTheme(()=>changes++);
    theme.setThemePreference(appearance);theme.setThemePreference('system');
    f.media.dispatchEvent(new Event('change'));f.show();f.visible(true);
    assert.equal(changes,2);assert.equal(state.writes,2);assert.equal(state.dom,0);
    unsubscribe();stop();
  }
});

test('System colors recover a missed change on both resume signals without duplicate notifications or writes',()=>{
  for(const event of ['visibility','pageshow']){
    const f=device(),stop=f.theme.initializeTheme();
    let changes=0;const unsubscribe=f.theme.subscribeTheme(()=>changes++);
    f.media.matches=true;
    if(event==='visibility'){
      f.visible(false);f.expect('system','light');f.visible(true);
    }else f.show();
    f.expect('system','dark');
    const count=f.state.dom;
    f.show();f.visible(true);f.media.dispatchEvent(new Event('change'));
    assert.equal(f.state.dom,count);assert.equal(changes,1);assert.equal(f.state.writes,0);
    unsubscribe();stop();
  }
});

test('Resume reconciles a missed remote choice, while older storage events cannot replay old palettes',()=>{
  const f=device(),stop=f.theme.initializeTheme();
  let changes=0;const unsubscribe=f.theme.subscribeTheme(()=>changes++);
  f.state.stored='dark';f.show();f.expect('dark','dark');
  f.storage('light');f.storage(null,null);f.expect('dark','dark');
  assert.equal(changes,1);assert.equal(f.state.writes,0);
  f.theme.setThemePreference('light');f.storage('dark');f.expect('light','light');
  assert.equal(changes,2);assert.equal(f.state.writes,1);
  f.state.stored=null;f.media.matches=true;f.visible(true);f.expect('system','dark');
  unsubscribe();stop();
});

test('Failed writes keep a session-only preference on resume and blocked reads retain the latest known choice',()=>{
  const f=device({stored:'dark'}),stop=f.theme.initializeTheme();
  f.state.denied=true;f.theme.setThemePreference('light');
  f.media.matches=true;f.show();f.visible(true);f.expect('light','light');
  f.state.denied=false;f.theme.setThemePreference('system');f.show();f.expect('system','dark');
  f.state.blocked=true;f.storage('light');f.visible(true);f.expect('light','light');
  assert.equal(f.state.writes,1);
  stop();
});

test('Theme lifetime owns one resume handler through nested mounts and no callbacks survive final teardown',()=>{
  const f=device(),first=f.theme.initializeTheme(),second=f.theme.initializeTheme();
  f.media.matches=true;first();first();f.show();f.expect('system','dark');
  second();f.media.matches=false;const reads=f.state.reads;
  f.show();f.visible(true);f.storage('light');f.media.dispatchEvent(new Event('change'));
  assert.equal(f.state.reads,reads);f.expect('system','dark');
  const last=f.theme.initializeTheme();f.expect('system','light');last();
});
