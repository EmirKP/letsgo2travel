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

export const additionalModels: Readonly<Record<string,(b: LandmarkBuilder)=>void>> = {
  q615404: anitkabir, q3696052: izmirClock, q753230: atakule, q184534: selimiye,
  q548679: marinaBay, q223207: pearlTower, q125445: templeOfHeaven, q464535: shwedagon,
  q145151: monas, q2185890: tikal, q41346: hassan, q683632: djenne, q215003: belem,
  q831389: b => obelisk(b,false), q178114: b => obelisk(b,true),
};
