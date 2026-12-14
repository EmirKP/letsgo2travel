/** Local metres, east / north / up. Non-indexed flat faces retain crisp stone edges.
 * Both renderers consume XYZ little-endian float32 + RGBA8, 16 bytes per vertex. */
export type Point3 = [number, number, number];
export type LandmarkMesh = { bytes: Uint8Array; span: number; height: number };

const tau = 2 * Math.PI;
export class LandmarkBuilder {
  private buffer = new ArrayBuffer(16384);
  private view = new DataView(this.buffer);
  private offset = 0;
  private radius = 0;
  private height = 0;

  private vertex([x,y,z]:Point3, red:number, green:number, blue:number) {
    if (this.offset === this.buffer.byteLength) {
      const grown = new ArrayBuffer(this.offset * 2);
      new Uint8Array(grown).set(new Uint8Array(this.buffer));
      this.buffer = grown;
      this.view = new DataView(grown);
    }
    const i = this.offset;
    this.view.setFloat32(i, x, true);
    this.view.setFloat32(i+4, y, true);
    this.view.setFloat32(i+8, z, true);
    this.view.setUint8(i+12, red);
    this.view.setUint8(i+13, green);
    this.view.setUint8(i+14, blue);
    this.view.setUint8(i+15, 255);
    this.offset += 16;
    this.radius = Math.max(this.radius, Math.abs(x), Math.abs(y));
    this.height = Math.max(this.height, z);
  }

  triangle(a:Point3, b:Point3, c:Point3, color:string, light?:number) {
    const u=b[0]-a[0],v=b[1]-a[1],w=b[2]-a[2];
    const x=c[0]-a[0],y=c[1]-a[1],z=c[2]-a[2];
    const nx=v*z-w*y,ny=w*x-u*z,nz=u*y-v*x;
    const length=Math.hypot(nx,ny,nz);
    if (length < .000001) return;
    const shade=light ?? (.67 + .45*Math.max(0, (-.54*nx-.48*ny+.69*nz)/length));
    const rgb=parseInt(color.slice(1),16);
    const channel=(shift:number) => Math.min(255,Math.round(((rgb>>shift)&255)*shade));
    const r=channel(16),g=channel(8),blue=channel(0);
    this.vertex(a,r,g,blue);
    this.vertex(b,r,g,blue);
    this.vertex(c,r,g,blue);
  }

  quad(a:Point3,b:Point3,c:Point3,d:Point3,color:string) {
    this.triangle(a,b,c,color);
    this.triangle(c,d,a,color);
  }

  box(x:number,y:number,z:number,width:number,depth:number,h:number,color:string,yaw=0) {
    const cs=Math.cos(yaw),sn=Math.sin(yaw);
    const point=(i:number,j:number,k:number):Point3 =>
      [x+(i*width*cs-j*depth*sn)/2, y+(j*depth*cs+i*width*sn)/2,z+k*h];
    const a=point(-1,-1,0),b=point(1,-1,0),c=point(1,1,0),d=point(-1,1,0);
    const e=point(-1,-1,1),f=point(1,-1,1),g=point(1,1,1),l=point(-1,1,1);
    this.quad(a,b,f,e,color);
    this.quad(b,c,g,f,color);
    this.quad(c,d,l,g,color);
    this.quad(d,a,e,l,color);
    this.quad(e,f,g,l,color);
    if (z>0) this.quad(d,c,b,a,color);
  }

  cylinder(x:number,y:number,z:number,rb:number,rt:number,h:number,color:string,n=12,yaw=0) {
    const point=(i:number,r:number,k:number):Point3 =>
      [x+Math.cos(yaw+tau*i/n)*r,y+Math.sin(yaw+tau*i/n)*r,z+k];
    for(let i=0;i<n;i++){
      const a=point(i,rb,0),b=point(i+1,rb,0),c=point(i+1,rt,h),d=point(i,rt,h);
      this.quad(a,b,c,d,color);
      if(rt>0)this.triangle([x,y,z+h],d,c,color);
      if(z>0 && rb>0)this.triangle([x,y,z],b,a,color);
    }
  }

  dome(x:number,y:number,z:number,r:number,h:number,color:string,n=12,rings=4) {
    const point=(i:number,j:number):Point3 => {
      const angle=j*Math.PI/(2*rings);
      const radius=r*Math.cos(angle);
      return [x+Math.cos(i*tau/n)*radius,y+Math.sin(i*tau/n)*radius,z+h*Math.sin(angle)];
    };
    for(let j=0;j<rings;j++)for(let i=0;i<n;i++){
      this.quad(point(i,j),point(i+1,j),point(i+1,j+1),point(i,j+1),color);
    }
  }

  finish():LandmarkMesh {
    return { bytes: new Uint8Array(this.buffer,0,this.offset), span:2*this.radius, height:this.height };
  }
}
