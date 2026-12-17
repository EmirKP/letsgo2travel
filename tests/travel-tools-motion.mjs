import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const jsx=(type,props)=>({type,props});
const elements=tree=>tree?.props ? [tree,...[tree.props.children].flat(Infinity).flatMap(elements)] : [];
const get=(tree,type,predicate=()=>true)=>elements(tree).find(el=>el.type===type&&predicate(el.props))?.props;

function component(file, globals, imports) {
  const source=readFileSync('mobile/src/'+file+'.tsx','utf8');
  const exports={};
  const {outputText}=ts.transpileModule(source, {compilerOptions:{
    jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS,
  }});
  vm.runInNewContext(outputText, {...globals,exports,require:key=>imports[key]||{}});
  return exports;
}

// The parent survives a shortcut. React discards the nested directory and all
// of its state while the phrase book or local tips screen is open.
function tools() {
  const state=[],queue=[],calls=[];
  let index,screen;
  const react={
    useState(value) {
      const i=index++;
      if(!(i in state))state[i]=typeof value==='function'?value():value;
      return [state[i],v=>{state[i]=typeof v==='function'?v(state[i]):v;}];
    },
    useRef(value){const i=index++;return state[i]||={current:value};},
    useMemo:read=>read(),useEffect(){},lazy:()=>null,Suspense:'Suspense',
  };
  const screenNode={
    dataset:{section:'assistant'},
    querySelector:selector=>({
      focus:opts=>calls.push(['focus',selector,opts.preventScroll]),
      scrollIntoView:opts=>calls.push(['scroll',selector,opts.block]),
    }),
  };
  const globals={window:{requestAnimationFrame:fn=>queue.push(fn)},document:{querySelector:()=>screenNode}};
  const imports={
    react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
    '../components/LazyTravelAssistant':{LazyTravelAssistant:'Directory'},
    '../lib/travelSelection':{readTravelCountry:()=>''},
    '../lib/i18n':{useI18n:()=>({locale:'en',copy:(_tr,en)=>en})},
    '../data/countries':{COUNTRY_LIST:[]},'../data/countryIso':{flagEmoji:()=>''},
    '../data/travelEssentials':{TRAVEL_ESSENTIALS:[],essentialProfile:()=>null,fallbackEssentialProfile:()=>({})},
    '../../../lib/country-intelligence/advisory-destinations.json':{default:{}},
    '../lib/searchText':{normalizeSearchText:text=>text.toLowerCase()},
    '../lib/appTools':{appTools:()=>[],travelMapSectionForTool:()=>null},
  };
  const {TravelCompanionScreen}=component('screens/TravelCompanionScreen',globals,imports);
  const {TravelAssistant}=component('components/TravelAssistant',globals,imports);
  const render=()=>{
    index=0;
    screen=TravelCompanionScreen({});
    screenNode.dataset.section=screen.props['data-section'];
    if(!get(screen,'Directory'))state.length=index;
  };
  render();
  return {
    calls,
    show(section) {
      const control=section==='assistant'?get(get(screen,'header')?.children[0],'button')
        :get(screen,'button',p=>p.className?.includes('companion-section-'+section));
      control.onClick();
      render();
    },
    flush(){while(queue.length)queue.shift()();},
    directory() {
      render();
      return TravelAssistant(get(screen,'Directory'));
    },
  };
}

test('Every tool shortcut keeps the visible Back control above its focused heading',()=>{
  const h=tools();
  for(const item of ['phrases','etiquette']){
    h.show(item);h.flush();
    assert.deepEqual(h.calls.splice(0),[
      ['focus','#companion-section-title',true],['scroll','.companion-section-header','start'],
    ]);
  }
  h.show('assistant');h.flush();
  assert.deepEqual(h.calls,[['focus','.ta-directory-title',true],['scroll','.ta-directory-title','start']]);
});

test('A stale shortcut cannot take focus after a newer section opens',()=>{
  const h=tools();
  h.show('phrases');h.show('assistant');h.flush();
  assert.deepEqual(h.calls,[['focus','.ta-directory-title',true],['scroll','.ta-directory-title','start']]);
});

test('The same tool search survives shortcut remounts and clears only on request or a fresh visit',()=>{
  const h=tools();
  const search=()=>get(h.directory(),'input',p=>p.type==='search');
  search().onChange({target:{value:'translate'}});
  for(const item of ['phrases','etiquette']){
    h.show(item);h.flush();h.show('assistant');h.flush();
    assert.equal(search().value,'translate');
    assert.deepEqual(elements(h.directory()).filter(el=>el.props.className==='ta-tool-card').map(el=>el.props['data-guide-tool']),['translate']);
  }
  assert.equal(get(tools().directory(),'input').value,'');
  get(h.directory(),'button',p=>p['aria-label']==='Clear search').onClick();
  h.show('phrases');h.show('assistant');h.flush();
  assert.equal(search().value,'');
});
