import type { LandmarkBuilder as Builder, Point3 } from './landmarkMesh';

// Original miniature geometry, in local metres. Simplify repetition and relief
// for the walking-scale view. The guide for each ID links to its references.
const stone='#dcbf98', limestone='#fae0b9', marble='#fff0d9', brass='#d6a140', slate='#50677b';
const night='#293849', water='#447991', iron='#556371', steel='#b4c1c7';
const pair=[-1,1], turn=2*Math.PI;

// A four-sided volume between two horizontal rectangular sections.
function taper(b:Builder,x:number,y:number,z:number,w:number,d:number,h:number,tw:number,td:number,color:string) {
  const corners=(u:number,v:number,level:number):Point3[]=>[
    [x-u/2,y-v/2,level],[x+u/2,y-v/2,level],[x+u/2,y+v/2,level],[x-u/2,y+v/2,level],
  ];
  const low=corners(w,d,z),high=corners(tw,td,z+h);
  for(let i=0;i<4;i++)b.quad(low[i],low[(i+1)%4],high[(i+1)%4],high[i],color);
  b.quad(high[0],high[1],high[2],high[3],color);
}

// Link two architectural joints with a square spar. Adjacent pieces share ends.
function spar(b:Builder,p:Point3,q:Point3,size:number,color:string) {
  const dx=q[0]-p[0],dy=q[1]-p[1],dz=q[2]-p[2];
  const length=Math.hypot(dx,dy,dz),r=Math.hypot(dx,dy);
  const u=r?dx/r:1,v=r?dy/r:0;
  const section=([x,y,z]:Point3)=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,c]):Point3=>[
    x+(-v*a-u*dz*c/length)*size/2,y+(u*a-v*dz*c/length)*size/2,z+r*c*size/(2*length),
  ]);
  const start=section(p),end=section(q);
  for(let i=0;i<4;i++)b.quad(start[i],start[(i+1)%4],end[(i+1)%4],end[i],color);
}

function disc(b:Builder,x:number,y:number,z:number,r:number,color:string,sideways=false) {
  const at=(i:number):Point3=>[x+(sideways?0:r*Math.cos(i*turn/16)),y+(sideways?r*Math.cos(i*turn/16):0),z+r*Math.sin(i*turn/16)];
  for(let i=0;i<16;i++) b.triangle([x,y,z],at(i),at(i+1),color);
}

function ortakoy(b:Builder) {
  // Double rows of tall windows, the projecting pavilion and two needle spires.
  const pink='#e6b89c';
  b.box(0,3,0,26,31,1,stone);
  b.box(0,11,1,25,10,10,pink);
  b.box(0,0,1,17,17,18,limestone);
  for(const s of pair){
    for(const x of [-5,0,5])for(const z of [3,11]){
      b.box(x,8.54*s,z,2.9,.3,6,slate);
      b.box(8.54*s,x,z,.3,2.9,6,slate);
      b.box(x,8.77*s,z,.18,.25,6,stone);
      b.box(8.77*s,x,z,.25,.18,6,stone);
      if(z===11){
        disc(b,x,8.66*s,17,1.45,slate);
        disc(b,8.66*s,x,17,1.45,slate,true);
      }
    }
    for(const x of [-7.7,-2.5,2.5,7.7]){
      b.box(x,s*8.6,1,1,1,18,pink);
      b.box(s*8.6,x,1,1,1,18,pink);
    }
    const x=10.4*s;
    b.cylinder(x,6,1,1.7,1,22,marble);
    b.cylinder(x,6,23,1.1,1.8,1.5,limestone);
    b.cylinder(x,6,24.5,.9,.75,5,marble);
    b.cylinder(x,6,29.5,1.1,.07,7,slate);
    b.cylinder(x,6,36.5,.15,.05,1,brass);
  }
  for(const z of [9.5,18.5])b.box(0,0,z,18.8,18.8,1,marble);
  b.cylinder(0,0,19.5,8.4,7.5,1,stone,20);
  b.dome(0,0,20.5,7.7,6.7,'#86959f',24,6);
  b.cylinder(0,0,27,.45,.1,2.2,brass);
}

function germanFountain(b:Builder) {
  const malachite='#327066';
  for(let i=0;i<3;i++)b.cylinder(0,0,i*.24,5.6-i*.39,5.6-i*.39,.24,marble,8);
  b.cylinder(0,0,.72,2.7,2.7,1.9,stone,8);
  b.cylinder(0,0,2.62,2.9,2.9,.26,marble,8);
  b.dome(0,0,2.88,2.48,.72,marble);
  for(let i=0;i<8;i++){
    const a=turn*i/8,x=3.8*Math.cos(a),y=3.8*Math.sin(a);
    b.cylinder(x,y,.72,.48,.48,.48,limestone,8);
    b.cylinder(x,y,1.2,.25,.2,3.7,'#35584e',8);
    b.cylinder(x,y,4.9,.23,.5,.44,brass,8);
    const arch=(t:number):Point3=>[x*(1-t)+t*3.8*Math.cos(a+turn/8),y*(1-t)+t*3.8*Math.sin(a+turn/8),5.2+3.8*t*(1-t)];
    for(let j=0;j<6;j++)spar(b,arch(j/6),arch((j+1)/6),.39,limestone);
  }
  b.cylinder(0,0,6,4,4,.25,brass,8);
  b.cylinder(0,0,6.25,4.5,4.4,.26,malachite,8);
  b.dome(0,0,6.5,4.1,2.5,malachite,16,5);
  b.cylinder(0,0,9,.22,.04,.95,brass);
}

function dolmabahceClock(b:Builder) {
  b.box(0,0,0,8.5,8.5,.7,stone);
  for(const [z,w,h] of [[.7,7.4,7.5],[8.2,6.2,6],[14.2,5.5,5],[19.2,5,5.6]]){
    b.box(0,0,z,w,w,h,'#c58c69');
    b.box(0,0,z+h-.75,w+.8,w+.8,.75,marble);
    for(const s of pair){
      for(const t of pair)b.cylinder(s*(w/2-.15),t*(w/2-.15),z,.38,.31,h-.6,limestone,8);
      if(z<19){
        b.box(0,s*w/2,z+.5,w*.36,.25,h*.65,night);
        b.box(s*w/2,0,z+.5,.25,w*.36,h*.65,night);
      }
    }
  }
  for(const s of pair){
    disc(b,0,2.6*s,21.7,1.93,brass);
    disc(b,0,2.65*s,21.7,1.65,marble);
    spar(b,[0,2.71*s,21.7],[.22,2.71*s,23],.19,night);
    spar(b,[0,2.71*s,21.7],[-.96,2.71*s,22.1],.18,night);
    disc(b,2.6*s,0,21.7,1.93,brass,true);
    disc(b,2.65*s,0,21.7,1.65,marble,true);
    spar(b,[2.71*s,0,21.7],[2.71*s,.22,23],.19,night);
    spar(b,[2.71*s,0,21.7],[2.71*s,-.96,22.1],.18,night);
  }
  taper(b,0,0,24.8,5.8,5.8,1.6,2,2,slate);
  b.cylinder(0,0,26.4,.6,.1,.6,brass);
}

function stariMost(b:Builder) {
  // Preserve open space under a single arch and the sloping parapets.
  const point=(i:number,side:number,top:boolean):Point3=>{
    const a=turn*i/48;
    return [-14.35*Math.cos(a),2*side,top?21+3*Math.sin(a):8+13*Math.sin(a)];
  };
  for(let j=0;j<24;j++){
    for(const s of pair){
      b.quad(point(j,s,false),point(j+1,s,false),point(j+1,s,true),point(j,s,true),j%3?stone:limestone);
      spar(b,point(j,s,true),point(j+1,s,true),.62,marble);
    }
    b.quad(point(j,-1,true),point(j+1,-1,true),point(j+1,1,true),point(j,1,true),limestone);
    b.quad(point(j,1,false),point(j+1,1,false),point(j+1,-1,false),point(j,-1,false),stone);
  }
  for(const s of pair){
    b.box(s*18,0,0,7.4,6.4,21,stone);
    const h=s>0?34:31;
    b.box(s*19,5.8,0,6,6,h,'#c5ac8a');
    taper(b,s*19,5.8,h,7,7,3.4,1,1,slate);
    for(const x of [-1,1]) b.box(s*19+x,2.75,h-4,.9,.28,2,night);
  }
}

function notreDame(b:Builder) {
  b.box(0,0,0,40,105,25,stone);
  b.box(0,0,25,22,103,11,limestone);
  taper(b,0,0,36,24,105,10,.8,104,slate);
  b.box(0,4,0,48,21,35,stone);
  taper(b,0,4,35,49,24,11,48,.8,slate);
  b.cylinder(0,49,0,19,19,28,stone,16);
  b.cylinder(0,49,28,20,4,15,slate,16);
  b.box(0,-54,0,43,18,43,limestone);
  for(const s of pair){
    for(let y=-37;y<50;y+=10){
      b.box(23*s,y,0,3,2,18,limestone);
      spar(b,[s*23,y,17],[s*10,y,34],1.6,limestone);
    }
    const x=s*14.7;
    b.box(x,-54,41,13.6,17,28,stone);
    for(const offset of [-2.9,2.9]){
      b.box(x+offset,-62.6,46,3.4,.4,18,night);
      b.box(x+s*6.9,-54+offset,46,.4,4,18,night);
    }
    b.box(x,-54,67.7,14.8,18,1.3,marble);
  }
  for(const x of [-14.5,0,14.5]){
    b.box(x,-63.3,0,7,.8,11,night);
    b.triangle([x-4,-63.5,11],[x+4,-63.5,11],[x,-63.5,17],night);
  }
  for(const z of [17.5,38,42])b.box(0,-54,z,44,19.7,1.1,marble);
  disc(b,0,-63.2,29,7.6,stone);
  disc(b,0,-63.5,29,6.4,'#466681');
  for(let i=0;i<12;i++)spar(b,[0,-63.9,29],[6.8*Math.cos(turn*i/12),-63.9,29+6.8*Math.sin(turn*i/12)],.52,limestone);
  b.cylinder(0,4,42,6.8,3.8,16,iron,8);
  b.cylinder(0,4,58,4.3,.1,38,slate,8);
}

function saintPeter(b:Builder) {
  b.box(0,-9,0,85,177,37,limestone);
  b.box(0,23,0,145,63,42,stone);
  b.box(0,-87,0,114,25,45,stone);
  b.box(0,-87,44,118,30,2,marble);
  b.box(0,-29,37,36,90,8,steel);
  for(let x=-48;x<=48;x+=12){
    b.box(x,-100,1,6,1.6,27,night);
    b.cylinder(x+5,-102,0,2,1.6,38,marble,8);
    b.box(x+5,-102,38,5,5,1.5,limestone);
  }
  b.box(0,-101,39,114,8,2.8,marble);
  b.triangle([-28,-105.2,42],[28,-105.2,42],[0,-105.2,51],limestone);
  for(const s of pair)for(const t of pair){
    b.cylinder(40*s,24+t*35,39,10,10,8,limestone);
    b.dome(40*s,24+t*35,47,10.4,10,slate);
    b.cylinder(40*s,24+t*35,57,1.5,.7,3,brass);
  }
  b.cylinder(0,23,42,31,28,31,stone,24);
  for(let i=0;i<16;i++){
    const a=turn*i/16;
    b.cylinder(30*Math.cos(a),23+30*Math.sin(a),44,1.8,1.8,28,marble,6);
    const rib=(t:number):Point3=>[30.6*Math.cos(a)*Math.cos(t),23+30.6*Math.sin(a)*Math.cos(t),74+43*Math.sin(t)];
    for(let j=0;j<5;j++)spar(b,rib(j*turn/20),rib((j+1)*turn/20),1.1,steel);
  }
  b.cylinder(0,23,71,33,33,4,marble,24);
  b.dome(0,23,74,30,43,slate,32,8);
  b.cylinder(0,23,116,6.6,4.4,12,limestone);
  b.dome(0,23,128,4.4,3,slate);
  b.cylinder(0,23,131,.62,.45,5.6,brass);
  b.box(0,23,134,4,.95,.8,brass);
}

function sphinx(b:Builder) {
  // The lion faces east, with outstretched paws and a striped headdress.
  const sand='#d09c62', shadow='#815339', sun='#efc78c';
  const back=[[-36,2,2],[-33,7.3,7],[-29,8,9.6],[-22,7,8],[-8,5.8,7.8],[3,6.6,7.9],[8,8,10],[13,8,12],[18,6,9],[20,4.5,3]];
  const point=([x,w,h]:number[],j:number):Point3=>[x,w*Math.cos(j*Math.PI/10),h*Math.sin(j*Math.PI/10)];
  for(let i=0;i<back.length-1;i++)for(let j=0;j<10;j++){
    const a=back[i],c=back[i+1];
    b.quad(point(a,j),point(a,j+1),point(c,j+1),point(c,j),j%4===0?stone:sand);
  }
  taper(b,13,0,8,13,10,6,9,7,sand);
  taper(b,15,0,11,7.4,5,6.5,8.8,7.8,sun);
  for(const s of pair){
    taper(b,24,s*4.4,0,21,4.5,3,20,3.1,sand);
    for(const y of [-1.25,0,1.25])b.dome(34.3,s*4.4+y,0,1.1,2.6,stone);
    taper(b,-25,s*5,0,16,7,5.8,10,4,sand);
    b.dome(-27,s*4.9,5.5,4.8,3.6,stone);
    taper(b,14,s*4,1.4,10,5,7.7,6.4,3.2,sand);
    for(let j=0;j<6;j++)taper(b,12.7,s*(4.4+j*.28),16.8-j*1.3,9,2.9,1.34,8.8,2.8,j%2?sand:stone);
    b.dome(16,s*4.1,13.5,.89,2.4,sand);
    b.box(19.17,s*1.48,15,.45,1.2,.41,shadow);
    b.box(19.2,s*1.48,15.8,.51,1.8,.42,sand);
  }
  b.box(18.93,0,12.9,.37,2.4,.34,shadow);
  b.dome(14,0,17.5,5.6,2.7,sand);
}

function dubaiFrame(b:Builder) {
  const gold='#e9af42',edge='#fff0b1';
  for(const s of pair){
    b.box(47*s,0,0,11,14,150,gold);
    for(const t of pair)b.box(47*s+t*5.3,0,0,.6,14.4,150,edge);
    for(let i=0;i<13;i++)disc(b,47*s,-7.1,15+10*i,3,'#cd8526');
  }
  for(const z of [0,138]){
    b.box(0,0,z,105,14,12,gold);
    b.box(0,0,z+1,105.2,14.3,.7,edge);
    b.box(0,0,z+10.5,105.2,14.3,.7,edge);
  }
  for(const s of pair)b.box(0,s*7.1,142,81,.35,3,water);
}

function burjAlArab(b:Builder) {
  b.cylinder(0,0,0,72,65,8,'#e0d6be',24);
  // Curving sail, twin curved outer braces and round cantilevered helipad.
  const point=(t:number,side:number):Point3=>[
    32-72*(1-t)-37*Math.sin(t*Math.PI),side*(38-31*t),7+t*250,
  ];
  for(let i=0;i<20;i++){
    const t=i/20,u=(i+1)/20;
    const back=(a:number,s:number):Point3=>[34,s*(39-32*a),7+a*250];
    b.quad(point(t,1),point(t,-1),point(u,-1),point(u,1),i%2?'#edf9f8':marble);
    b.quad(back(t,-1),back(t,1),back(u,1),back(u,-1),water);
    for(const s of pair){
      b.quad(point(t,s),back(t,s),back(u,s),point(u,s),water);
      spar(b,point(t,s),point(u,s),4.3,marble);
      if(i%4===0){
        spar(b,point(t,s),back(t,s),3.5,marble);
        spar(b,point(t,s),back(t+.2,s),2.7,steel);
      }
    }
  }
  b.cylinder(34,0,7,9,.9,312,marble);
  b.box(43,0,196,68,21,10,water);
  spar(b,[-12,0,189],[-44,0,208],5,marble);
  b.cylinder(-44,0,208,15,16,2,marble,20);
  b.cylinder(-44,0,210,14.2,14.2,.55,'#57887a',20);
}

function samarra(b:Builder) {
  const clay='#cc8a57';
  b.box(0,0,0,34,34,3,stone);
  b.cylinder(0,0,3,13.8,3.8,44,clay,32);
  const spiral=(t:number,outer:boolean):Point3=>{
    const r=13.55-10*t+(outer?2.6:0);
    return [r*Math.cos(5*turn*t),r*Math.sin(5*turn*t),3+44*t];
  };
  for(let i=0;i<120;i++){
    const t=i/120,u=(i+1)/120;
    const a=spiral(t,true),c=spiral(u,true);
    b.quad(spiral(t,false),a,c,spiral(u,false),limestone);
    b.quad([a[0],a[1],a[2]-2],[c[0],c[1],c[2]-2],c,a,stone);
  }
  b.cylinder(0,0,47,4.2,4.2,5,clay,24);
  for(let i=0;i<8;i++)b.box(4.2*Math.cos(turn*i/8),4.2*Math.sin(turn*i/8),48,.27,1.4,3,'#754c34',turn*i/8);
}

function hassanTower(b:Builder) {
  const rose='#cc8762',carving='#ac6648';
  b.box(0,0,0,16,16,44,rose);
  for(const s of pair){
    for(let x=-6;x<=6;x+=3){
      b.box(x,8.04*s,22,1.55,.25,17,carving);
      b.box(8.04*s,x,28,.2,1.75,10,carving);
    }
    for(const z of [8,15])b.box(0,8.1*s,z,2.5,.3,4,night);
    for(let y=0;y<3;y++)for(let x=1;x<4;x++){
      const px=s*(8+x*4.5);
      b.cylinder(px,-5-y*5,0,.85,.8,4+(x+y)%3,limestone,8);
    }
  }
  for(let i=0;i<4;i++)for(let j=0;j<3;j++){
    const x=-6+i*3,z=22+j*5.5;
    spar(b,[x,-8.28,z],[x+3,-8.28,z+5.5],.45,stone);
    spar(b,[x+3,-8.28,z],[x,-8.28,z+5.5],.45,stone);
  }
}

function taipei(b:Builder) {
  const jade='#429297',glass='#236373';
  taper(b,0,0,0,78,78,93,51,51,glass);
  for(let i=0;i<8;i++){
    const z=93+i*40;
    taper(b,0,0,z,48,48,37,63,63,jade);
    for(let floor=1;floor<8;floor++){
      const w=49+floor*1.9;
      b.box(0,0,z+4.6*floor,w,w,1.1,glass);
    }
    b.box(0,0,z+37,66,66,3,steel);
    for(const s of pair)for(const t of pair)b.box(31*s,31*t,z+33,6,6,9,jade);
  }
  taper(b,0,0,413,44,44,35,31,31,glass);
  b.box(0,0,448,34,34,6,jade);
  b.cylinder(0,0,454,10,6,25,steel,12);
  b.cylinder(0,0,479,4,1,29,slate,8);
}

function hawaMahal(b:Builder) {
  // A honeycomb of bay windows. Fewer openings keep their forms legible.
  const coral='#db795a',red='#a24634',cream='#ffdaa1';
  for(let row=0;row<5;row++){
    const n=[8,8,7,5,2][row],z=row*2.9;
    b.box(0,0,z,2.5+4.4*n,5.5,2.95,coral);
    b.box(0,0,z+2.63,2.75+4.4*n,6,.27,cream);
    for(let i=-n;i<=n;i++){
      const x=2.2*i;
      b.box(x,-3,z+.1,1.46,1.35,1.97,red);
      b.box(x,-3.7,z+.35,.94,.16,1.24,night);
      b.box(x,-3,z+1.94,1.85,1.68,.18,cream);
      b.dome(x,-3,z+2.12,.8,.61,coral,8,3);
      if(row===4 || Math.abs(i)>[8,7,5,2][row]){
        b.dome(x,0,z+2.86,.96,1,coral,8,3);
        b.cylinder(x,0,z+3.8,.11,.035,.54,brass,6);
      }
    }
  }
}

function harbourBridge(b:Builder) {
  const girder='#445469';
  // The central steel span and its four pylons. Both banks are left open.
  const axis=1.96,cs=Math.cos(axis),sn=Math.sin(axis);
  const at=(x:number,y:number,z:number):Point3=>[cs*x-sn*y,sn*x+cs*y,z];
  const arch=(x:number,y:number,upper:boolean)=>at(x,y,upper?134-96*x*x/(252*252):115-110*x*x/(252*252));
  b.box(0,0,49,604,48,4,iron,axis);
  for(const s of pair){
    const y=s*21;
    for(let j=0;j<28;j++){
      const x=-252+j*18;
      for(const upper of [false,true])spar(b,arch(x,y,upper),arch(x+18,y,upper),4.3,girder);
      spar(b,arch(x,y,j%2===0),arch(x+18,y,j%2!==0),2.9,girder);
      spar(b,arch(x,y,true),arch(x,y,false),2.2,girder);
      spar(b,arch(x,y,false),at(x,y,50),1.65,girder);
      if(s>0)spar(b,arch(x,y,true),arch(x+18,-y,true),2.7,girder);
    }
    for(const t of pair){
      const [x,y]=at(s*274,t*27,0);
      b.box(x,y,0,29,14,52,stone,axis);
      b.box(x,y,52,20,13,35,'#b9aa96',axis);
      b.box(x,y,87,21,14,2,limestone,axis);
    }
  }
}

function skyTower(b:Builder) {
  b.cylinder(0,0,0,11,6,183,'#bebaaf',18);
  for(let i=0;i<8;i++){
    const a=i*turn/8;
    spar(b,[24*Math.cos(a),24*Math.sin(a),1],[8*Math.cos(a),8*Math.sin(a),51],4.5,stone);
  }
  for(const [z,r,t,h,c] of [
    [166,9,18,14,steel],[180,19,22,7,water],[187,22,23,3,marble],[190,23,20,6,slate],
    [196,22,22,3,steel],[199,18,12,7,marble],[206,9,8,14,steel],[220,10,13,4,water],
    [224,13,12,3,marble],[227,6,4,21,slate],[248,4,2,51,steel],[299,2,.9,29,iron],
  ] as const)b.cylinder(0,0,z,r,t,h,c,20);
}

function willis(b:Builder) {
  const charcoal='#34393f';
  // Nine bundled tubes terminate in successive groups.
  const heights=[[205,366,278],[366,442,442],[278,366,205]];
  heights.forEach((row,y)=>row.forEach((h,x)=>{
    const u=(x-1)*23,v=(y-1)*23;
    b.box(u,v,0,22.8,22.8,h,charcoal);
    for(let z=12;z<h-1;z+=12)b.box(u,v,z,23,23,1.6,'#586371');
    b.box(u,v,h-2,23,23,2,'#899195');
    if(h===442){
      b.cylinder(u,v,h,3,2,46,steel,8);
      b.cylinder(u,v,488,1.9,.65,x===1?39:31,marble,8);
    }
  }));
}

function transamerica(b:Builder) {
  const quartz='#f0ddbd';
  for(const s of pair){
    for(let j=-25;j<25;j+=10){
      spar(b,[j,s*25,1],[j+10,s*25,18],2.5,quartz);
      spar(b,[j+10,s*25,1],[j,s*25,18],2.5,quartz);
      spar(b,[s*25,j,1],[s*25,j+10,18],2.5,quartz);
      spar(b,[s*25,j+10,1],[s*25,j,18],2.5,quartz);
    }
    b.box(s*17,0,75,9,10,95,quartz);
  }
  taper(b,0,0,18,54,54,176,13,13,quartz);
  for(let i=0;i<33;i++){
    const width=54.7-i*1.17;
    b.box(0,0,18+i*5,width,width,2,slate);
  }
  taper(b,0,0,194,13,13,66,.35,.35,marble);
}

function sunPyramid(b:Builder) {
  const clay='#9c7961',ash='#c0a083';
  let z=0;
  for(const [base,top,h] of [[222,169,20],[154,116,14],[105,79,12],[70,51,8],[45,27,10]]){
    taper(b,0,0,z,base,base,h,top,top,clay);
    b.box(0,0,z+h,top,top,1,ash);
    z+=h+1;
  }
  for(let i=0;i<40;i++)b.box(-114+i*2.5,0,0,2.6,21,(i+1)*z/40,stone);
  for(const s of pair)spar(b,[-114,s*10,1],[-14,s*10,z+1],2.8,ash);
}

function masp(b:Builder) {
  const vermilion='#d1352d';
  b.box(0,0,0,96,37,1.2,'#c0b8ae');
  b.box(0,0,9,74,28,2,steel);
  b.box(0,0,11,74,28,12,water);
  b.box(0,0,23,74,28,2,'#c7beb1');
  for(const s of pair){
    for(const t of pair)b.box(s*38,t*12,0,3.5,3.5,29,vermilion);
    b.box(0,s*12,25,79,3.5,4,vermilion);
    for(let i=-7;i<=7;i++)b.box(i*4.8,s*14,11,.36,.35,12,iron);
  }
  b.box(0,0,14.7,74.3,28.4,.64,steel);
}

function brasilia(b:Builder) {
  // Sixteen flared concrete ribs over a circular glass volume.
  b.cylinder(0,0,0,36,36,1,steel,32);
  const at=(a:number,t:number,r:number):Point3=>{
    const radius=7+23*((t-.63)/.63)**2+r;
    return [radius*Math.cos(a),radius*Math.sin(a),1+39*t];
  };
  for(let i=0;i<16;i++){
    const a=turn*i/16,c=a+turn/16;
    for(let j=0;j<10;j++){
      const t=j/10,u=(j+1)/10;
      spar(b,at(a,t,0),at(a,u,0),2.3-t*.85,marble);
      if(j<7)b.quad(at(a,t,-.2),at(c,t,-.2),at(c,u,-.2),at(a,u,-.2),j%2?water:'#5c96b7');
    }
  }
  b.cylinder(0,0,26,7.6,7.6,2,steel,16);
  b.cylinder(0,0,28,.52,.4,16,brass);
  b.box(0,0,41,5,.8,.7,brass);
}

export const cityModels:Readonly<Record<string,(b:Builder)=>void>>={
  q176380:ortakoy, q1818013:dolmabahceClock, q322920:germanFountain, q188528:stariMost,
  q2981:notreDame, q12512:saintPeter, q130958:sphinx, q579331:hassanTower,
  q62939:burjAlArab, q20386392:dubaiFrame, q593115:samarra, q83101:taipei,
  q836531:hawaMahal, q54495:harbourBridge, q722125:skyTower, q29294:willis,
  q216865:transamerica, q29238:sunPyramid, q82941:masp, q201720:brasilia,
};
