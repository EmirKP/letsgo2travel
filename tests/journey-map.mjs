import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source=ts.transpileModule(readFileSync('mobile/src/components/JourneyMap.tsx','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;

test('iOS uses native MapKit, Android lazy-loads the open map and browsers retain MapKit JS without losing itinerary callbacks',async()=>{
  for(const platform of ['ios','android','web']){
    const native=()=>null,web=()=>null,android=()=>null,fixtureModule={exports:{}};
    let imports=0;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`)(name=>{
      if(name==='../lib/capacitor')return {isIOSNative:()=>platform==='ios'};
      if(name==='../lib/journeyMapRequest')return {usesOpenJourneyMap:()=>platform==='android'};
      if(name==='./NativeJourneyMap')return {NativeJourneyMap:native};
      if(name==='./AppleJourneyMap')return {AppleJourneyMap:web};
      if(name==='./OpenJourneyMap'){imports++;return {OpenJourneyMap:android};}
      if(name==='react')return {lazy:load=>load, Suspense:'Suspense'};
      if(name==='react/jsx-runtime')return {jsx:(type,props)=>({type,props})};
      throw Error(`Unexpected dependency ${name}`);
    },fixtureModule,fixtureModule.exports);
    const props={ownerId:'owner-a',stops:[],center:{latitude:41,longitude:29},labels:{map:'Map'},tour:{mode:'preview'},onSelectPlace(){},onSearchArea(){},onMapReady(){},onViewportChange(){}};
    let result=fixtureModule.exports.JourneyMap(props);
    assert.equal(imports,0);
    if(platform==='android'){
      assert.equal(result.type,'Suspense');
      result=result.props.children;
      assert.equal((await result.type()).default,android);
      assert.equal(imports,1);
    } else assert.equal(result.type,platform==='ios'?native:web);
    assert.equal(result.props.onSelectPlace,props.onSelectPlace);
    assert.equal(result.props.onSearchArea,props.onSearchArea);
    assert.equal(result.props.ownerId,'owner-a');
    assert.equal(result.props.tour,props.tour);
    assert.equal(result.props.onMapReady,props.onMapReady);
    assert.equal(result.props.onViewportChange,props.onViewportChange);
  }
});
