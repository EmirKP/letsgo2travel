import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const jsx=(type,props,key)=>({type,props,key});
const nodes=value=>!value||typeof value!=='object'?[]:[value,...[value.props?.children].flat(Infinity).flatMap(nodes)];
const text=value=>Array.isArray(value)?value.map(text).join(''):value?.props?text(value.props.children):typeof value==='string'?value:'';
function load(file,imports,globals={}) {
  const fixture={exports:{}};
  const source=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`,globals)(name=>name.endsWith('.css')?{}:imports[name],fixture,fixture.exports);
  return fixture.exports;
}
function harness(view = 'home', { task, intent, navigationTop, initialProgress, initialActive = true } = {}) {
  const slots=[];let cursor,dirty,effects,tree,active=initialActive,paused=false,keyboardOpen=false,revision=0,frames=[];const observers=new Set(),windowEvents=new Map(),docEvents=new Map(),examples=[];
  const react={
    useState(initial){const i=cursor++;if(!slots[i])slots[i]={value:typeof initial==='function'?initial():initial};return[slots[i].value,next=>{const v=typeof next==='function'?next(slots[i].value):next;if(!Object.is(v,slots[i].value)){slots[i].value=v;dirty=true;}}];},
    useCallback(fn,deps){const i=cursor++,old=slots[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j])))slots[i]={value:fn,deps};return slots[i].value;},
    useEffect(fn,deps){const i=cursor++,old=slots[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j]))){slots[i]={...old,deps};effects.push(()=>{old?.cleanup?.();slots[i].cleanup=fn();});}},
  };
  const store=new Map(),storage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};
  const progress=load('mobile/src/lib/appGuide.ts',{}, {window:{localStorage:storage}});progress.saveGuideProgress(initialProgress || {active:true,seen:[]});
  const body={},sheet={getBoundingClientRect:()=>({top:40,left:0,width:390,height:700})},targets=[];
  const nav={closest:()=>null,getClientRects:()=>[{}],getBoundingClientRect:()=>({top:navigationTop})};
  const doc={body,querySelectorAll:selector=>selector==='nav.bottom-nav'?(navigationTop?[nav]:[]):targets.filter(t=>`[data-guide="${t.guide}"]`===selector),addEventListener:(key,fn)=>docEvents.set(key,fn),removeEventListener:key=>docEvents.delete(key)};
  const win={innerWidth:390,innerHeight:844,requestAnimationFrame:fn=>{frames.push(fn);return frames.length;},cancelAnimationFrame:()=>{},addEventListener:(key,fn)=>windowEvents.set(key,fn),removeEventListener:key=>windowEvents.delete(key)};
  class Observer { constructor(fn){this.fn=fn;}observe(){observers.add(this);}disconnect(){observers.delete(this);} }
  const {AppGuide}=load('mobile/src/components/AppGuide.tsx',{react,'react/jsx-runtime':{jsx,jsxs:jsx},'react-dom':{createPortal:(children,host)=>({type:'portal',props:{children,host}})},'../lib/appGuide':progress,'../lib/i18n':{useI18n:()=>({copy:(tr,en)=>en})},'./Icon':{Icon:'Icon'}},{document:doc,window:win,MutationObserver:Observer});
  const h={progress,targets,sheet,body,observers,windowEvents,docEvents,examples,get tree(){return tree;},render(){for(let n=0;n<25;n++){cursor=0;dirty=false;effects=[];tree=AppGuide({active,revision,paused,keyboardOpen,view,task,intent,onOpenExample:()=>examples.push('example'),onStop:()=>{active=false;progress.saveGuideProgress({...progress.readGuideProgress(),active:false});}});effects.forEach(fn=>fn());if(!dirty)return tree;}throw Error('render loop');},
    mutate(){for(const observer of observers)observer.fn();return h.flush();},
    queued(){return frames.length;},
    flush(){const pending=frames;frames=[];pending.forEach(fn=>fn());return h.render();},
    target(guide,{inert=false,insideSheet=false,top=180,hidden=false}={}){const events=new Map(),classes=new Set(),attrs=new Map([['aria-describedby','existing-description'],['data-guide',guide]]);const t={guide,inert,top,hidden,insideSheet,actions:0,scrolls:0,classes,attrs,
      closest:selector=>selector==='.event-search-card'&&t.filterControl?{querySelector:()=>t.filterControl}:selector==='[data-guide="event-save"]'&&guide==='event-save'?t:selector.startsWith('[inert]')?(t.inert?{}:null):(t.insideSheet?sheet:null),getClientRects:()=>t.hidden?[]:[{}],getBoundingClientRect:()=>({left:30,top:t.top,width:300,height:48,bottom:t.top+48}),classList:{add:v=>classes.add(v),remove:v=>classes.delete(v)},getAttribute:key=>attrs.get(key)||null,setAttribute:(key,v)=>attrs.set(key,v),removeAttribute:key=>attrs.delete(key),addEventListener:(key,fn)=>events.set(key,fn),removeEventListener:key=>events.delete(key),focus(){t.focused=true;},scrollIntoView(options){t.scrolls++;t.scrollOptions=options;t.top=180;},act(key){t.actions++;events.get(key)?.();}};targets.push(t);return t;},
    click(label){const b=nodes(tree).find(n=>n.type==='button'&&(text(n)===label||n.props['aria-label']===label));assert.ok(b,label);assert.notEqual(b.props.disabled,true);b.props.onClick();h.render();},keyboard(value,height=400){keyboardOpen=value;win.visualViewport={height:value?height:844,offsetTop:0,addEventListener(){},removeEventListener(){}};return h.mutate();},pause(value){paused=value;return h.render();},reopen(){active=true;progress.saveGuideProgress({active:true,seen:[]});revision++;return h.render();},dispose(){slots.forEach(slot=>slot?.cleanup?.());},
  };return h;
}

test('Restarting a previously completed lesson waits for the new revision instead of completing it with old progress',()=>{
  const completed=['exploreSearch','explorePlace','exploreSave','exploreBack','plans','savedCountries','savedCountryOpen'];
  for(const previous of [{seen:completed,skipped:[]},{seen:completed.slice(0,3),skipped:completed.slice(3)}]){
  const h=harness('explore',{task:'inspiration',initialActive:false,initialProgress:{active:false,...previous,task:'inspiration'}});try{
    h.target('explore-search');h.render();assert.equal(h.tree,null);
    h.reopen();
    assert.equal(h.progress.readGuideProgress().active,true,'Starting again must not immediately call the completion/stop callback with stale seen steps');
    assert.deepEqual([...h.progress.readGuideProgress().seen],[]);assert.deepEqual(h.progress.readGuideProgress().skipped || [],[]);
    assert.match(text(h.tree),/Start exploring with a place/);
    assert.ok(nodes(h.tree).some(node=>node.type==='button'&&text(node)==='Skip'));
    assert.ok(nodes(h.tree).some(node=>node.type==='button'&&node.props['aria-label']==='Close tour'));
    h.click('Skip');assert.deepEqual([...h.progress.readGuideProgress().skipped],['exploreSearch']);
    h.reopen();assert.equal(h.progress.readGuideProgress().active,true);assert.match(text(h.tree),/Start exploring with a place/);
  }finally{h.dispose();}
  }
});

test('Guide follows actual visible controls into the active Sheet outside inert root, without blocking their actions',()=>{
  const h=harness();try{
    const plans=h.target('nav-plans',{inert:true,top:760});
    const destination=h.target('journey-destination',{insideSheet:true});h.render();
    assert.equal(h.tree.props.host,h.sheet,'Guide is in the real top dialog and keyboard focus trap, not the inert App root');
    assert.match(text(h.tree),/Choose where to go/);assert.ok(destination.classes.has('app-guide-target'));assert.equal(plans.classes.size,0);assert.equal(destination.focused,undefined,'Guide never steals focus from typing');
    assert.equal(destination.attrs.get('aria-describedby'),'existing-description app-guide-description');
    destination.act('input');h.render();assert.equal(h.tree,null);assert.equal(destination.actions,1);assert.equal(destination.attrs.get('aria-describedby'),'existing-description');
    assert.deepEqual([...h.progress.readGuideProgress().seen],['destination']);
    const edit=h.target('journey-edit',{insideSheet:true}),save=h.target('journey-save',{insideSheet:true,top:80});h.mutate();assert.match(text(h.tree),/Make the route yours/);
    edit.act('click');h.render();assert.equal(edit.actions,1);assert.match(text(h.tree),/Save your route/);assert.equal(save.actions,0,'Teaching never saves or generates a plan automatically');
    save.act('click');h.render();assert.equal(h.tree,null);assert.equal(save.actions,1);
  }finally{h.dispose();}
});

test('Tour can be dismissed and reopened, omits hidden/offscreen controls and cleans every listener when paused',()=>{
  const h=harness();try{
    const destination=h.target('journey-destination',{insideSheet:true,top:900});h.render();assert.equal(h.tree,null,'Hidden controls are never scrolled or clicked for the user');
    destination.top=200;h.mutate();assert.ok(h.tree);h.click('Close tour');assert.equal(h.tree,null);assert.equal(h.progress.readGuideProgress().active,false);assert.equal(h.observers.size,0);assert.equal(destination.classes.size,0);
    h.reopen();assert.match(text(h.tree),/Choose where to go/);h.click('Got it');assert.equal(h.tree,null);assert.equal(destination.focused,true);
    h.reopen();h.pause(true);assert.equal(h.tree,null);assert.equal(h.observers.size,0);assert.equal(h.docEvents.size,0);assert.equal(h.windowEvents.size,0);assert.equal(destination.classes.size,0);
  }finally{h.dispose();}
});

test('Navigation lessons use real Plans and Tools buttons and retain progress without rerunning earlier questions',()=>{
  const h=harness();try{
    const plans=h.target('nav-plans',{top:760}),tools=h.target('nav-tools',{top:760});h.render();assert.equal(h.tree.props.host,h.body);assert.match(text(h.tree),/Your plans live here/);
    plans.act('click');h.render();assert.match(text(h.tree),/Find help in Tools/);tools.act('click');h.render();assert.equal(h.tree,null);
    assert.deepEqual([...h.progress.readGuideProgress().seen],['plans','tools']);assert.equal(plans.actions,1);assert.equal(tools.actions,1);
  }finally{h.dispose();}
});


test('Route lazy loading never flashes navigation lessons before its actual destination field exists',()=>{
  const h=harness('route');try{h.target('nav-plans',{top:760});h.target('nav-tools',{top:760});h.render();assert.equal(h.tree,null);h.target('journey-destination',{insideSheet:true});h.mutate();assert.match(text(h.tree),/Choose where to go/);}finally{h.dispose();}
});

test('Detailed Home lessons teach real search and Event Radar controls, support back, skip and restart without triggering navigation',()=>{
  const h=harness();try{
    const search=h.target('home-search'),route=h.target('home-route'),events=h.target('home-events');h.render();
    assert.match(text(h.tree),/What are you looking for/);assert.doesNotMatch(text(h.tree),/Istanbul/);h.click('How do I do this?');assert.match(text(h.tree),/Istanbul/);assert.match(text(h.tree),/currency/);
    h.click('Got it');assert.match(text(h.tree),/Create your first route/);assert.equal(search.actions,0);assert.equal(route.actions,0);
    h.click('Back');assert.match(text(h.tree),/What are you looking for/);h.click('Got it');assert.match(text(h.tree),/Create your first route/);
    h.click('Skip');assert.match(text(h.tree),/Discover Event Radar/);h.click('How do I do this?');assert.match(text(h.tree),/country, optional city and dates/);assert.equal(events.actions,0);
    h.click('Restart guide');assert.match(text(h.tree),/What are you looking for/);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
    search.act('input');h.render();assert.match(text(h.tree),/Create your first route/);assert.equal(search.actions,1);
    h.click('Close tour');assert.equal(h.tree,null);assert.equal(events.classes.size,0);
  }finally{h.dispose();}
});

test('Profile lesson teaches the current help path and the top language control without opening settings',()=>{
  const h=harness('profile');try{
    const profile=h.target('nav-profile',{top:760});h.render();
    assert.match(text(h.tree),/Manage your account and preferences in Profile/);
    assert.match(text(h.tree),/flag button at the top/);
    h.click('How do I do this?');
    assert.match(text(h.tree),/Profile → Preferences & privacy → App & help → How to use/);
    assert.doesNotMatch(text(h.tree),/App → Get to know the app|language and appearance from Profile/);
    assert.equal(profile.actions,0);
  }finally{h.dispose();}
});

test('Day and discovery lessons describe real map controls and wait for them without performing mutations',()=>{
  const h=harness('route');try{
    const days=h.target('journey-days',{insideSheet:true}),discover=h.target('journey-discover',{insideSheet:true,top:600});h.render();
    assert.match(text(h.tree),/Review each day/);h.click('How do I do this?');assert.match(text(h.tree),/Swipe/);h.click('Got it');
    assert.match(text(h.tree),/Add a place to your route/);h.click('How do I do this?');assert.match(text(h.tree),/Search this area/);assert.equal(days.actions,0);assert.equal(discover.actions,0);
    h.click('Back');assert.match(text(h.tree),/Review each day/);
  }finally{h.dispose();}
});


test('Event, saved-plan and tools lessons wait for real controls and never run a search or mutate a plan',()=>{
  for(const [view,guide,label,event] of [['events','event-search','Find events for your dates','click'],['trips','saved-library','Find your saved plan','click'],['companion','tool-search','Find the tool you need','input']]) {
    const h=harness(view);try{h.target('nav-plans',{top:760});h.render();assert.equal(h.tree,null);const control=h.target(guide);h.mutate();assert.ok(text(h.tree).includes(label));assert.equal(control.actions,0);h.click('Skip');assert.equal(control.actions,0);assert.equal(h.tree,null);h.reopen();control.act(event);h.render();assert.equal(control.actions,1);assert.equal(h.tree,null);}finally{h.dispose();}
  }
});

test('Guide menu separates the isolated example from the retained route and includes inspiration',()=>{
  const chosen=[];let closed=0;
  const {GuideMenu}=load('mobile/src/components/GuideMenu.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx},'./LocalStepCounts':{LocalStepCounts:'LocalStepCounts'},'./Sheet':{Sheet:'Sheet'},'./Icon':{Icon:'Icon'},'./TravelToolArtwork':{TravelToolArtwork:'Artwork'},'../lib/i18n':{useI18n:()=>({copy:(tr,en)=>en})}});
  const tree=GuideMenu({open:true,hasRouteDraft:true,onClose:()=>closed++,onChoose:(value,mode)=>chosen.push([value,mode])});
  assert.deepEqual(chosen,[]);tree.props.onClose();assert.equal(closed,1);assert.deepEqual(chosen,[]);
  const buttons=nodes(tree).filter(n=>n.type==='button');assert.equal(buttons.length,6);buttons.forEach(b=>b.props.onClick());assert.deepEqual(chosen,[['explore',undefined],['route','example'],['events',undefined],['trips',undefined],['companion',undefined],['route','resume']]);
  assert.match(text(tree),/Uses no AI allowance/);assert.match(text(tree),/Continue my draft/);
});

test('Inspiration follows the selected task instead of unrelated visible navigation and focus is not completion',()=>{
  const h=harness('explore',{intent:'explore'});try{
    h.target('nav-plans',{top:760});h.render();assert.match(text(h.tree),/not open on this screen/);assert.doesNotMatch(text(h.tree),/Your plans live here/,'Loading does not substitute an unrelated Plans task');
    const search=h.target('explore-search');h.mutate();assert.match(text(h.tree),/Start exploring with a place/);
    h.click('Let me try');assert.equal(search.focused,true);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);assert.match(nodes(h.tree).find(node=>node.type==='aside').props.className,/app-guide-minimized/);h.click('Show guide');assert.match(text(h.tree),/Start exploring/);
    search.value='I';search.act('input');h.render();assert.match(text(h.tree),/Start exploring/);
    search.value='Italy';search.act('input');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],[],'Typing is not a confirmed searchable result');
    search.attrs.set('data-guide-complete','true');const place=h.target('explore-place');h.mutate();assert.match(text(h.tree),/Open a place/);place.act('click');h.render();
    const save=h.target('explore-save',{insideSheet:true});h.mutate();assert.match(text(h.tree),/Keep a country/);
    save.act('click');h.render();assert.match(text(h.tree),/Keep a country/,'A pending or failed save is not completion');
    save.attrs.set('aria-pressed','true');h.mutate();assert.match(text(h.tree),/not open on this screen/,'The next unavailable control still offers Skip and Close');
    assert.deepEqual([...h.progress.readGuideProgress().seen],['exploreSearch','explorePlace','exploreSave']);
  }finally{h.dispose();}
});

test('Paris ready-route and zero-result searches retain an actionable explanation, Skip and Close without completing the country lesson',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    const search=h.target('explore-search');search.value='Paris';search.attrs.set('data-guide-discovery','route-only');search.attrs.set('data-guide-complete','false');h.render();
    assert.match(text(h.tree),/This result is a ready-made route/);assert.match(text(h.tree),/save a country as a favourite/);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
    h.click('Edit search');assert.equal(search.focused,true);assert.equal(search.actions,0);assert.match(nodes(h.tree).find(node=>node.type==='aside').props.className,/app-guide-minimized/);
    assert.ok(nodes(h.tree).find(node=>node.type==='button'&&text(node)==='Skip'));h.click('Show guide');
    search.value='No matching place';search.attrs.set('data-guide-discovery','empty');h.mutate();assert.match(text(h.tree),/No ready-made place matched/);assert.match(text(h.tree),/Tirana/);
    h.click('Skip');assert.deepEqual([...h.progress.readGuideProgress().seen],[]);assert.deepEqual([...h.progress.readGuideProgress().skipped],['exploreSearch']);
    h.click('Back');assert.match(text(h.tree),/No ready-made place matched/);h.click('Close tour');assert.equal(h.tree,null);assert.equal(h.progress.readGuideProgress().active,false);
  }finally{h.dispose();}
});

test('A successful Tiranë result, actual View and confirmed favourite advance separately, and Back does not rerun the real control',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    const search=h.target('explore-search');search.attrs.set('data-guide-discovery','empty');search.attrs.set('data-guide-complete','false');h.render();
    search.value='Tiranë';search.act('input');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
    search.attrs.set('data-guide-discovery','ready');search.attrs.set('data-guide-complete','true');const place=h.target('explore-place');h.mutate();
    assert.match(text(h.tree),/Open a place/);assert.deepEqual([...h.progress.readGuideProgress().seen],['exploreSearch']);
    h.click('Back');assert.match(text(h.tree),/Start exploring with a place/);assert.equal(place.actions,0);h.click('Skip');assert.match(text(h.tree),/Open a place/);
    place.act('click');const save=h.target('explore-save',{insideSheet:true});h.mutate();assert.match(text(h.tree),/Keep a country/);
    save.act('click');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],['exploreSearch','explorePlace']);
    save.attrs.set('aria-pressed','true');h.mutate();assert.deepEqual([...h.progress.readGuideProgress().seen],['exploreSearch','explorePlace','exploreSave']);
    assert.equal(h.progress.readGuideProgress().seen.includes('exploreBack'),false,'An open details view is not a completed return');
    save.hidden=true;search.attrs.set('data-guide-return-complete','true');const plans=h.target('nav-plans',{top:760});h.mutate();
    assert.equal(h.progress.readGuideProgress().seen.includes('exploreBack'),true,'Any real successful details dismissal can return to Explore');assert.match(text(h.tree),/Your plans live here/);assert.equal(plans.actions,0);
  }finally{h.dispose();}
});

test('Closing details without a confirmed View and favourite cannot fabricate completion of the return step',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    const search=h.target('explore-search');search.attrs.set('data-guide-return-complete','true');h.render();
    h.click('Skip');h.click('Skip');h.click('Skip');
    assert.deepEqual([...h.progress.readGuideProgress().seen],[]);assert.equal(h.progress.readGuideProgress().seen.includes('exploreBack'),false);
    assert.match(text(h.tree),/not open on this screen/);assert.ok(nodes(h.tree).find(node=>node.props?.['aria-label']==='Close tour'));
  }finally{h.dispose();}
});

test('A hidden lesson target never receives focus or highlighting while the waiting lesson still offers Skip and Close',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    const hidden=h.target('explore-search',{hidden:true});h.render();assert.match(text(h.tree),/not open on this screen/);
    assert.equal(hidden.classes.size,0);assert.equal(hidden.focused,undefined);assert.equal(hidden.actions,0);
    h.click('Skip');assert.deepEqual([...h.progress.readGuideProgress().skipped],['exploreSearch']);h.click('Close tour');assert.equal(h.tree,null);
  }finally{h.dispose();}
});

test('An optimistic favourite is not completed while account storage is pending, and rollback keeps the same lesson actionable',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    const search=h.target('explore-search');search.attrs.set('data-guide-complete','true');const place=h.target('explore-place');h.render();place.act('click');
    const save=h.target('explore-save',{insideSheet:true});h.mutate();
    save.attrs.set('aria-pressed','true');save.attrs.set('aria-busy','true');h.mutate();
    assert.match(text(h.tree),/Keep a country/);assert.deepEqual([...h.progress.readGuideProgress().seen],['exploreSearch','explorePlace']);
    save.attrs.set('aria-pressed','false');save.attrs.set('aria-busy','false');h.mutate();assert.match(text(h.tree),/Keep a country/);
    save.attrs.set('aria-pressed','true');save.attrs.set('aria-busy','true');h.mutate();assert.equal(h.progress.readGuideProgress().seen.includes('exploreSave'),false);
    save.attrs.set('aria-busy','false');h.mutate();assert.equal(h.progress.readGuideProgress().seen.includes('exploreSave'),true,'Only the confirmed successful write advances the lesson');
  }finally{h.dispose();}
});

test('Task skip is recorded separately from completed work, and restart preserves its intent',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    h.target('explore-search');h.target('explore-place');h.render();h.click('Skip');
    assert.match(text(h.tree),/Open a place/);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);assert.deepEqual([...h.progress.readGuideProgress().skipped],['exploreSearch']);
    h.click('Restart guide');assert.match(text(h.tree),/Start exploring/);assert.equal(h.progress.readGuideProgress().task,'inspiration');assert.deepEqual([...h.progress.readGuideProgress().skipped],[]);
  }finally{h.dispose();}
});

test('On-trip lesson uses the chosen country and a real tool action before completing',()=>{
  const h=harness('companion',{intent:'companion'});try{
    h.target('nav-plans',{top:760});const country=h.target('travel-country');h.render();assert.match(text(h.tree),/Choose the country/);
    country.act('click');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
    country.attrs.set('data-guide-complete','true');const search=h.target('tool-search');h.mutate();assert.match(text(h.tree),/Find the tool you need/);
    search.value='offline';search.act('input');h.render();const tool=h.target('travel-tool');h.mutate();assert.match(text(h.tree),/Open the tool/);assert.match(text(h.tree),/confirmed download/);
    tool.act('click');h.render();assert.equal(h.tree,null);assert.equal(h.progress.readGuideProgress().active,false);
    assert.deepEqual([...h.progress.readGuideProgress().seen],['toolSearch','travelCountry','travelTool']);
  }finally{h.dispose();}
});

test('Planning intent never reuses the retained route survey as an example lesson',()=>{
  const h=harness('route',{intent:'route'});try{
    h.target('journey-destination',{insideSheet:true});h.target('nav-plans',{top:760});h.render();assert.equal(h.tree,null,'The isolated RouteExampleLesson owns this task');assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
  }finally{h.dispose();}
});

test('Event lesson waits for successful search and successful save before opening saved events',()=>{
  const h=harness('events',{task:'events'});try{
    const search=h.target('event-search');h.render();search.act('click');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],[],'A failed search is not task completion');
    search.attrs.set('data-guide-complete','true');const save=h.target('event-save');h.mutate();assert.match(text(h.tree),/Save an event/);
    save.act('click');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch']);
    save.attrs.set('aria-pressed','true');save.attrs.set('data-guide-save-success','1');const saved=h.target('event-saved');h.mutate();assert.match(text(h.tree),/Return to your saved/);
    saved.act('click');h.render();assert.equal(h.tree,null);assert.equal(h.progress.readGuideProgress().active,false);
    assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch','eventSaved','eventSave']);
  }finally{h.dispose();}
});

test('The phone keyboard keeps compact Skip and Close controls while actual successful search results advance the lesson',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    const search=h.target('explore-search');h.render();h.keyboard(true);
    assert.match(nodes(h.tree).find(node=>node.type==='aside').props.className,/app-guide-minimized/);assert.equal(search.classes.size,0);
    assert.ok(nodes(h.tree).find(node=>node.type==='button'&&text(node)==='Skip'));assert.ok(nodes(h.tree).find(node=>node.props?.['aria-label']==='Close tour'));
    const card=nodes(h.tree).find(node=>node.type==='aside');assert.ok(card.props.style.bottom>=844-400,'The capsule stays above the visible keyboard viewport');
    search.value='Tirana';search.act('input');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
    search.attrs.set('data-guide-complete','true');h.target('explore-place');h.mutate();assert.deepEqual([...h.progress.readGuideProgress().seen],['exploreSearch']);
    h.keyboard(false);assert.match(text(h.tree),/Open a place/);
    h.keyboard(true);h.click('Skip');assert.deepEqual([...h.progress.readGuideProgress().skipped],['explorePlace']);h.click('Close tour');assert.equal(h.tree,null);
  }finally{h.dispose();}
});

test('Task outside the viewport keeps a compact card above bottom navigation and scrolls only on user request',()=>{
  const h=harness('trips',{task:'saved',navigationTop:700});try{
    const target=h.target('saved-library',{top:1100});h.render();
    assert.match(text(h.tree),/Find your saved plan/);assert.match(text(h.tree),/elsewhere on this page/);
    const card=nodes(h.tree).find(node=>node.type==='aside');assert.match(card.props.className,/app-guide-offscreen/);assert.equal(card.props.style.position,'fixed');assert.ok(card.props.style.top+310<700);
    assert.equal(target.scrolls,0);assert.equal(target.focused,undefined);assert.equal(target.classes.size,0);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
    h.click('Show the step');assert.equal(target.scrolls,1);assert.equal(target.scrollOptions.block,'center');assert.equal(target.focused,true);assert.equal(target.actions,0);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
    h.mutate();assert.doesNotMatch(nodes(h.tree).find(node=>node.type==='aside').props.className,/offscreen/);assert.ok(target.classes.has('app-guide-target'));assert.match(text(h.tree),/Let me try/);
    target.act('click');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],['library']);
  }finally{h.dispose();}
});

test('Offscreen task stays inside its actual Sheet and never advertises hidden or inert targets',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    h.target('explore-search',{insideSheet:true,top:1100,inert:true});h.render();assert.equal(h.tree,null);
    const target=h.target('explore-search',{insideSheet:true,top:1100,hidden:true});h.mutate();assert.equal(h.tree,null);
    target.hidden=false;h.mutate();assert.equal(h.tree.props.host,h.sheet);assert.match(text(h.tree),/Show the step/);
    const card=nodes(h.tree).find(node=>node.type==='aside');assert.equal(card.props.style.position,'absolute');assert.ok(card.props.style.top+310<700);
    assert.equal(target.scrolls,0);h.click('Show the step');assert.equal(target.scrolls,1);h.mutate();assert.ok(target.classes.has('app-guide-target'));
  }finally{h.dispose();}
});

test('A confirmed empty saved-route lesson offers the isolated example without claiming a successful open',()=>{
  const h=harness('trips',{task:'saved'});try{
    const library=h.target('saved-library');h.render();library.act('click');h.render();assert.match(text(h.tree),/not open on this screen/);assert.doesNotMatch(text(h.tree),/You do not have a saved route yet/,'Loading does not masquerade as confirmed empty');
    const empty=h.target('saved-routes-empty',{hidden:true});h.mutate();assert.doesNotMatch(text(h.tree),/You do not have a saved route yet/,'Hidden empty state is never taught');
    empty.hidden=false;h.mutate();assert.match(text(h.tree),/You do not have a saved route yet/);assert.match(text(h.tree),/without using your AI allowance/);
    empty.act('click');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],['library'],'Clicking the empty placeholder is not a successful saved-route open');
    h.click('Learn with an example');assert.deepEqual(h.examples,['example']);assert.deepEqual([...h.progress.readGuideProgress().seen],['library']);assert.equal(h.progress.readGuideProgress().active,true,'App owns switching to the isolated example; this task is not falsely completed');
  }finally{h.dispose();}
});

test('Empty event results keep filter guidance without marking a save; pending and failed searches are distinct',()=>{
  const h=harness('events',{task:'events'});try{
    const search=h.target('event-search');search.attrs.set('data-guide-complete','true');search.attrs.set('data-guide-event-recovery','empty');h.render();
    assert.match(text(h.tree),/Your last search found no events/);assert.match(text(h.tree),/Change the country, dates or category/);assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch']);
    h.click('Show filters');assert.equal(search.scrolls,1);assert.equal(search.actions,0);assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch']);
    search.attrs.delete('data-guide-event-recovery');search.attrs.delete('data-guide-complete');h.mutate();assert.doesNotMatch(text(h.tree),/Your last search found no events/,'No empty marker is fabricated for loading or failed requests');assert.match(text(h.tree),/not open on this screen/);
    search.attrs.set('data-guide-event-recovery','empty');h.mutate();h.click('Show guide');assert.match(text(h.tree),/Your last search found no events/);
  }finally{h.dispose();}
});

test('A previously saved event never completes new save work, including when every result is already saved',()=>{
  const h=harness('events',{task:'events'});try{
    const search=h.target('event-search');search.attrs.set('data-guide-complete','true');
    const old=h.target('event-save');old.attrs.set('aria-pressed','true');old.attrs.set('data-guide-save-success','9');search.attrs.set('data-guide-event-recovery','saved');h.render();
    assert.match(text(h.tree),/These results are already saved/);assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch']);assert.equal(old.classes.size,0);
    const fresh=h.target('event-save');fresh.attrs.set('aria-pressed','false');search.attrs.delete('data-guide-event-recovery');h.mutate();assert.ok(fresh.classes.has('app-guide-target'));assert.equal(old.classes.size,0);
    fresh.attrs.set('aria-pressed','true');fresh.attrs.set('data-guide-save-success','10');h.mutate();assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch'],'A static saved state without a current task click is insufficient');
    fresh.attrs.set('aria-pressed','false');h.mutate();fresh.act('click');h.render();assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch'],'Pending or failed storage keeps the task incomplete');
    fresh.attrs.set('aria-pressed','true');fresh.attrs.set('data-guide-save-success','11');h.target('event-saved');h.mutate();assert.match(text(h.tree),/Return to your saved/);assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch','eventSave']);
  }finally{h.dispose();}
});

test('Saving another real result also completes the task without forcing the highlighted first result',()=>{
  const h=harness('events',{task:'events'});try{
    const search=h.target('event-search');search.attrs.set('data-guide-complete','true');const first=h.target('event-save'),other=h.target('event-save');h.render();
    assert.ok(first.classes.has('app-guide-target'));assert.equal(other.classes.size,0);
    h.docEvents.get('click')({target:other});h.render();other.attrs.set('aria-pressed','true');other.attrs.set('data-guide-save-success','1');h.target('event-saved');h.mutate();
    assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch','eventSave']);assert.equal(first.actions,0);assert.match(text(h.tree),/Return to your saved/);
  }finally{h.dispose();}
});

test('Restarting after a successful event save clears its attempt and requires new save work',()=>{
  const h=harness('events',{task:'events'});try{
    const search=h.target('event-search');search.attrs.set('data-guide-complete','true');const save=h.target('event-save');h.target('event-saved');h.render();
    save.act('click');h.render();save.attrs.set('aria-pressed','true');save.attrs.set('data-guide-save-success','1');search.attrs.set('data-guide-event-recovery','saved');h.mutate();
    assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch','eventSave']);assert.match(text(h.tree),/Return to your saved/);
    h.click('Restart guide');assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch'],'The retained successful search is valid, but the old save attempt is not');
    assert.match(text(h.tree),/These results are already saved/);assert.doesNotMatch(text(h.tree),/Return to your saved/);
  }finally{h.dispose();}
});

test('Let me try leaves fields unobstructed with a compact, reopenable guide and does not complete the task',()=>{
  const h=harness('events',{task:'events',navigationTop:700});try{
    const search=h.target('event-search');h.render();h.click('Let me try');
    const card=nodes(h.tree).find(node=>node.type==='aside');assert.match(card.props.className,/app-guide-minimized/);assert.equal(card.props.style.top,undefined);assert.equal(card.props.style.bottom,156);
    assert.equal(search.focused,true);assert.equal(search.actions,0);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);assert.match(text(h.tree),/Show guide/);
    h.click('Show guide');assert.match(text(h.tree),/Find events for your dates/);assert.doesNotMatch(nodes(h.tree).find(node=>node.type==='aside').props.className,/minimized/);assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
  }finally{h.dispose();}
});

test('Empty-event filter recovery focuses the real field and minimizes the card without acknowledging a save',()=>{
  const h=harness('events',{task:'events',navigationTop:700});try{
    const search=h.target('event-search');search.attrs.set('data-guide-complete','true');search.attrs.set('data-guide-event-recovery','empty');
    const country={scrolls:0,focus(){this.focused=true;},scrollIntoView(){this.scrolls++;}};search.filterControl=country;h.render();h.click('Show filters');
    assert.equal(country.focused,true);assert.equal(country.scrolls,1);assert.equal(search.actions,0);assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch']);
    const card=nodes(h.tree).find(node=>node.type==='aside');assert.match(card.props.className,/app-guide-minimized/);assert.equal(card.props.style.top,undefined);assert.equal(card.props.style.bottom,156);
    search.inert=true;h.mutate();assert.equal(h.tree,null,'The country picker temporarily makes the page inert');search.inert=false;h.mutate();assert.match(nodes(h.tree).find(node=>node.type==='aside').props.className,/app-guide-minimized/,'Closing the picker must not reopen a card over the next date field');
    h.click('Show guide');assert.match(text(h.tree),/Your last search found no events/);assert.deepEqual([...h.progress.readGuideProgress().seen],['eventSearch']);
  }finally{h.dispose();}
});

test('The guide and its collapsed controls stay clear of a field near the tab bar when reading large text',()=>{
  const h=harness('explore',{task:'inspiration',navigationTop:490});try{
    const search=h.target('explore-search',{top:427});
    h.render();
    const style=()=>nodes(h.tree).find(n=>n.type==='aside').props.style;
    const bottom=()=>844-style().bottom;
    assert.ok(bottom()<=search.top-8 && bottom()-style().maxHeight>=0);
    h.click('Let me try');
    assert.ok(bottom()<=search.top-8);
    search.top=110;h.mutate();
    assert.ok(bottom()<=490 && bottom()-96>search.top+48);
    h.click('Show guide');
    assert.ok(style().top>=search.top+48+8);
    assert.ok(style().top+style().maxHeight<490);
    assert.deepEqual([...h.progress.readGuideProgress().seen],[]);
  }finally{h.dispose();}
});

test('A partly hidden control below the tab bar is revealed only on request, including after the page finishes sliding',()=>{
  const h=harness('explore',{task:'inspiration',navigationTop:490});try{
    const search=h.target('explore-search',{top:455});h.render();
    assert.match(text(h.tree),/Show the step/);
    assert.equal(search.classes.size,0);
    assert.equal(search.scrolls,0);
    h.click('Show the step');
    assert.equal(search.scrolls,1);
    h.docEvents.get('animationend')({target:{matches:()=>true}});
    h.flush();
    assert.ok(search.classes.has('app-guide-target'));
    assert.match(text(h.tree),/Let me try/);
    h.keyboard(true,200);
    assert.ok(!search.classes.size);
    h.keyboard(false);
    assert.ok(search.classes.has('app-guide-target'));
    assert.equal(search.actions,0);
  }finally{h.dispose();}
});

test('Following an onscreen task coalesces scroll events and does not rebuild input handlers or descriptions',()=>{
  const h=harness('explore',{task:'inspiration'});try{
    const search=h.target('explore-search',{top:530});
    const calls=[],describe=search.setAttribute,bind=search.addEventListener;
    search.setAttribute=(key,...rest)=>{calls.push(key);describe(key,...rest);};
    search.addEventListener=(key,...rest)=>{calls.push(key);bind(key,...rest);};
    h.render();
    assert.deepEqual(calls,['aria-describedby','input']);
    const scroll=h.docEvents.get('scroll');
    for(let i=1;i<=16;i++){
      search.top-=4;scroll({target:{}});scroll({target:{}});
      assert.equal(h.queued(),1);
      h.flush();
    }
    scroll({target:{closest:()=>({})}});
    assert.equal(h.queued(),0);
    assert.deepEqual(calls,['aria-describedby','input']);
    h.click('Close tour');
    assert.equal(search.getAttribute('aria-describedby'),'existing-description');
    assert.equal(h.docEvents.size,0);
  }finally{h.dispose();}
});

test('Sheet hints reserve its header, its real return control and the space for a favourite confirmation',()=>{
  const h=harness('explore',{task:'inspiration',initialProgress:{active:true,task:'inspiration',seen:['exploreSearch','explorePlace','exploreSave']}});try{
    h.sheet.getBoundingClientRect=()=>({top:45,left:0,width:320,height:523});
    h.sheet.querySelector=()=>({getBoundingClientRect:()=>({top:119,bottom:568})});
    const back=h.target('explore-back',{top:307,insideSheet:true});h.render();
    const card=()=>nodes(h.tree).find(n=>n.type==='aside');
    assert.match(card().props.className,/app-guide-tight/);
    const style=card().props.style,edge=568-style.bottom;
    assert.ok(edge<=back.top-8);
    assert.ok(edge-style.maxHeight>=119+8);
    h.click('Let me try');back.top=512;h.mutate();
    assert.ok(568-card().props.style.bottom<=back.top-8);
    assert.equal(back.actions,0);
    assert.deepEqual([...h.progress.readGuideProgress().seen],['exploreSearch','explorePlace','exploreSave']);
  }finally{h.dispose();}
});
