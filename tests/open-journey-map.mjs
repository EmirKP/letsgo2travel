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
const maplibre={
  MercatorCoordinate:{fromLngLat:()=>({x:.5,y:.3,meterInMercatorCoordinateUnits:()=>1/26300000})},
};
const tower=compile('openJourneyEiffel',{'maplibre-gl':maplibre});
const footprints=compile('openLandmarkFootprints',{'./openJourneyEiffel':tower});
const layers=compile('openJourneyLayers',{'./openJourneyGeometry':geo,'./openLandmarkFootprints':footprints});
const eiffel=compile('eiffelMesh');
const catalog=JSON.parse(readFileSync(new URL('../mobile/src/data/journeyLandmarks.json',import.meta.url),'utf8'));
const landmarks=compile('journeyLandmarks',{
  '../data/journeyLandmarks.json':{default:catalog},
  './landmarkMesh':compile('landmarkMesh'),
  './istanbulLandmarkModels':compile('istanbulLandmarkModels'),
  './additionalLandmarkModels':compile('additionalLandmarkModels'),
  './cityLandmarkModels':compile('cityLandmarkModels'),
  './worldLandmarkModels':compile('worldLandmarkModels',{'./eiffelMesh':eiffel}),
});
const scenery=compile('openLandmarkLayer',{'maplibre-gl':maplibre,'./openLandmarkFootprints':footprints,'./journeyLandmarks':landmarks});
const labelLayout=compile('openLandmarkLabels',{'./openLandmarkLayer':scenery,'./journeyLandmarks':landmarks});
const stop = (id, order, longitude, day=1) => ({id,order,longitude,latitude:0,name:id,day});
const route = (day, coordinates) => ({day,coordinates,id:String(day)});

test('Coincident Android stop badges avoid occupied models and never change their route anchors',()=>{
  const own={x:40,y:58,w:24,h:24},obstacle={x:90,y:58,w:24,h:24};
  const placed=labelLayout.separatePin(own,[own],[obstacle],320,30,340);
  assert.deepEqual(placed,{...own,y:108});
  assert.deepEqual(own,{x:40,y:58,w:24,h:24});
  assert.equal(labelLayout.separatePin(own,[obstacle],[],320,30,340),undefined);
  assert.equal(labelLayout.separatePin(own,[own],[],68,30,100),undefined);
});

test('Android map filters duplicate, off-day and provider-incompatible points while keeping the editor list intact',()=>{
  const stops = [stop('node/2',2,1),stop('node/1',1,0),stop('node/3',1,4,2),stop('apple/secret',3,2),stop('bad',4,300)];
  const discoveredPlaces = [stop('node/3',1,4),stop('node/10',1,3),stop('node/10',1,3),stop('apple/another',1,0)];
  const pins = geo.openMapPins({stops,discoveredPlaces,activeDay:1});
  assert.deepEqual(pins.stops.map(s=>s.id),['node/1','node/2']);
  assert.deepEqual(pins.places.map(s=>s.id),['node/10']);
  assert.equal(stops[0].id,'node/2');
  assert.equal(geo.openMapPins({stops,discoveredPlaces,tour:{mode:'ready'}}).places.length,0);
});

test('Walking camera seeks along actual bends, clamps progress and refuses missing or disconnected geometry',()=>{
  const route={day:1,coordinates:[[0,0],[0,.002],[0,.002],[.002,.002]]};
  const track=geo.walkingTrack(geo.visiblePaths([route]));
  assert.ok(track.length>440 && track.length<450);
  assert.deepEqual(track.point(-1),[0,0]);
  assert.deepEqual(track.point(2),[.002,.002]);
  const [x,y]=track.point(.5);
  assert.ok(Math.abs(x-.002)<1e-9 && Math.abs(y)<1e-9);
  assert.deepEqual(track.point(0),[0,0]);
  assert.equal(geo.walkingTrack([]),undefined);
  assert.equal(geo.walkingTrack(geo.visiblePaths([route,route])),undefined);
  assert.equal(geo.walkingTrack([{coordinates:[[1,1],[1,1]]}]),undefined);
  assert.equal(geo.walkingTrack([{coordinates:[[1,1],[2,2]]}]),undefined);
  const dateline=geo.walkingTrack(geo.visiblePaths([{day:1,coordinates:[[0,179.999],[0,-179.999]]}]));
  assert.equal(dateline.point(.5)[0],180);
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
  const data=eiffel.eiffelMesh();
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
  const models=landmarks.nearbyLandmarks({latitude:48.858,longitude:2.294},'fr').filter(s=>s.model==='eiffel');
  assert.equal(models.length,1);
  let y=70;
  const scene=scenery.landmarkLayer({getPitch:()=>pitch,getZoom:()=>16,getBounds:()=>({contains:()=>visible}),
    getCanvas:()=>({clientHeight:840}),project:()=>({x:130,y})},()=>models,()=>false,()=>({top:125,bottom:250}));
  const gl=new Proxy({createProgram:()=>({}),createShader:()=>({}),createBuffer:()=>({}),createVertexArray:()=>({}),
    getProgramParameter:()=>true,isProgram:()=>true,bufferData:()=>uploads++,drawArrays:()=>draws++,
    deleteBuffer:()=>releases++,deleteVertexArray:()=>releases++,deleteProgram:()=>releases++,
  },{get:(target,key)=>target[key]??(()=>{})});
  const draw=()=>scene.render(gl,{defaultProjectionData:{mainMatrix:new Float64Array(16)}});
  draw();pitch=42;visible=false;draw();
  assert.equal(uploads,0);
  visible=true;draw();y=760;draw();
  assert.equal(uploads,0,'Landmarks behind controls or the drawer do not use a GPU buffer');
  y=355;draw();draw();
  assert.equal(uploads,1);
  assert.equal(draws,2);
  scene.onRemove(null,gl);
  assert.equal(releases,3);
});

test('Lighting and zoom detail update on the existing mesh program without reuploading the same scene',()=>{
  let night=false,zoom=14,uploads=0;
  const levels=[];
  assert.equal(landmarks.landmarkById('unknown-id','tr'),undefined);
  const item=landmarks.landmarkById('topkapi','tr');
  assert.match(item.name,/Topkapı/);
  const models=[item];
  const scene=scenery.landmarkLayer({getZoom:()=>zoom,getPitch:()=>43,getBounds:()=>({contains:()=>true})},()=>models,()=>night);
  const gl=new Proxy({createProgram:()=>({}),createShader:()=>({}),createBuffer:()=>({}),createVertexArray:()=>({}),
    getProgramParameter:()=>true,isProgram:()=>true,bufferData:()=>uploads++,
    uniform2f:(_,light,detail)=>levels.push([light,detail]),
  },{get:(target,key)=>target[key]??(()=>{})});
  const draw=()=>scene.render(gl,{defaultProjectionData:{mainMatrix:new Float64Array(16)}});
  draw();night=true;draw();zoom=17;draw();
  assert.deepEqual(levels,[[0,0],[1,0],[1,1]]);
  assert.equal(uploads,1);
  scene.onRemove(null,gl);
});

test('New architectural landmarks preserve distinctive real-world elevations in metres',()=>{
  for(const [id,meters] of Object.entries({q160659:135,q83125:65,q9188:443,q2027162:192,q64436:50,q28657490:369,q550576:33.9,q99309:43.3})){
    assert.ok(Math.abs(landmarks.landmarkMesh(id).height-meters)<.5,id);
  }
});

test('New city miniatures have unique meshes, four local titles and a matching attributed guide',()=>{
  const guides=JSON.parse(readFileSync(new URL('../mobile/src/data/journeyGuides.json',import.meta.url),'utf8'));
  const city=compile('cityLandmarkModels').cityModels;
  const shapes=new Set();
  assert.ok(Object.keys(city).length>=20);
  for(const id of Object.keys(city)){
    const site=catalog.find(item=>item.id===id);
    assert.equal(site.rank,1,id);
    const {bytes}=landmarks.landmarkMesh(id);
    const fingerprint=Buffer.from(bytes).toString('base64');
    assert.ok(!shapes.has(fingerprint),id);
    shapes.add(fingerprint);
    const scene=landmarks.nativeLandmarkPayload(site,'tr');
    assert.equal(scene.landmarkModels[id],fingerprint,id);
    const guide=guides[id];
    assert.equal(guide.qid,id.toUpperCase(),id);
    assert.match(guide.image.source,/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    assert.ok(guide.image.credit && guide.image.terms && guide.image.license);
    for(const locale of ['tr','sq','ro','en'])assert.equal(landmarks.landmarkById(id,locale).name,site[locale]);
  }
  assert.equal(landmarks.landmarkMesh('q83101').height,508);
  assert.equal(landmarks.landmarkMesh('q722125').height,328);
  assert.equal(landmarks.landmarkMesh('q1818013').height,27);
  assert.equal(landmarks.landmarkMesh('q579331').height,44);
});

test('Every bespoke landmark resolves to one bounded, opaque, portable mesh in all four languages',()=>{
  const records=catalog.filter(row=>row.rank===1);
  assert.deepEqual(new Set(records.map(row=>row.id)),landmarks.modelIds);
  assert.ok(records.length>=55);
  assert.ok(new Set(catalog.map(row=>row.cc)).size>=200);
  assert.ok(catalog.length>=3500);
  assert.equal(landmarks.landmarkMesh('unmapped'),undefined);
  for(const entry of records){
    const {bytes,span,height}=landmarks.landmarkMesh(entry.id);
    assert.ok(span>1 && span<1000 && height>=1 && height<=1000,entry.id);
    assert.equal(bytes.length%48,0,entry.id);
    assert.ok(bytes.length>0 && bytes.length<450_000,entry.id);
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let i=0;i<bytes.length;i+=16){
      for(const axis of [0,4,8])assert.ok(Math.abs(data.getFloat32(i+axis,true))<=2000,entry.id);
      assert.equal(data.getUint8(i+15),255);
    }
    for(const locale of ['tr','en','sq','ro']){
      const local=landmarks.nearbyLandmarks(entry,locale).find(p=>p.model===entry.id);
      assert.ok(local,entry.id);
      assert.equal(local.name,entry[locale]);
    }
  }
});

test('Istanbul anchors appear without adding a stop or stretching the camera to the far side of the city',()=>{
  const stops=[[28.97595,41.00574],[28.97486,41.00852],[28.97817,41.01188],[28.98224,41.01131]]
    .map(([longitude,latitude],i)=>({...stop(String(i),i+1,longitude),latitude}));
  const original=structuredClone(stops);
  const bounds=geo.pathBounds(stops,[]),framed=scenery.frameLandmarks(bounds,stops);
  assert.deepEqual(stops,original);
  assert.notEqual(framed,bounds);
  const data=landmarks.nearbyLandmarks(stops[0],'tr');
  for(const id of ['sultanahmet','topkapi','ayasofya']){
    const item=data.find(p=>p.model===id);
    const [lon,lat]=scenery.landmarkAxis(item);
    assert.ok(lon>=framed[0][0] && lon<=framed[1][0] && lat>=framed[0][1] && lat<=framed[1][1],id);
  }
  assert.ok(framed[1][0]-framed[0][0]<.011 && framed[1][1]-framed[0][1]<.009);
  assert.equal(scenery.frameLandmarks(bounds,[]),bounds);
  const remote=[stop('no model',1,-14)];
  const unchanged=geo.pathBounds(remote,[]);
  assert.equal(scenery.frameLandmarks(unchanged,remote),unchanged);
  assert.deepEqual(landmarks.nearbyLandmarks({latitude:NaN,longitude:28},'tr'),[]);
  assert.deepEqual(landmarks.nearbyLandmarks({latitude:0,longitude:181},'tr'),[]);
  assert.deepEqual(landmarks.nativeLandmarkPayload({latitude:0,longitude:-14},'tr'),{landmarks:[],landmarkModels:{}});
});

test('Changing the viewport releases only old city geometry and keeps the shared GPU program',()=>{
  const cities=['sultanahmet','topkapi','eiffel'].map(id=>catalog.find(entry=>entry.id===id));
  let items=cities.slice(0,2),zoom=11,loaded=0,released=0,programs=0,drew=0;
  const gl=new Proxy({createProgram:()=>({}),createShader:()=>({}),createBuffer:()=>({}),createVertexArray:()=>({}),
    getProgramParameter:()=>true,isProgram:()=>true,bufferData:()=>loaded++,drawArrays:()=>drew++,
    deleteBuffer:()=>released++,deleteProgram:()=>programs++,
  },{get:(obj,key)=>obj[key]??(()=>{})});
  const scene=scenery.landmarkLayer({getPitch:()=>35,getZoom:()=>zoom,getBounds:()=>({contains:()=>true})},()=>items);
  const draw=()=>scene.render(gl,{defaultProjectionData:{mainMatrix:new Float64Array(16)}});
  draw();assert.equal(loaded,0);
  zoom=14;draw();draw();
  assert.deepEqual([loaded,released,programs,drew],[2,0,0,4]);
  items=cities.slice(2);
  draw();assert.deepEqual([loaded,released,programs,drew],[3,2,0,5]);
  scene.onRemove(null,gl);assert.deepEqual([loaded,released,programs],[3,3,1]);
});
