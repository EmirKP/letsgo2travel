import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const mobileRequire = createRequire(new URL('../mobile/package.json', import.meta.url));
const { validateStyleMin } = mobileRequire('@maplibre/maplibre-gl-style-spec');
const compile = (name, imports = {}) => {
  const code = ts.transpileModule(readFileSync(new URL('../mobile/src/components/'+name+'.ts',import.meta.url),'utf8'),
    { compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022} }).outputText;
  const result = {};
  new Function('exports','require',code)(result,key=>imports[key]);
  return result;
};
const geo = compile('openJourneyGeometry');
const layers = compile('openJourneyLayers',{'./openJourneyGeometry':geo});
const tower = compile('openJourneyEiffel',{'maplibre-gl':{
  MercatorCoordinate:{fromLngLat:()=>({x:.5,y:.3,meterInMercatorCoordinateUnits:()=>1/26300000})},
}});
const stop = (id, order, longitude, day=1) => ({id,order,longitude,latitude:0,name:id,day});
const route = (day, coordinates) => ({day,coordinates,id:String(day)});

test('Android map filters duplicate, off-day and provider-incompatible points while keeping the editor list intact',()=>{
  const stops = [stop('node/2',2,1),stop('node/1',1,0),stop('node/3',1,4,2),stop('apple/secret',3,2),stop('bad',4,300)];
  const discoveredPlaces = [stop('node/3',1,4),stop('node/10',1,3),stop('node/10',1,3),stop('apple/another',1,0)];
  const pins = geo.openMapPins({stops,discoveredPlaces,activeDay:1});
  assert.deepEqual(pins.stops.map(s=>s.id),['node/1','node/2']);
  assert.deepEqual(pins.places.map(s=>s.id),['node/10']);
  assert.equal(stops[0].id,'node/2');
  assert.equal(geo.openMapPins({stops,discoveredPlaces,tour:{mode:'ready'}}).places.length,0);
});

test('Pin timing follows the length of the provider line and no path is fabricated for missing geometry',()=>{
  const stops=[stop('a',1,0),stop('b',2,1),stop('c',3,4)];
  const paths=geo.visiblePaths([route(1,[[0,0],[0,1],[0,4]]),route(2,[[0,0],[0,5]]),route(1,[[0,2],[200,3]])],1);
  assert.equal(paths.length,1);
  assert.deepEqual(paths[0].coordinates,[[0,0],[1,0],[4,0]]);
  assert.deepEqual(geo.stopProgress(stops,paths[0].coordinates),[0,.25,1]);
  assert.deepEqual(geo.visiblePaths(undefined),[]);
  assert.deepEqual(geo.stopProgress(stops),[0,.5,1]);
  assert.deepEqual(geo.stopProgress([stops[0]]),[0]);
});

test('Map fit includes curved roads beyond pins and takes the short way around the date line',()=>{
  const paths = geo.visiblePaths([route(1,[[0,179],[1,180],[0,-179]])],1);
  assert.deepEqual(geo.pathBounds([stop('a',1,179),stop('b',2,-179)],paths),[[179,0],[181,1]]);
  assert.equal(geo.pathBounds([],[]),undefined);
  for (const [width,height] of [[320,480],[480,155],[0,0]]) {
    const pad = geo.cameraPadding({top:240,bottom:390,left:340,right:12},width,height,true);
    assert.ok(pad.bottom + pad.top <= Math.max(0,height-50));
    assert.ok(pad.left + pad.right <= Math.max(0,width-50));
    assert.ok(Object.values(pad).every(x=>x>=0));
  }
});

test('MapLibre accepts actual building heights and route paint changes without reloading geometry for each frame',()=>{
  const style = {version:8,sources:{osm:{type:'vector',tiles:['https://example.org/{z}/{x}/{y}.pbf']}},layers:[
    {id:'building',type:'fill',source:'osm','source-layer':'building'},
  ]};
  layers.addJourneyLayers(style);
  const extrusion = style.layers.find(layer=>layer.type==='fill-extrusion');
  assert.equal(extrusion.layout.visibility,'none');
  assert.match(JSON.stringify(extrusion.paint['fill-extrusion-height']), /render_height/);
  assert.deepEqual(validateStyleMin(style),[]);
  let updates=0;
  const map={
    getSource:id=>({setData:value=>{style.sources[id].data=value;updates++;}}),
    setPaintProperty:(id,key,value)=>{const paint=style.layers.find(layer=>layer.id===id).paint;if(value===undefined)delete paint[key];else paint[key]=value;},
    setLayoutProperty:(id,key,value)=>{style.layers.find(layer=>layer.id===id).layout[key]=value;},
    getLayer:id=>style.layers.find(layer=>layer.id===id),
  };
  const paths=geo.visiblePaths([route(1,[[1,0],[1,1],[1,4]])],1);
  layers.updateRoute(map,paths);
  layers.setBuildings(map,true,true);
  assert.equal(extrusion.layout.visibility,'visible');
  for(const progress of [0,.25,.5,.75,.99,1]){
    layers.revealRoute(map,paths,progress);
    assert.deepEqual(validateStyleMin(style),[]);
    for (const line of style.layers.filter(layer=>layer.type==='line')) {
      const gradient = line.paint['line-gradient'];
      if(progress<1)assert.equal(gradient[3],progress);
      else assert.equal(gradient,undefined);
    }
  }
  assert.equal(updates,1);
  layers.updateRoute(map,[]);
  assert.deepEqual(style.sources['l2t-journey'].data.features,[]);
});

test('Paris architectural model has a bounded mesh, correct deck elevations, ground scale and camera limits',()=>{
  const data=tower.eiffelMesh();
  assert.equal(data.length%12,0);
  assert.ok(data.byteLength<100000);
  assert.ok(data.every(Number.isFinite));
  const heights=data.filter((_,i)=>i%4===2);
  for(const floor of [57,115,276])assert.ok(heights.includes(floor));
  assert.equal(Math.max(...heights),330);
  const eastings=data.filter((_,i)=>i%4===0);
  const diagonal=Math.max(...eastings)-Math.min(...eastings);
  assert.ok(Math.abs(diagonal/Math.SQRT2-125)<4);
  assert.equal(tower.nearTower({latitude:48.85837,longitude:2.29448}),true);
  assert.equal(tower.nearTower({latitude:48.8606,longitude:2.3376}),false);
  assert.ok(tower.towerZoom(120,390)<tower.towerZoom(500,390));
});

test('A single GPU upload is reused until removal, with no drawing in 2D or outside the landmark bounds',()=>{
  let pitch=0,visible=true,uploads=0,draws=0,releases=0;
  const scene=tower.eiffelLayer({getPitch:()=>pitch,getZoom:()=>16,getBounds:()=>({contains:()=>visible})});
  const gl=new Proxy({createProgram:()=>({}),createShader:()=>({}),createBuffer:()=>({}),createVertexArray:()=>({}),
    getProgramParameter:()=>true,isProgram:()=>true,bufferData:()=>uploads++,drawArrays:()=>draws++,
    deleteBuffer:()=>releases++,deleteVertexArray:()=>releases++,deleteProgram:()=>releases++,
  },{get:(target,key)=>target[key]??(()=>{})});
  const draw=()=>scene.render(gl,{defaultProjectionData:{mainMatrix:new Float64Array(16)}});
  draw();pitch=42;visible=false;draw();
  assert.equal(uploads,0);
  visible=true;draw();draw();
  assert.equal(uploads,1);
  assert.equal(draws,2);
  scene.onRemove(null,gl);
  assert.equal(releases,3);
});
