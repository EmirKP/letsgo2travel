import type { LandmarkBuilder, Point3 } from './landmarkMesh';

// Original silhouettes in local metres. The catalogue IDs below are persistent
// Wikidata identifiers. No runtime fetching of geometry or third-party textures.
const ivory = '#fff0d2', limestone = '#d5bd97', copper = '#44877c', slate = '#526474';
const gold = '#e9b344', ochre = '#c78a3e', steel = '#93a5b2', glass = '#46778f', recess = '#3d4147';
const sides = [-1,1], turn = Math.PI*2;
type Builder = LandmarkBuilder;

function anitkabir(b: Builder) {
  // The mausoleum and the ceremonial steps. anitkabir.tsk.tr/02_insaasi/anit_blok_hakkinda.html
  b.box(0,0,0,76,48,7,limestone);
  for (let i=0; i<12; i++) b.box(0,-37+i*1.15,0,44,1.2,(i+1)*7/12,ivory);
  b.box(0,0,7,73,46,1,ivory);
  b.box(0,0,8,60,32,14.4,'#876346');
  b.box(0,-16.1,8,8,1,12,recess);
  for (const s of sides) {
    for (let i=0;i<10;i++) b.box(-32.4+7.2*i,s*20,8,3.2,3.2,14.4,limestone);
    for (let i=1;i<6;i++) b.box(s*32.4,-20+i*40/6,8,3.2,3.2,14.4,limestone);
  }
  b.box(0,0,22.4,68,43.2,3.1,'#c09762');
  b.box(0,0,25.5,69,44,1.1,ivory);
  b.box(0,0,26.6,64,39,.4,limestone);
}

function izmirClock(b: Builder) {
  b.cylinder(0,0,0,6,6,.7,limestone,8);
  for (let i=0;i<4;i++) {
    const a=i*turn/4, x=3.2*Math.cos(a), y=3.2*Math.sin(a);
    b.cylinder(x,y,.7,1.65,1.65,.9,ivory,8);
    for (const dx of sides) for (const dy of sides) b.cylinder(x+dx,y+dy,1.6,.14,.14,3.4,copper,6);
    b.cylinder(x,y,5,1.9,1.9,.35,limestone,8);
    b.dome(x,y,5.35,1.7,1.6,copper,8,3);
    // Four clocks on the square storey, facing outwards.
    const hand = (u:number,v:number):Point3 => [2*Math.cos(a)-u*Math.sin(a),2*Math.sin(a)+u*Math.cos(a),18.1+v];
    for (let j=0;j<16;j++) {
      const dot = (k:number) => hand(1.15*Math.cos(k*turn/16),1.15*Math.sin(k*turn/16));
      b.triangle(hand(0,0),dot(j),dot(j+1),ivory);
    }
    b.box(2.05*Math.cos(a),2.05*Math.sin(a),18.1,.1,.15,.85,recess,a);
    b.box(2.05*Math.cos(a)-.28*Math.sin(a),2.05*Math.sin(a)+.28*Math.cos(a),18,.1,.7,.18,recess,a);
  }
  b.cylinder(0,0,.7,2.8,2,15.3,limestone,8);
  for (let i=0;i<8;i++) b.cylinder(2.4*Math.cos(i*turn/8),2.4*Math.sin(i*turn/8),6,.22,.18,10,ivory,6);
  for (const z of [6,14.5,15.6,20]) b.cylinder(0,0,z,3,3,.45,ivory,8);
  b.box(0,0,16,3.9,3.9,4,slate);
  b.cylinder(0,0,20.45,1.7,1.7,2.3,limestone,8);
  b.dome(0,0,22.75,1.9,1.65,copper);
  b.cylinder(0,0,24.4,.2,.05,.6,gold,6);
}

function atakule(b: Builder) {
  b.cylinder(0,0,0,9,6,90,ivory,18);
  b.cylinder(0,0,90,6,17,9,limestone,24);
  b.cylinder(0,0,99,17,17,5,glass,24);
  b.cylinder(0,0,104,19,15,3,ivory,24);
  b.dome(0,0,107,15,13,'#5e8fa2',24,7);
  for(const z of [109,113,117]) {
    const r=15.3*Math.sqrt(1-((z-107)/13)**2);
    b.cylinder(0,0,z,r,r,.5,steel,24);
  }
  b.cylinder(0,0,120,.7,.12,5,steel);
}

function selimiye(b: Builder) {
  // Single main dome and four three-balcony minarets. edirne.ktb.gov.tr/TR-76557/selimiye-camii.html
  b.box(0,0,0,63,50,16,limestone);
  b.box(0,0,16,64,51,1,slate);
  b.cylinder(0,0,17,21,17,11,ivory,8,Math.PI/8);
  b.dome(0,0,28,17,15.3,steel,20,6);
  b.cylinder(0,0,43.3,.85,.1,3,gold);
  for (let i=0;i<8;i++) {
    const a=(i+.5)*turn/8, x=19*Math.cos(a), y=19*Math.sin(a);
    b.cylinder(x,y,15,3.6,3,14,limestone,8);
    b.dome(x,y,29,3.2,3.5,slate,8,3);
  }
  for (const s of sides) {
    for (let k=-3;k<=3;k++) b.box(k*6.4,s*25,4,2.4,.3,8,recess);
    for (const t of sides) {
      const x=s*29,y=t*23;
      b.cylinder(x,y,0,3.4,2.1,18,limestone,8);
      b.cylinder(x,y,18,2.1,1.5,42,ivory,10);
      for (const z of [34,42,50]) b.cylinder(x,y,z,1.9,3.25,2.7,limestone,10);
      b.cylinder(x,y,60,2.2,.11,11,slate,10);
    }
  }
}

function marinaBay(b: Builder) {
  // Three curved hotel towers, cantilevered SkyPark and rooftop infinity pool.
  for (const x of [-96,0,96]) {
    b.box(x,12,0,78,22,183,glass);
    for (let j=0;j<18;j++) {
      const edge = (s:number,k:number,rear=0):Point3 => [x+s*39,-18-37*(1-k/18)**2+rear,k*181/18];
      b.quad(edge(-1,j),edge(1,j),edge(1,j+1),edge(-1,j+1),'#638b9b');
      b.quad(edge(1,j,22),edge(-1,j,22),edge(-1,j+1,22),edge(1,j+1,22),glass);
      for (const s of sides) b.quad(edge(s,j),edge(s,j,22),edge(s,j+1,22),edge(s,j+1),ivory);
      b.box(x,edge(0,j)[1],j*181/18,79,1.5,1.4,ivory);
      b.box(x,23,j*10,79,1.5,1.4,ivory);
    }
    for (const s of sides) b.box(x+s*39,12,0,3,23,183,ivory);
  }
  b.box(0,0,181,300,41,10,ivory);
  for (const s of sides) b.cylinder(s*150,0,181,19,20.5,10,ivory,20);
  b.box(-15,0,191,258,37,.9,'#74a17a');
  b.box(0,-12,191.9,153,11,.45,'#33b7c5');
}

function pearlTower(b: Builder) {
  const rose = '#b96179';
  for (let i=0;i<3;i++) {
    const a=i*turn/3;
    b.cylinder(12*Math.cos(a),12*Math.sin(a),0,5,5,269,ivory,10);
    const leg = (r:number,u:number,h:number):Point3 => [r*Math.cos(a)-u*Math.sin(a),r*Math.sin(a)+u*Math.cos(a),h];
    b.quad(leg(51,-7,0),leg(51,7,0),leg(15,7,85),leg(15,-7,85),steel);
  }
  b.cylinder(0,0,270,7,2,198,steel);
  for (const [z,r] of [[93,25],[267,22.5],[350,8]]) {
    b.dome(0,0,z,r,r,rose,20,6);
    b.dome(0,0,z,r,-r,rose,20,6);
    b.cylinder(0,0,z-2,r+1,r+1,4,glass,20);
  }
  for(let i=0;i<5;i++) b.cylinder(0,0,367+i*20,4.8-i*.55,4.4-i*.55,8,'#c75352',8);
}

function templeOfHeaven(b: Builder) {
  // Hall of Prayer for Good Harvests. whc.unesco.org/uploads/nominations/881.pdf
  for (let i=0;i<3;i++) {
    const r=45-i*7,z=6+i*9,w=17-i*3;
    b.cylinder(0,0,i*2,r,r,2,ivory,32);
    b.cylinder(0,0,z,w-2,w-2,6,'#b53729',24);
    b.cylinder(0,0,z+6,w+1,w+1,1,gold,24);
    b.cylinder(0,0,z+7,w+2,w-5,3,'#204d86',24);
  }
  for (let j=0;j<12;j++) {
    const a=turn*j/12;
    b.cylinder(15*Math.cos(a),15*Math.sin(a),6,.5,.5,6,ochre,6);
  }
  for (const s of sides) for (let i=0;i<12;i++) {
    b.box(0,s*(45-i*1.3),0,7,1.6,(i+1)*.51,limestone);
    b.box(s*(45-i*1.3),0,0,7,1.6,(i+1)*.51,limestone,Math.PI/2);
  }
  b.cylinder(0,0,34,6,.9,3,'#204d86',24);
  b.dome(0,0,37,1.2,1.2,gold);
}

function shwedagon(b: Builder) {
  for (let i=0;i<5;i++) b.cylinder(0,0,i*3,38-i*3.5,37-i*3.5,3,i%2?ochre:gold,16);
  b.cylinder(0,0,15,25,18,14,gold,24);
  b.dome(0,0,29,18,20,gold,24,6);
  b.cylinder(0,0,44,13,10,9,ochre,24);
  b.cylinder(0,0,53,10,.4,41,gold,24);
  for (let i=0;i<7;i++) b.cylinder(0,0,53+i*3,11-i*.73,11-i*.73,1,ochre,24);
  b.cylinder(0,0,92,3,.1,7,gold);
  for(let i=0;i<12;i++) {
    const x=32*Math.cos(turn*i/12),y=32*Math.sin(turn*i/12);
    b.cylinder(x,y,3,5.2,4,9,ochre,8);
    b.dome(x,y,12,4,4,gold,8,3);
    b.cylinder(x,y,14,3.4,.1,13,gold,8);
  }
}

function monas(b: Builder) {
  b.box(0,0,0,46,46,8,limestone);
  b.cylinder(0,0,8,22,32,9,ivory,4,Math.PI/4);
  b.box(0,0,17,46,46,2,ivory);
  b.cylinder(0,0,19,8,5,93,ivory,4,Math.PI/4);
  b.cylinder(0,0,112,5,12,5,limestone,4,Math.PI/4);
  b.box(0,0,117,17,17,4,ivory);
  b.dome(0,0,121,4,9,gold);
  b.cylinder(1,0,124,3,0,13,gold);
  b.cylinder(-2,0,124,2.3,0,9,ochre);
}

function obelisk(b: Builder, washington: boolean) {
  const h = washington ? 152 : 61, r = washington ? 11.9 : 4.8, top = washington ? 7.5 : 2.7;
  b.cylinder(0,0,0,r,top,h,ivory,4,Math.PI/4);
  b.cylinder(0,0,h,top,0,washington?17:6.5,limestone,4,Math.PI/4);
  if (washington) b.cylinder(0,0,0,12,10.8,46,'#dacdb6',4,Math.PI/4);
  for (const s of sides) for (const offset of (washington?[-1.8,1.8]:[0])) {
    b.box(offset,s*top*.72,h-3,1.3,.6,1.6,recess);
    b.box(s*top*.72,offset,h-3,.6,1.3,1.6,recess);
  }
}

function tikal(b: Builder) {
  // The Great Jaguar's nine terraces, stairway and high roof comb.
  for(let i=0;i<9;i++) {
    const w=33-i*2.25;
    b.box(0,0,i*3.5,w,w,3,limestone);
    b.box(0,0,i*3.5+3,w+.6,w+.6,.5,ivory);
  }
  for(let i=0;i<28;i++) b.box(-21+i*.5,0,0,4,6,(i+1)*1.125,ivory);
  b.box(0,0,31.5,10,12,7,limestone);
  b.box(-5,0,31.5,.3,3.2,5,recess);
  for(let i=0;i<4;i++) b.box(1,0,38.5+i*2.1,7-i,11-i,2.1,limestone);
}

function hassan(b: Builder) {
  b.box(0,0,0,190,103,45,ivory);
  for(let j=-1;j<=1;j++) {
    const x=j*59;
    for (const s of sides) {
      b.quad([x+s*29.5,-52*s,45],[x+s*29.5,52*s,45],[x,52*s,63],[x,-52*s,63],copper);
      b.triangle([x-29,s*52,45],[x+29,s*52,45],[x,s*52,63],limestone);
      for(let i=-1;i<=1;i++) b.box(x+i*16,s*51.6,7,9,1,25,recess);
    }
  }
  b.box(78,-49,0,26,26,155,limestone);
  for(const s of sides) {
    for (let j=-1;j<=1;j++) {
      b.box(78+j*6,-49+s*13,69,3,1,67,copper);
      b.box(78+s*13,-49+j*6,69,1,3,67,copper);
    }
  }
  b.box(78,-49,139,27,27,9,copper);
  b.box(78,-49,155,29,29,3,ivory);
  b.box(78,-49,158,15,15,21,limestone);
  b.cylinder(78,-49,179,12,0,11,copper,4,Math.PI/4);
  b.cylinder(78,-49,190,.8,.1,10,gold);
}

function djenne(b: Builder) {
  const clay = '#b17549', earth = '#cc9261';
  b.box(0,0,0,77,69,2,earth);
  b.box(0,0,2,65,58,9,clay);
  for (const s of sides) {
    b.box(s*31,0,11,3,58,1.5,earth);
    for(let j=-4;j<=4;j++) {
      b.cylinder(s*32,j*6,1,2.1,1.2,13,earth,6);
      b.cylinder(s*32,j*6,14,1.2,.1,1.8,earth,6);
    }
  }
  for (let i=-2; i<=2; i++) for (let j=-1; j<=1; j++) {
    b.cylinder(i*10,j*13,11,1.75,1.4,1.1,earth,8);
  }
  for (let i=-5;i<=5;i++) {
    b.box(i*6,-29,2,2.5,4,10,earth);
    b.cylinder(i*6,-29,12,1.6,.3,2,earth,6);
  }
  for(const x of [-18,0,18]) {
    b.cylinder(x,-28,2,7,4,14,earth,4,Math.PI/4);
    b.cylinder(x,-28,16,4,.6,4,earth,4,Math.PI/4);
    b.dome(x,-28,20,.6,1,ivory,6,2);
    for (const z of [5,8,11,14]) for(let i=-1;i<=1;i++) b.box(x+2*i,-31,z,.45,7,.5,recess);
  }
}

function belem(b: Builder) {
  b.box(0,-3,0,23,28,7,limestone);
  b.box(0,5,7,15,15,21,ivory);
  for (const z of [8,14,20,27]) b.box(0,5,z,16,16,1,limestone);
  for (const s of sides) for (const t of sides) {
    for (const [x,y,z] of [[s*11,t*13-3,6],[s*7.5,t*7.5+5,26]]) {
      b.cylinder(x,y,z,1.1,1.7,1.6,limestone,8);
      b.cylinder(x,y,z+1.6,1.7,1.7,2,ivory,8);
      b.dome(x,y,z+3.6,1.8,2,limestone,8,3);
    }
    for (let i=-1;i<=1;i++) b.box(7.5*s,5+i*4,16+t*3,1,1.7,3,recess);
  }
  for(let i=-2;i<=2;i++) {
    b.box(i*2.6,-2.6,16,1.5,.4,3,recess);
    b.box(i*4,-17,3,2,.3,1.6,recess);
    b.box(i*3,5-7,28,1.3,1.6,1.7,ivory);
  }
}


// Further city silhouettes. Use local metre dimensions and simple flat shading
// so the same geometry reads at street and district zoom on both renderers.
function girder(b:Builder, a:Point3, c:Point3, radius:number, color:string){
  // Square beam lying in a vertical plane parallel to the front facade.
  const dx=c[0]-a[0], dz=c[2]-a[2], scale=radius/Math.hypot(dx,dz);
  const p=(v:Point3,i:number):Point3=>[v[0]+(i<2?1:-1)*dz*scale,v[1]+(i===0||i===3?1:-1)*radius,v[2]-(i<2?1:-1)*dx*scale];
  for(let i=0;i<4;i++){
    const j=(i+1)%4;
    b.quad(p(a,i),p(c,i),p(c,j),p(a,j),color);
  }
}

function londonEye(b:Builder){
  const white='#ecf4fa';
  for(const sign of sides)girder(b,[sign*25,10,0],[0,2,71],2.9,white);
  const ring=(i:number,y:number):Point3=>[Math.cos(i*turn/64)*60,y,71+Math.sin(i*turn/64)*60];
  for(let i=0;i<64;i++){
    girder(b,ring(i,0),ring(i+1,0),1.65,white);
    if(i%2===0){
      const [x,,z]=ring(i,0);
      girder(b,[0,0,71],[x,0,z],.45,steel);
      b.box(x*1.03,0,z+(z-71)/30-2,5,6,4,glass);
    }
  }
  b.box(0,0,67,9,13,8,white);
}

function towerBridge(b:Builder){
  const blue='#5fa8cf', roof='#304461';
  b.box(0,0,7,244,17,4,steel);
  for(const side of sides) {
    const x=side*41;
    b.box(x,0,0,20,32,9,limestone);
    b.box(x,0,19,16,23,30,ivory);
    for(const z of [21,37,47])b.box(x,0,z,18,25,1.4,limestone);
    b.cylinder(x,0,49,13,1,13,roof,4,turn/8);
    for(const t of sides){
      for(const s of sides){
        b.box(x+t*7,s*10,9,4,5,42,limestone);
        b.cylinder(x+t*7,s*10,51,3,0,14,roof,4,turn/8);
      }
      if(side===1)b.box(0,t*7.5,41,72,4,4,blue);
      for(const z of [26,39])for(const s of sides)b.box(x+s*2.3,t*11.8,z,2,.6,5,recess);
      const cable=(i:number):Point3=>[side*(49+i*8.7),t*8,12+31*((8-i)/8)**2];
      for(let i=0;i<8;i++){
        const p=cable(i);
        girder(b,p,cable(i+1),1.4,blue);
        b.box(p[0],p[1],11,.65,.65,p[2]-11,whiteStone);
      }
    }
  }
}

const whiteStone='#f2eee1';

function empireState(b:Builder){
  for(const [z,width,depth,h] of [[0,128,61,23],[23,105,58,37],[60,88,47,75],[135,68,47,125],[260,53,40,30],[290,38,34,30]]){
    b.box(0,0,z,width,depth,h,limestone);
    b.box(0,0,z+h-2,width+1,depth+1,2,ivory);
    for(const s of sides){
      for(let x=2.5;x<width/2-1;x+=5){
        for(const side of sides)b.box(side*x,s*depth/2,z+2,2,1,h-5,slate);
      }
      for(let y=0;y<depth/2-2;y+=6){
        b.box(s*width/2,y,z+2,1,3,h-5,slate);
        if(y)b.box(s*width/2,-y,z+2,1,3,h-5,slate);
      }
    }
  }
  b.cylinder(0,0,320,17,8,46,steel,12);
  b.cylinder(0,0,366,8,7,15,ivory,12);
  b.cylinder(0,0,381,3,1,62,steel,8);
  b.cylinder(0,0,402,3,3,8,'#ad4e32',8);
}

function gatewayArch(b:Builder){
  // Inverted weighted catenary, tapering triangular section.
  const p=(i:number,j:number):Point3=>{
    const t=i/20-1,r=2.7+6.3*t*t,angle=j*turn/3;
    const normal=Math.atan(2.25*Math.sinh(2.4*t));
    return [88*t+r*Math.cos(angle)*Math.sin(normal),r*Math.sin(angle),
      1+188.3*(1-(Math.cosh(2.4*t)-1)/(Math.cosh(2.4)-1))+r*Math.cos(angle)*Math.cos(normal)];
  };
  for(let i=0;i<40;i++)for(let k=0;k<3;k++)b.quad(p(i,k),p(i+1,k),p(i+1,k+1),p(i,k+1),k===0?'#899db0':'#bac9d4');
}

function triumph(b:Builder){
  for(const s of sides){
    b.box(s*15,0,0,14,22,33,limestone);
    for(const t of sides){
      b.box(s*15,t*10.6,2,11,2,18,ivory);
      b.box(s*15,t*11,21,11,1,9,'#b9ab96');
      b.box(s*15,t*12,2,9,2,3,limestone);
    }
  }
  // The opening is cut out in geometry, with a coffered inner vault.
  const edge=(i:number,t:number):Point3=>[8*Math.cos(i*Math.PI/18),t*11,21+8*Math.sin(i*Math.PI/18)];
  for(let i=0;i<18;i++){
    for(const t of sides){
      const a=edge(i,t),c=edge(i+1,t);
      b.quad(a,c,[c[0],c[1],33],[a[0],a[1],33],limestone);
    }
    b.quad(edge(i,-1),edge(i+1,-1),edge(i+1,1),edge(i,1),i%2?'#aa9575':ivory);
  }
  b.box(0,0,33,45,23,4,ivory);
  b.box(0,0,37,46,24,2,limestone);
  b.box(0,0,39,44,22,10,ivory);
  for(const t of sides)for(let i=-6;i<=6;i++)b.box(i*3.25,t*11,40,2.45,.6,7,limestone);
  b.box(0,0,49,45,23,1.3,limestone);
}

function camlica(b:Builder){
  // A continuous asymmetric envelope wraps the observation decks and antenna.
  const profile=[
    [0,28,0],[13,22,-2],[44,12,-2],[98,11,0],[122,15,3],
    [138,20,5],[154,21,3],[170,19,0],[184,17,-2],[197,13,-3],[211,6,0],
  ];
  const point=(i:number,k:number):Point3=>{
    const [z,r,x]=profile[i];
    return [x+Math.cos(k*turn/24)*r,Math.sin(k*turn/24)*r*.81,z];
  };
  for(let i=0;i<profile.length-1;i++)for(let k=0;k<24;k++){
    const window=i>=5&&i<=7&&k%12>=2&&k%12<10;
    b.quad(point(i,k),point(i,k+1),point(i+1,k+1),point(i+1,k),window?glass:k%4?whiteStone:steel);
  }
  b.cylinder(0,0,211,6,2.5,158,whiteStone,10);
  for(let z=268;z<360;z+=24)b.cylinder(0,0,z,5,4.5,9,'#bd6550',10);
}

function whiteTower(b:Builder){
  b.cylinder(0,0,0,10.85,10.45,26,'#c0a183',26);
  b.cylinder(0,0,24,10.6,11.2,1.5,limestone,26);
  b.cylinder(0,0,26,6.3,6.3,7,limestone,20);
  for(let i=0;i<24;i++){
    const a=i*turn/24;
    b.box(10.3*Math.cos(a),10.3*Math.sin(a),25.4,1.5,1.45,1.75,limestone,a);
    if(i%2===0){
      b.box(6*Math.cos(a),6*Math.sin(a),33,.7,1.2,.9,'#c0a183',a);
      for(let j=0;j<4;j++)b.box(10.6*Math.cos(a),10.6*Math.sin(a),4+j*5,.6,1.1,1.8,recess,a);
    }
  }
}

function pediment(b:Builder,y:number,z:number,width:number,h:number,n:number){
  const half=width/2;
  for(let i=0;i<n;i++) {
    const x=(i/(n-1)-.5)*(width-3);
    b.cylinder(x,y,z,1.1,.95,h,ivory,10);
    b.cylinder(x,y,z+h-1,1.15,1.55,1,whiteStone,10);
  }
  b.box(0,y,z+h,width,6,2,whiteStone);
  const peak=z+h+width*.19;
  for(const t of sides){
    const edge=y+t*3;
    b.triangle([-half,edge,z+h+2],[half,edge,z+h+2],[0,edge,peak],limestone);
    b.quad([t*half,y-3,z+h+2],[t*half,y+3,z+h+2],[0,y+3,peak],[0,y-3,peak],slate);
  }
}

function pantheon(b:Builder){
  b.cylinder(0,7,0,28,28,29,'#b58066',40);
  for(const z of [12,19,28])b.cylinder(0,7,z,28.5,28.5,1,limestone,40);
  // Model the open oculus rather than covering the centre with a sphere.
  const ring=(i:number,k:number):Point3=>{
    const angle=1.39*i/8;
    return [24*Math.cos(angle)*Math.cos(k*turn/32),7+24*Math.cos(angle)*Math.sin(k*turn/32),29+14.5*Math.sin(angle)];
  };
  for(let i=0;i<8;i++)for(let k=0;k<32;k++)b.quad(ring(i,k),ring(i,k+1),ring(i+1,k+1),ring(i+1,k),i<3?limestone:'#bfc1b4');
  b.cylinder(0,7,42.8,4.5,4.5,.2,recess,24);
  b.box(0,-21,0,34,11,22,'#996a56');
  b.box(0,-27,0,7,2,15,recess);
  b.box(0,-30,0,36,22,1,limestone);
  b.box(0,-31,16,34,14,2,slate);
  pediment(b,-37,1,34,15,8);
}

function athenaeum(b:Builder){
  b.cylinder(0,4,0,20,20,23,ivory,32);
  b.cylinder(0,4,22,20.5,21,2,limestone,32);
  b.dome(0,4,24,20,14,'#728890',28,6);
  b.cylinder(0,4,37,2.1,2.1,3,limestone);
  b.dome(0,4,40,2,1.5,slate);
  for(let i=0;i<24;i++){
    const a=i*turn/24;
    b.box(20*Math.cos(a),4+20*Math.sin(a),9,.8,2.4,10,'#677068',a);
  }
  b.box(0,-14,0,32,11,20,limestone);
  for(let i=1;i<=7;i++)b.box(0,-28+i,0,30,1.2,i*.43,ivory);
  pediment(b,-21,3,30,13,6);
}

function pyramidTirana(b:Builder){
  const palette=['#e4a52d','#337e9c','#b34b31','#f9de9c'];
  const point=(i:number,k:number):Point3=>{
    const a=i*turn/20;
    return [Math.cos(a)*(51-41*k),Math.sin(a)*(36-28*k),k*21];
  };
  for(let i=0;i<20;i++){
    const a=i*turn/20;
    b.quad(point(i,0),point(i+1,0),point(i+1,1),point(i,1),i%2?'#50646b':'#d4d9d7');
    for(let j=0;j<18;j++){
      const [x,y,z]=point(i,j/18);
      b.box(x,y,z,3.2,3.1,1.6,whiteStone,a);
    }
    if(i%3===1){
      const [x,y,z]=point(i+.5,.45);
      b.box(x,y,z,8,7,6,palette[i%4],a);
    }
  }
  b.cylinder(0,0,21,11,11,.8,whiteStone,20);
}

function saintSava(b:Builder){
  const green='#4d907c';
  b.box(0,0,0,65,65,25,whiteStone);
  for(let i=0;i<4;i++){
    const a=i*turn/4,x=Math.cos(a),y=Math.sin(a);
    b.cylinder(x*31,y*31,0,14,14,25,whiteStone,16);
    b.dome(x*31,y*31,25,14,12,green,16);
    b.cylinder(x*23,y*23,22,18,18,9,ivory,16);
    b.dome(x*23,y*23,31,18,14,green,16);
    const k=a+Math.PI/4,tx=34*Math.cos(k),ty=34*Math.sin(k);
    b.cylinder(tx,ty,24,7,7,14,whiteStone,12);
    b.dome(tx,ty,38,7,8,green,12);
    for(let j=-2;j<=2;j++)b.box(44*x-3*j*y,44*y+3*j*x,3,3.2,1.75,13,recess,a);
  }
  b.cylinder(0,0,27,20,20,22,whiteStone,32);
  for(let i=0;i<24;i++){
    const a=i*turn/24;
    b.box(Math.cos(a)*20,Math.sin(a)*20,38,.9,2.5,9,slate,a);
  }
  b.dome(0,0,49,20,20,green,24,7);
  b.cylinder(0,0,68,1,1,11,gold,8);
  b.box(0,0,75,7,1,1,gold);
}

function stonehenge(b:Builder){
  const rock='#928a79';
  // Suggest the surviving gaps, scattered slabs and the inner horseshoe.
  const standing=new Set([0,1,2,3,4,5,7,9,10,13,16,17,19,20,22,25,27,28,29]);
  for(const i of standing){
    const a=i*turn/30;
    b.box(Math.sin(a)*15,Math.cos(a)*15,0,2.1,1.25,4.2,rock,-a);
    if([0,1,2,3,16,19,28].includes(i)){
      const t=a+turn/60;
      b.box(Math.sin(t)*15,Math.cos(t)*15,4.2,3.22,1.35,.94,'#b0a595',-t);
    }
  }
  for(const i of [-2,-1,1,2]){
    const a=i*turn/8,h=7-Math.abs(i)*.65;
    for(const s of sides)b.box(8*Math.sin(a)+s*1.35*Math.cos(a),8*Math.cos(a)-s*1.35*Math.sin(a),0,2.2,1.55,h,rock,-a);
    b.box(8*Math.sin(a),8*Math.cos(a),h,5,1.6,1,limestone,-a);
  }
  b.box(1,8,0,2.4,1.8,7.1,rock);
  b.box(-2,3,0,1.8,7,1.1,rock,-.3);
}

export const additionalModels: Readonly<Record<string,(b: LandmarkBuilder)=>void>> = {
  q160659: londonEye, q83125: towerBridge, q9188: empireState, q2027162: gatewayArch,
  q64436: triumph, q28657490: camlica, q550576: whiteTower, q99309: pantheon,
  q755457: athenaeum, q177335: pyramidTirana, q330385: saintSava, q39671: stonehenge,
  q615404: anitkabir, q3696052: izmirClock, q753230: atakule, q184534: selimiye,
  q548679: marinaBay, q223207: pearlTower, q125445: templeOfHeaven, q464535: shwedagon,
  q145151: monas, q2185890: tikal, q41346: hassan, q683632: djenne, q215003: belem,
  q831389: b => obelisk(b,false), q178114: b => obelisk(b,true),
};
