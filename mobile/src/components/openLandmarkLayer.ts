import { MercatorCoordinate, type CustomLayerInterface, type Map as GLMap } from 'maplibre-gl';
import { landmarkMesh, nearbyLandmarks, type JourneyLandmark } from './journeyLandmarks';
import type { JourneyMapProps, JourneyMapStop } from './journeyMapTypes';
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
    out vec3 local;
    void main(){
      gl_Position=transform*vec4(vertex,1.0);
      // Prioritize the miniature over co-located, tile-merged roof polygons.
      // Preserve relative depth inside it without clearing MapLibre's buffer.
      gl_Position.z=mix(-gl_Position.w,gl_Position.z,0.985);
      shade=tint;
      local=vertex;
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec4 shade;
    in vec3 local;
    uniform vec2 lighting;
    out vec4 color;
    void main(){
      vec3 rgb=shade.rgb;
      // Keep the original facade geometry. Warm existing recessed windows
      // and stone floodlights without lighting roofs or the underlying tiles.
      if(lighting.x>0.5){
        bool pane=rgb.b>1.48*rgb.r && rgb.b<0.44 && rgb.g>rgb.r;
        vec3 warm=rgb*vec3(1.07,0.82,0.53)+vec3(0.12,0.068,0.024);
        vec3 roof=rgb*vec3(0.57,0.68,0.87)+vec3(0.07,0.09,0.11);
        rgb=pane?vec3(1.0,.81,.38):(rgb.r>=rgb.b?warm:roof);
      }
      // Only resolve fine masonry bands where they occupy real screen pixels.
      if(lighting.y>0. && rgb.r>rgb.b && fwidth(local.z)<1.0){
        rgb*=1.0-0.13*lighting.y*(1.0-smoothstep(0.,.14,abs(fract(local.z*.31)-.5)));
      }
      color=vec4(rgb,1.0);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {gl.deleteProgram(program);return;}
  return {program,transform:gl.getUniformLocation(program,'transform'),lighting:gl.getUniformLocation(program,'lighting')};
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
export function landmarkLayer(map:GLMap, models:()=>JourneyLandmark[], night:()=>boolean=()=>false,
  insets?:()=>JourneyMapProps['contentInsets']):CustomLayerInterface {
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
      const panel=insets?.();
      const bottom=panel ? map.getCanvas().clientHeight-panel.bottom-42 : Infinity;
      if(gpu && !gl.isProgram(gpu.program)){cache.clear();gpu=undefined;}
      for(const entry of items) {
        if(!bounds.contains(landmarkAxis(entry)))continue;
        // The GL canvas extends under the day picker and bottom drawer. Their
        // covered anchors must not upload a mesh or peek through the toolbar.
        if(panel){
          const {y}=map.project(landmarkAxis(entry));
          if(y<panel.top||y>bottom)continue;
        }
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
        gl.uniform2f(gpu.lighting,night()?1:0,Math.max(0,Math.min(1,(zoom-15.25)/1.75)));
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
