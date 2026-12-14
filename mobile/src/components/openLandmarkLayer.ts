import { MercatorCoordinate, type CustomLayerInterface, type Map as GLMap } from 'maplibre-gl';
import { landmarkMesh, nearbyLandmarks, type JourneyLandmark } from './journeyLandmarks';
import type { JourneyMapStop } from './journeyMapTypes';
import type { MapCoordinate } from './openJourneyGeometry';
import { landmarkAxes } from './openLandmarkFootprints';

export const landmarkAxis=(p:JourneyLandmark):[number,number]=>landmarkAxes[p.id] ?? [p.longitude,p.latitude];
export const LANDMARK_LAYER='l2t-journey-landmarks';
export const modelZoom=12.15;

// Include a nearby monument even when the plan uses its gate as the waypoint.
// Never let a distant model pull the day overview away from the walking route.
export function frameLandmarks(bounds:[MapCoordinate,MapCoordinate],stops:JourneyMapStop[]){
  if(!stops.length)return bounds;
  const [[west,south],[east,north]]=bounds;
  let w=west,s=south,e=east,n=north,found=false;
  for(const item of nearbyLandmarks(stops[0],'en')){
    if(!item.model)break;
    const [lon,lat]=landmarkAxis(item);
    if(!stops.some(stop=>Math.hypot((stop.latitude-lat)*111195,
      (stop.longitude-lon)*111195*Math.cos(lat*Math.PI/180))<=280))continue;
    found=true;
    w=Math.min(w,lon);s=Math.min(s,lat);e=Math.max(e,lon);n=Math.max(n,lat);
  }
  return found?[[w,s],[e,n]] as [MapCoordinate,MapCoordinate]:bounds;
}

type GL = WebGL2RenderingContext;
function prepare(gl:GL){
  const program=gl.createProgram();
  if (!program) return;
  const shader=(type:number,src:string)=>{
    const unit=gl.createShader(type);
    if (!unit) return;
    gl.shaderSource(unit,src);gl.compileShader(unit);
    gl.attachShader(program,unit);gl.deleteShader(unit);
  };
  shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec3 vertex;
    layout(location=1) in vec4 tint;
    uniform mat4 transform;
    out vec4 shade;
    void main(){
      gl_Position=transform*vec4(vertex,1.0);
      // Prioritize the miniature over co-located, tile-merged roof polygons.
      // Preserve relative depth inside it without clearing MapLibre's buffer.
      gl_Position.z=mix(-gl_Position.w,gl_Position.z,0.985);
      shade=tint;
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision mediump float;
    in vec4 shade;
    out vec4 color;
    void main(){color=shade;}`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {gl.deleteProgram(program);return;}
  return {program,transform:gl.getUniformLocation(program,'transform')};
}

function upload(gl:GL,entry:JourneyLandmark){
  const mesh=landmarkMesh(entry.id);
  if(!mesh) return;
  const vao=gl.createVertexArray(),buffer=gl.createBuffer();
  if(!vao||!buffer){gl.deleteVertexArray(vao);gl.deleteBuffer(buffer);return;}
  gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,mesh.bytes,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,16,0);
  gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,4,gl.UNSIGNED_BYTE,true,16,12);
  gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);
  const origin=MercatorCoordinate.fromLngLat(landmarkAxis(entry));
  return {origin,vao,buffer,count:mesh.bytes.byteLength/16,size:Math.max(mesh.span,mesh.height)};
}
type Geometry=NonNullable<ReturnType<typeof upload>>;

// Models read the same camera and depth buffer as the streets. No second WebGL
// context, animation loop or network assets. Release the previous city's buffers.
export function landmarkLayer(map:GLMap, models:()=>JourneyLandmark[]):CustomLayerInterface {
  const matrix=new Float32Array(16);
  let gpu:ReturnType<typeof prepare>;
  const cache=new Map<string,Geometry>();
  let city:JourneyLandmark[] | undefined;
  const clear=(gl:GL)=>{
    for(const {vao,buffer} of cache.values()){gl.deleteBuffer(buffer);gl.deleteVertexArray(vao);}
    cache.clear();
  };
  return {
    id:LANDMARK_LAYER,type:'custom',renderingMode:'3d',
    render(gl,{defaultProjectionData}){
      const zoom=map.getZoom();
      if(map.getPitch()<1 || zoom<modelZoom) return;
      const items=models();
      if(city!==items){clear(gl);city=items;}
      const bounds=map.getBounds();
      if(gpu && !gl.isProgram(gpu.program)){cache.clear();gpu=undefined;}
      for(const entry of items) {
        if(!bounds.contains(landmarkAxis(entry)))continue;
        gpu??=prepare(gl);
        if(!gpu)return;
        const geometry=cache.get(entry.id)??upload(gl,entry);
        if(!geometry)continue;
        cache.set(entry.id,geometry);
        const {origin,size,vao,count}=geometry;
        const unit=origin.meterInMercatorCoordinateUnits();
        const pixels=512*2**zoom*unit*size;
        // Keep the silhouette recognizable at city scale, and keep the streets
        // visible when the user zooms into the entrance of a very tall tower.
        const min=Math.min(130,54+Math.max(0,zoom-modelZoom)*22);
        const extent=Math.max(min,Math.min(pixels,240));
        const scale=extent/(512*2**zoom*size);
        const m=defaultProjectionData.mainMatrix;
        for(let i=0;i<12;i++)matrix[i]=m[i]*scale*(i>=4&&i<8?-1:1);
        for(let i=0;i<4;i++)matrix[12+i]=m[12+i]+origin.x*m[i]+origin.y*m[4+i];
        gl.useProgram(gpu.program);gl.uniformMatrix4fv(gpu.transform,false,matrix);
        gl.bindVertexArray(vao);gl.drawArrays(gl.TRIANGLES,0,count);gl.bindVertexArray(null);
      }
    },
    onRemove(_map,gl){
      clear(gl);
      if(gpu)gl.deleteProgram(gpu.program);
      gpu=undefined;
    }
  };
}
