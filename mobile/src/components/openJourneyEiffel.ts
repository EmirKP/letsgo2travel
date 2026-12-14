import { MercatorCoordinate, type CustomLayerInterface, type Map as GLMap } from 'maplibre-gl';

// Ground anchor: OpenFreeMap / OpenStreetMap tower footprint and antenna axis (OSM data,
// map credit shown in the attribution control). Within 12 m of the itinerary's entrance pin.
export const EIFFEL_AXIS: [number,number] = [2.2944957,48.8582635];
export const EIFFEL_LAYER = 'l2t-paris-eiffel';
type Point = [number,number,number];

export function nearTower(point?: { latitude:number; longitude:number }) {
  return !!point && Math.abs(point.latitude-EIFFEL_AXIS[1])<.0012 && Math.abs(point.longitude-EIFFEL_AXIS[0])<.00185;
}

// The perspective brings the antenna closer than the ground. Leave room above
// the route pin without moving a deliberately recentered GPS fix off screen.
export function towerZoom(visibleHeight:number, width:number) {
  const metre=MercatorCoordinate.fromLngLat(EIFFEL_AXIS).meterInMercatorCoordinateUnits();
  const extent=Math.max(70,Math.min(visibleHeight*.5,width*.62));
  return Math.max(13.6,Math.min(16.1, Math.log2(extent/(512*330*metre))));
}

// Original low-detail architectural study, in metres. Official width 125 m, pillars
// 25 m wide, decks at 57/115/276 m, antenna tip 330 m. Trusses are simplified for
// the phone viewport. https://www.toureiffel.paris/fr/le-monument/chiffres-cle
export function eiffelMesh() {
  const data:number[] = [];
  const vertex = ([x,y,z]:Point, light:number) => {
    data.push((x-y)*Math.SQRT1_2, (x+y)*Math.SQRT1_2, z, light);
  };
  const quad = (a:Point,b:Point,c:Point,d:Point,light:number) => {
    vertex(a,light);vertex(b,light);vertex(c,light);
    vertex(c,light);vertex(d,light);vertex(a,light);
  };
  for (let side=0;side<4;side++) {
    const point = (x:number,y:number,z:number):Point => {
      if (side===0) return [x,y,z];
      if (side===1) return [-y,x,z];
      if (side===2) return [-x,-y,z];
      return [y,-x,z];
    };
    const light = [1.24,.77,.94,1.05][side];
    const beam = (a:Point,b:Point,width:number,shade=1) => {
      const dx=b[0]-a[0], dz=b[2]-a[2], k=.5*width/Math.hypot(dx,dz);
      const edge = (p:Point, sign:number) => point(p[0]+sign*dz*k,p[1],p[2]-sign*dx*k);
      quad(edge(a,1),edge(a,-1),edge(b,-1),edge(b,1),shade*light);
    };
    const truss = (a:Point,b:Point,w:number,sign=1) => {
      // Station [outer half-width, inner half-width, height].
      const left:Point=[sign*a[1],a[0],a[2]],right:Point=[sign*a[0],a[0],a[2]];
      const topLeft:Point=[sign*b[1],b[0],b[2]],topRight:Point=[sign*b[0],b[0],b[2]];
      beam(left,topLeft,w);beam(right,topRight,w);
      beam(left,topRight,.52*w,.92);beam(right,topLeft,.52*w,.92);
      beam(topLeft,topRight,.68*w,1.16);
    };
    const stations:Point[] = [[62.5,37.5,0],[55,32,13],[47,27,27],[40,23,42],[34,19,57],
      [29,15,72],[25,12,87],[21,10,101],[18,8,115]];
    for(let i=1;i<stations.length;i++){
      const a=stations[i-1],b=stations[i],w=i<=4?3:2.2;
      truss(a,b,w);truss(a,b,w,-1);
    }
    for (let i=0;i<14;i++){
      const arch=(j:number):Point => {
        const t=Math.PI*j/14;
        return [35*Math.cos(t),39-5*Math.sin(t),18+31*Math.sin(t)];
      };
      const a=arch(i),b=arch(i+1);
      beam(a,b,2.7,.95);
      if(i>0)beam(a,[a[0],34,57],1.4,.9);
    }
    const radius = (t:number) => 6.8+11.2*(1-t)**2;
    for(let i=0;i<14;i++){
      const station=(j:number):Point=>[radius(j/14),-radius(j/14),115+161*j/14];
      truss(station(i),station(i+1),i<7?2.2:1.7);
    }
    const deck = (bottom:number,top:number,r:number,shade:number) => {
      const a=point(-r,r,top),b=point(r,r,top);
      quad(point(-r,r,bottom),point(r,r,bottom),b,a,shade*light);
      if(side===0)quad(a,b,point(r,-r,top),point(-r,-r,top),shade*1.18);
    };
    deck(57,61,35,.86);deck(61,63,34,1.24);
    deck(115,120,19,.84);deck(120,122,18,1.27);
    deck(276,284,8,.82);deck(284,289,8,1.35);
    deck(289,300,5,1.1);deck(300,312,2.5,1.25);deck(312,330,1.2,1.32);
  }
  return new Float32Array(data);
}

function prepare(gl:WebGL2RenderingContext) {
  const program=gl.createProgram();
  if (!program) return;
  const shader=(type:number,src:string)=>{
    const unit=gl.createShader(type);
    if (!unit) return;
    gl.shaderSource(unit,src);gl.compileShader(unit);
    gl.attachShader(program,unit);gl.deleteShader(unit);
  };
  shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec4 vertex;
    uniform mat4 transform;
    out float shade;
    void main(){gl_Position=transform*vec4(vertex.xyz,1.0);shade=vertex.w;}`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision mediump float;
    in float shade;
    out vec4 color;
    void main(){color=vec4(vec3(0.44,0.346,0.262)*shade,1.0);}`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {gl.deleteProgram(program);return;}
  const vao=gl.createVertexArray(),buffer=gl.createBuffer();
  if(!vao||!buffer){gl.deleteVertexArray(vao);gl.deleteBuffer(buffer);gl.deleteProgram(program);return;}
  const mesh=eiffelMesh();
  gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,mesh,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,4,gl.FLOAT,false,16,0);
  gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);
  return {program,vao,buffer,count:mesh.length/4,transform:gl.getUniformLocation(program,'transform')};
}

export function eiffelLayer(map:GLMap):CustomLayerInterface {
  const origin=MercatorCoordinate.fromLngLat(EIFFEL_AXIS);
  const scale=origin.meterInMercatorCoordinateUnits();
  const matrix=new Float32Array(16);
  let gpu:ReturnType<typeof prepare>;
  let attempted=false;
  return {
    id:EIFFEL_LAYER,type:'custom',renderingMode:'3d',
    render(gl,{defaultProjectionData}){
      if(map.getPitch()<1 || map.getZoom()<13.5 || !map.getBounds().contains(EIFFEL_AXIS)) return;
      if(!attempted || (gpu && !gl.isProgram(gpu.program))) { attempted=true; gpu=prepare(gl); }
      if(!gpu)return;
      // Compose the local metre transform in double precision before uploading the
      // small matrix. Keeps the lattice stable while panning at street zoom.
      const m=defaultProjectionData.mainMatrix;
      for(let i=0;i<12;i++) matrix[i]=m[i]*scale;
      for(let i=0;i<4;i++) matrix[12+i]=m[12+i]+origin.x*m[i]+origin.y*m[4+i];
      gl.useProgram(gpu.program);gl.uniformMatrix4fv(gpu.transform,false,matrix);
      gl.bindVertexArray(gpu.vao);gl.drawArrays(gl.TRIANGLES,0,gpu.count);gl.bindVertexArray(null);
    },
    onRemove(_map,gl){
      if(!gpu)return;
      gl.deleteBuffer(gpu.buffer);gl.deleteVertexArray(gpu.vao);gl.deleteProgram(gpu.program);
      gpu=undefined;
    }
  };
}
