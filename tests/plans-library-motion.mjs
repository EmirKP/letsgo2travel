import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the screen's real section handlers without loading account, map or network code.
const path = 'mobile/src/screens/PlansScreen.tsx';
const source = ts.createSourceFile(path, readFileSync(path,'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const body = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TripsScreen').body;
const handlers = body.statements.filter(node => ts.isVariableStatement(node)
  && ['chooseSection','positionSection','clearQuery','openJournal'].includes(node.declarationList.declarations[0].name.text));
const js = ts.transpileModule(handlers.map(node => node.getText(source)).join('\n')
  + '\nObject.assign(actions,{chooseSection,positionSection,clearQuery,openJournal});',
  { compilerOptions:{ target:ts.ScriptTarget.ES2022 } }).outputText;

function fixture(reduce = false) {
  const actions = {}, scroll = [], focused = [], motion = [];
  const item = name => ({
    focus(options) { assert.equal(options.preventScroll, true); focused.push(name); },
    scrollIntoView({block,behavior}) { assert.equal(behavior,'instant'); scroll.push(block); },
    animate() { motion.push(name); },
    querySelector: () => item('art'),
  });
  const screen = {querySelector(sel) {
    if (sel.includes('data-section')) return item(sel.split('"')[1]);
    return item(sel.endsWith('> div') ? 'title' : 'heading');
  }};
  const window = {scrollY:525,innerWidth:320,innerHeight:568,
    scrollTo({top,behavior}) { assert.equal(behavior,'instant'); scroll.push(top); this.scrollY=top; },
    matchMedia:query => ({matches:query.includes('no-preference') && !reduce}),
  };
  const env = {
    window,actions,libraryTab:'all',query:'test',pendingSection:{current:null},origin:{current:null},
    useCallback:fn=>fn,searchInput:{current:item('search')},initialTool:null,toolRequestId:0,
    initialSection:null,sectionRequestId:0,guideRequest:0,localToolRequestCounter:{current:0},
    setOtherToolsOpen(){},setLocalToolRequest(){},
    setQuery:q=>{env.query=q;}, setLibraryTab:tab=>{env.libraryTab=tab;},
  };
  vm.runInNewContext(js,env);
  const commit=()=>{actions.positionSection(null);actions.positionSection(screen);};
  const go=section=>{actions.chooseSection(section);commit();};
  return {env,actions,scroll,focused,motion,go,commit};
}

test('opening a saved collection starts at the top and Back restores its own card and offset',()=>{
  const f=fixture();
  f.commit(); // First mount and a resumed pane must keep the shell's own scroll.
  f.go('countries');
  f.env.window.scrollY=310;
  f.commit();
  assert.equal(f.env.window.scrollY,310);
  f.go('all');
  f.commit();
  assert.deepEqual(f.scroll,[0,525]);
  assert.deepEqual(f.focused,['heading','countries']);
  assert.deepEqual(f.motion,['title','art']);
});

test('rotation reveals the journal trigger instead of the old portrait offset, with reduced motion',()=>{
  const f=fixture(true);
  f.actions.openJournal();f.commit();
  Object.assign(f.env.window,{innerWidth:568,innerHeight:320});
  f.go('all');
  assert.deepEqual(f.scroll,[0,'center']);
  assert.deepEqual(f.focused,['heading','journal']);
  assert.deepEqual(f.motion,[]);
});

test('clear keeps the keyboard on the saved search and exposes the field below the fixed header',()=>{
  const f=fixture();
  f.actions.clearQuery();
  assert.equal(f.env.query,'');
  assert.deepEqual(f.focused,['search']);
  assert.deepEqual(f.scroll,['nearest']);
  assert.equal(f.env.libraryTab,'all');
});
