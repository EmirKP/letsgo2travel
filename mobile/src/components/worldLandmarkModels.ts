import { eiffelMesh } from './eiffelMesh';
import type { LandmarkBuilder, Point3 } from './landmarkMesh';

// Original miniatures for the route overview. Dimensions are deliberately simplified
// for legibility at phone scale. These are not building footprints or survey geometry.
const stone='#e2c292',cream='#f5e1bc',ivory='#fffbec',shade='#6a4f41',sand='#c28c5a';
const bronze='#56837c',steel='#a2b5c1',glass='#517186',gold='#e5ae4d',slate='#44505b';
const tau=Math.PI*2;
function lattice(b:LandmarkBuilder,tokyo:boolean) {
  const data=eiffelMesh();
  const point=(i:number):Point3=>[data[i],-data[i+1],data[i+2]];
  for(let i=0;i<data.length;i+=12) {
    const z=data[i+2];
    if(tokyo && z>275) continue;
    const color=tokyo ? z<52 || z>85 && z<155 || z>200 && z<244 ? '#ec532b' : ivory : '#705843';
    b.triangle(point(i),point(i+4),point(i+8),color,data[i+3]);
  }
  if(tokyo){
    b.box(0,0,137,44,44,17,slate);
    b.box(0,0,154,44,44,5,ivory);
    b.cylinder(0,0,242,14,12,13,ivory);
    for(let i=0;i<6;i++)b.cylinder(0,0,270+i*10,5-i*.65,4.4-i*.65,10,i%2?ivory:'#ef4f27');
  }
}

function colosseum(b:LandmarkBuilder) {
  // Recessed hypogeum and parallel passage walls in the exposed arena.
  b.cylinder(0,0,0,44,44,1,shade,36);
  for(let j=-4;j<=4;j++){
    const length=82*Math.sqrt(1-(j/5)**2);
    b.box(0,j*6,1,length,2,4,sand);
    for(let k=-2;k<=2;k++)b.box(k*length/5,j*6+2,1,1.7,5,4,stone);
  }
  const point=(i:number,r:number,z:number):Point3=>[Math.cos(tau*i/48)*r,Math.sin(tau*i/48)*r*.8,z];
  for(let i=0;i<48;i++){
    const levels=i<24?4:i<30?3:2;
    for(let level=0;level<levels;level++){
      const z=level*12,cap=level===3,wall=level<2?90:94;
      const surface=(a:number,d:number,r:number,h:number,k:number,col:string)=>{
        b.quad(point(a,r,h),point(d,r,h),point(d,r,k),point(a,r,k),col);
      };
      surface(i,i+1,wall-4,z,z+12,shade);
      surface(i,i+1,wall,z+9,z+12,cream);
      surface(i,i+1,wall,z,z+1.8,stone);
      surface(i,i+(cap ? .75 : .26),wall,z+1.8,z+9,stone);
      if(!cap)for(const [a,d] of [[.26,.48],[1,.78]]){
        b.triangle(point(i+a,wall,z+6.6),point(i+d,wall,z+9),point(i+a,wall,z+9),stone);
      }
      const inside=43+level*13;
      const end=level===levels-1 ? wall : inside+13;
      for(let row=0;row<3;row++){
        const r=inside+(end-inside)*row/3,outer=inside+(end-inside)*(row+1)/3;
        const top=z+4*(row+1);
        b.quad(point(i,r,top-4),point(i,r,top),point(i+1,r,top),point(i+1,r,top-4),sand);
        b.quad(point(i,r,top),point(i,outer,top),point(i+1,outer,top),point(i+1,r,top),i%4===0?sand:stone);
      }
    }
  }
}
function classic(b:LandmarkBuilder,gate:boolean){
  const width=gate?64:34,depth=gate?14:72,h=gate?15:12;
  for(let i=0;i<3;i++)b.box(0,0,i*.65,width+3-i*1.4,depth+3-i*1.4,.65,cream);
  const n=gate?6:8;
  for(let i=0;i<n;i++)for(const side of [-1,1]){
    const x=(i/(n-1)-.5)*(width-(gate?20:4)),y=side*(depth/2-2);
    b.cylinder(x,y,1.9,1.32,1,h,cream,10);
    b.box(x,y,h,3,3,2,ivory);
  }
  if(gate) {
    for(const s of [-1,1])b.box(s*27,0,2,9,depth,12,stone);
    b.box(0,0,h+2,width,depth,4,stone);
    b.box(0,0,h+6,23,depth,3,cream);
    for(let i=-1.5;i<2;i++){
      const x=i*3.4;
      b.cylinder(x,-1,h+9,1.2,.9,3,bronze,6);
      b.box(x,0,h+12,2.2,5,2.2,bronze);
      b.box(x,-2,h+14,1.5,2,2,bronze);
    }
    b.cylinder(0,0,h+9,1.2,1,9,bronze,8);
  }else{
    b.box(0,0,2,20,47,10,sand);
    for(let j=1;j<16;j++)for(const s of [-1,1]){
      b.cylinder(s*15,-34+j*4.25,2,1.25,1,h,cream,10);
    }
    for(const y of [-30,-13,9,30]) {
      b.box(0,y,h+2,width,Math.abs(y)===30?12:6,3,stone);
    }
    for(const y of [-36,36])b.triangle([-17,y,h+5],[17,y,h+5],[0,y,h+10],cream);
    for(const s of [-1,1])b.box(s*15,0,h+2,4,depth,3,cream);
  }
}

function taj(b:LandmarkBuilder) {
  b.box(0,0,0,100,100,6,cream);
  b.cylinder(0,0,6,33,33,31,ivory,8,Math.PI/8);
  for(const s of [-1,1]){
    b.box(0,s*30,6,23,7,34,ivory);
    b.box(0,s*33.55,6,13,1,20,shade);
    b.triangle([-6.5,s*34,26],[6.5,s*34,26],[0,s*34,34],shade);
    for(const t of [-1,1]){
      const x=s*45,y=t*45;
      b.cylinder(x,y,6,3.1,1.9,37,ivory);
      for(const z of [17,29,41])b.cylinder(x,y,z,3.6,3.6,1.4,stone);
      b.dome(x,y,43,2.7,4,ivory,8);
      b.cylinder(s*17,t*17,37,5,5,6,cream);
      b.dome(s*17,t*17,43,6.4,7,ivory);
    }
  }
  b.cylinder(0,0,37,14,14,8,cream,24);
  b.cylinder(0,0,45,14,17,7,ivory,24);
  b.dome(0,0,52,17,14,ivory,24,6);
  b.cylinder(0,0,63,10,1,8,ivory,24);
  b.cylinder(0,0,71,1,0,6,gold);
}

function clockTower(b:LandmarkBuilder) {
  b.box(0,0,0,14,14,60,sand);
  for(const s of [-1,1])for(let x=-6;x<=6;x+=3){
    b.box(x,s*7,0,1,1,60,cream);
    b.box(s*7,x,0,1,1,60,cream);
  }
  b.box(0,0,53,16,16,15,slate);
  for(let side=0;side<4;side++) {
    const p=(x:number,z:number,d=8.1):Point3=>[[x,d,-x,-d][side],[-d,x,d,-x][side],60+z];
    for(let i=0;i<20;i++){
      const v=(j:number,r:number)=>p(Math.cos(j*tau/20)*r,Math.sin(j*tau/20)*r);
      b.triangle(p(0,0),v(i,5),v(i+1,5),ivory,1);
      b.quad(v(i,5),v(i,6),v(i+1,6),v(i+1,5),gold);
    }
    b.triangle(p(-.8,0,8.2),p(0,4,8.2),p(.8,0,8.2),slate);
    b.triangle(p(0,1,8.2),p(3.5,-1,8.2),p(0,-1,8.2),slate);
  }
  for(const z of [51,67])b.box(0,0,z,17,17,2,gold);
  b.cylinder(0,0,69,12,6,10,bronze,4,Math.PI/4);
  b.box(0,0,79,8,8,5,sand);
  b.cylinder(0,0,84,7,.6,11,slate,4,Math.PI/4);
  b.cylinder(0,0,95,.8,0,3,gold);
}

function opera(b:LandmarkBuilder) {
  b.box(0,0,0,154,98,7,sand);
  for(let i=0;i<4;i++)b.box(0,0,7+i*1.4,152-i*6,98-i*4,1.4,stone);
  for(const side of [-1,1])for(let sail=0;sail<3;sail++){
    const x=-50+sail*40+(side<0?12:0),y=side*22,h=[32,57,43][sail]*(side<0 ? .77 : 1);
    const p=(t:number,u:number):Point3=>[
      x+54*t-12*u*u, y+21*(1-.4*t)*u, 13+h*(1-(1-t)**2)*(1-u*u),
    ];
    for(let j=-5;j<5;j++){
      const u=j/5,v=(j+1)/5;
      for(let k=0;k<6;k++)b.quad(p(k/6,u),p((k+1)/6,u),p((k+1)/6,v),p(k/6,v),j%2?ivory:'#eae8dc');
      b.triangle(p(1,u),p(1,v),[x+50,y,13],glass);
    }
  }
}

function towers(b:LandmarkBuilder,id:string) {
  if(id==='burjkhalifa'){
    for(let i=0;i<20;i++){
      const z=i*33,r=37-i*1.48;
      const angle=i*tau/3;
      b.cylinder(0,0,z,r+8,r+8,33,steel,12);
      for(let k=0;k<3;k++) {
        const a=angle+k*tau/3,x=(1.45-k*.28)*r*Math.sin(a),y=(1.45-k*.28)*r*Math.cos(a);
        b.cylinder(x,y,z,.6*r,.6*r,33,glass,10);
        b.cylinder(x,y,z+31,.61*r,.61*r,2,ivory,10);
      }
    }
    b.cylinder(0,0,660,17,2,168,steel);
  } else if(id==='petronas'){
    for(const x of [-43,43]){
      for(let i=0;i<8;i++){
        const r=36-i*2.5;
        b.cylinder(x,0,46*i,r,r-2,46,steel,16);
        for(let floor=0;floor<6;floor++)b.cylinder(x,0,46*i+floor*7,r+1,r+1,3,glass,16);
      }
      b.cylinder(x,0,368,19,7,38,steel);
      b.cylinder(x,0,406,6,1,46,slate);
    }
    b.box(0,0,167,50,15,11,glass);
    b.box(0,0,178,52,17,4,steel);
    for(const s of [-1,1])b.triangle([s*26,0,134],[s*20,0,167],[0,0,167],steel);
  } else {
    const needle=id==='spaceneedle',sky=id==='skytree';
    const h=needle?184:sky?634:553;
    b.cylinder(0,0,0,h*.058,h*.016,h*.73,needle?ivory:steel,12);
    if(needle)for (let i=0;i<3;i++){
      const x=22*Math.cos(tau*i/3),y=22*Math.sin(tau*i/3);
      b.quad([x,y,0],[x+5,y,0],[4,0,95],[0,0,95],steel);
      b.quad([0,0,93],[4,0,93],[x+5,y,140],[x,y,140],steel);
    }
    const z=needle?133:345,r=needle?24:sky?33:27;
    b.cylinder(0,0,z,r*.52,r,r*.48,slate,24);
    b.cylinder(0,0,z+r*.48,r,r,r*.28,glass,24);
    b.cylinder(0,0,z+r*.76,r*1.09,r*.38,r*.33,needle?sand:ivory,24);
    b.cylinder(0,0,z+r,needle?6:12,1,h-z-r,steel);
    if(!needle){
      b.cylinder(0,0,440,18,18,16,glass);
      b.cylinder(0,0,456,18,9,6,ivory);
      if(!sky)for(let i=0;i<4;i++)b.cylinder(0,0,463+i*20,6,5,11,'#cf462e');
    }
  }
}

function statues(b:LandmarkBuilder,liberty:boolean){
  const y=liberty?46:8,col=liberty?'#79b39d':'#e6e1d5';
  b.box(0,0,0,liberty?29:11,liberty?29:11,4,slate);
  if(liberty){
    b.cylinder(0,0,4,17,10,38,sand,4,Math.PI/4);
    for(const h of [12,32,41])b.box(0,0,h,22,22,3,stone);
  }else b.box(0,0,4,9,9,4,stone);
  b.cylinder(0,0,y,liberty?8:4.5,3.5,liberty?25:19,col,13);
  const shoulders=y+(liberty?25:19);
  b.cylinder(0,0,shoulders-6,3.3,liberty?5:4.2,7,col);
  b.cylinder(0,0,shoulders,1.6,1.4,4,col);
  b.cylinder(0,0,shoulders+3,2,2.2,3,col);
  b.dome(0,0,shoulders+6,2.2,1.5,col);
  if(liberty){
    for(let i=0;i<7;i++){
      const a=tau*i/7;
      b.triangle([-1,0,shoulders+5],[1,0,shoulders+6],[6*Math.cos(a),6*Math.sin(a),shoulders+8],bronze);
    }
    b.cylinder(-5,0,shoulders-2,2.4,1.2,17,col);
    b.cylinder(-5,0,shoulders+14,1.1,2.5,2,slate);
    b.dome(-5,0,shoulders+16,1.8,5,gold);
    b.box(5,-2,shoulders-7,4,2,9,bronze,.2);
  }else{
    b.box(0,0,shoulders-2,26,4,3.5,col);
    for(const s of [-1,1]){
      b.box(14*s,0,shoulders-.5,3,1.5,1.5,col);
      b.triangle([s*12,-2,shoulders-2],[s*3,-2,shoulders-2],[s*3,-2,shoulders-7],col);
    }
  }
}

function atomium(b:LandmarkBuilder){
  const sphere=(x:number,y:number,z:number)=>{
    b.dome(x,y,z,9,9,steel);
    b.dome(x,y,z,9,-9,steel);
  };
  const join=(a:Point3,c:Point3)=>{
    for(let i=0;i<3;i++){
      const delta=(p:Point3,s:number):Point3=>[p[0]+(i===0?s:0),p[1]+(i===1?s:0),p[2]+(i===2?s:0)];
      b.quad(delta(a,-1.7),delta(a,1.7),delta(c,1.7),delta(c,-1.7),steel);
    }
  };
  const nodes:Point3[]=[[0,0,10],[0,0,92]];
  for(let i=0;i<6;i++){
    nodes.push([37*Math.cos(tau*i/6),37*Math.sin(tau*i/6),i%2?65:37]);
  }
  for(let i=0;i<6;i++){
    join(nodes[i%2],nodes[i+2]);
    join(nodes[i+2],nodes[2+(i+1)%6]);
  }
  sphere(0,0,51);
  for(const p of nodes){sphere(...p);join(p,[0,0,51]);}
}

const world = {
  eiffel:(b:LandmarkBuilder)=>lattice(b,false),
  tokyotower:(b:LandmarkBuilder)=>lattice(b,true),
  colosseum, bigben:clockTower, tajmahal:taj, sydneyopera:opera, atomium,
  brandenburg:(b:LandmarkBuilder)=>classic(b,true),
  acropolis:(b:LandmarkBuilder)=>classic(b,false),
  statueofliberty:(b:LandmarkBuilder)=>statues(b,true),
  christredeemer:(b:LandmarkBuilder)=>statues(b,false),
  burjkhalifa:towers,petronas:towers,cntower:towers,skytree:towers,spaceneedle:towers,
  pisa(b:LandmarkBuilder){
    for(let i=0;i<8;i++){
      const x=.55*i,r=i===7?5.6:7.8;
      b.cylinder(x,0,i*7,r-1.2,r-1.2,7,shade,24);
      for(let j=0;j<18;j++)b.cylinder(x+(r-.6)*Math.cos(tau*j/18),(r-.6)*Math.sin(tau*j/18),i*7,.42,.42,7,cream,5);
      b.cylinder(x,0,i*7+5,r,r,2,ivory,24);
    }
  },
  sagradafamilia(b:LandmarkBuilder){
    b.box(0,0,0,54,78,39,sand);
    for(const y of [-34,34,0])for(const x of [-24,-9,9,24]){
      const h=y===0?126:Math.abs(x)===24?93:108;
      b.cylinder(x,y,32,9,3,h-32,stone,9);
      for(let j=0;j<5;j++){
        const r=7.5-j*.8;
        b.cylinder(x,y,44+(h-48)*j/5,r,r,2,shade,9);
      }
      b.dome(x,y,h,3.7,8,gold,8);
    }
    b.cylinder(0,0,47,13,2,111,cream);
    b.cylinder(0,0,158,2,2,14,ivory);
    b.box(0,0,165,12,3,3,ivory);
  },
  giza(b:LandmarkBuilder){
    b.cylinder(0,0,0,163,8,139,stone,4,Math.PI/4);
    b.cylinder(0,0,139,8,0,6,sand,4,Math.PI/4);
  },
  chichenitza(b:LandmarkBuilder){
    for(let i=0;i<9;i++)b.box(0,0,i*2.7,56-i*4.6,56-i*4.6,2.7,stone);
    b.box(0,0,24,14,14,6,sand);
    b.box(0,0,30,15,15,1,cream);
    b.box(0,-7,24,5,1,5,shade);
    for(let i=0;i<26;i++)b.box(0,-30+i*.85,i*.94,9,1.4,1.1,cream);
  },
  louvre(b:LandmarkBuilder){
    b.cylinder(0,0,0,25,0,22,'#79a8bc',4,Math.PI/4);
    for(let i=1;i<9;i++)b.cylinder(0,0,i*2.2,25.2-i*2.5,24.8-i*2.5,.32,ivory,4,Math.PI/4);
    for(const side of [-1,1])b.cylinder(side*30,0,0,8,0,7,'#87b3c6',4,Math.PI/4);
  },
};
export const worldModels: Readonly<Record<string,(b:LandmarkBuilder,id:string)=>void>> = world;
