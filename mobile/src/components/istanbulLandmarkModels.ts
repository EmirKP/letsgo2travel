import type { LandmarkBuilder } from './landmarkMesh';

type Point = [number, number, number];
const stone = '#dbc9aa', marble = '#f4e7ce', ashlar = '#b29d7e', shadow = '#514b44';
const lead = '#75818a', zinc = '#97a6ac', slate = '#485969', brass = '#efb64a', glass = '#284458';
const sides = [-1, 1];

// Original map-scale studies. Local Y runs towards the rear of each building.
// The origin is the dome axis, the tower axis, or the centre of the palace court.
function site(b: LandmarkBuilder, angle: number) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const point = (x: number, y: number, z: number): Point => [x*c - y*s, x*s + y*c, z];
  const box = (x: number, y: number, z: number, w: number, d: number, h: number, tint: string, yaw = 0) =>
    b.box(...point(x,y,z), w,d,h,tint,angle + yaw);
  const drum = (x: number, y: number, z: number, r: number, top: number, h: number, tint: string, n = 10) =>
    b.cylinder(...point(x,y,z),r,top,h,tint,n,angle);
  const dome = (x: number, y: number, z: number, r: number, h: number, tint = lead, n = 8, rings = 2) =>
    b.dome(...point(x,y,z),r,h,tint,n,rings);
  // A recessed-looking arched opening with a single face, looking out along -Y.
  function opening(x: number, y: number, z: number, width: number, height: number, yaw = 0, tint = glass) {
    const dx = Math.cos(yaw)*width/2, dy = Math.sin(yaw)*width/2, lintel = z + height*.78;
    const a = point(x-dx,y-dy,z), r = point(x+dx,y+dy,z);
    const t = point(x+dx,y+dy,lintel), u = point(x-dx,y-dy,lintel);
    b.triangle(a,r,t,tint);
    b.triangle(a,t,u,tint);
    b.triangle(u,t,point(x,y,z+height),tint);
  }
  function windows(x: number, y: number, z: number, r: number, count: number, w: number, h: number) {
    for (let k = 0; k < count; k++) {
      const yaw = k*2*Math.PI/count;
      opening(x + Math.sin(yaw)*r, y - Math.cos(yaw)*r, z,w,h,yaw);
    }
  }
  // A four-sided hip roof, including square spires when the ridge is reduced to zero.
  function roof(x: number, y: number, z: number, w: number, d: number, h: number, tint: string) {
    const a = point(x-w/2,y-d/2,z), r = point(x+w/2,y-d/2,z);
    const t = point(x+w/2,y+d/2,z), u = point(x-w/2,y+d/2,z);
    const dx = Math.max(0,(w-d)/2), dy = Math.max(0,(d-w)/2);
    const p = point(x-dx,y-dy,z+h), q = point(x+dx,y+dy,z+h);
    b.triangle(a,r,p,tint);
    b.triangle(r,t,q,tint);
    b.triangle(t,u,q,tint);
    b.triangle(u,a,p,tint);
    if (w > d) {
      b.triangle(r,q,p,tint);
      b.triangle(u,p,q,tint);
    } else if (d > w) {
      b.triangle(p,r,q,tint);
      b.triangle(u,p,q,tint);
    }
  }
  return { box, drum, dome, opening, windows, roof, point };
}

type Site = ReturnType<typeof site>;

function minaret({drum}: Site, x: number, y: number, h: number, balconies: number, tint = stone) {
  const r = balconies === 1 ? 2.8 : 2;
  drum(x,y,0,r*1.52,r*1.35,h*.22,tint,8);
  drum(x,y,h*.22,r*1.35,r*.98,h*.055,tint,8);
  drum(x,y,h*.275,r,r*.72,h*.51,tint,8);
  for (let i = 0; i < balconies; i++) {
    const z = h*(.67-.105*i);
    drum(x,y,z,r*.85,r*1.42,2,ashlar,8);
    drum(x,y,z+2,r*1.42,r*1.42,1.1,marble,8);
  }
  drum(x,y,h*.785,r*.91,.18,h*.19,slate,8);
  drum(x,y,h*.975,.45,.1,h*.025,brass,6);
}

function court({box, dome, opening, drum}: Site, end: number) {
  const d = end-30;
  box(0,30+d/2,0,70,d,1.4,'#ddceb9');
  for (const sign of sides) {
    box(31*sign,30+d/2,1.4,8,d,8.1,stone);
    for (let i = 1; i <= 6; i++) {
      const y = 30+i*d/7;
      dome(31*sign,y,9.5,4,3);
      opening(26.96*sign,y,1.4,5.1,7,-sign*Math.PI/2,shadow);
    }
  }
  box(0,end,0,70,8,9.7,stone);
  for (let i = -3; i <= 3; i++) {
    dome(i*8,end,9.7,4,3);
    opening(i*8,end-4.06,1.4,5.1,7,0,shadow);
  }
  box(0,end,0,10,10,13,marble);
  opening(0,end+5.06,1,6,10,Math.PI,shadow);
  drum(0,30+d/2,1.4,3,3,4,marble,6);
  drum(0,30+d/2,5.4,4.7,.4,3,lead,6);
}

// The Sultan Ahmed mosque has six pencil minarets and a four-way cascade of
// domes. Süleymaniye has two axial half-domes and two lines of smaller domes.
// https://www.ktb.gov.tr/EN-113785/sultanahmet-blue-mosque.html
// https://explore.museumwnf.org/themes/t-1/c-tr/l-223/m-1166/lan-en
function imperialMosque(b: LandmarkBuilder, blue: boolean) {
  const m = site(b,blue ? .82 : .75);
  const { box, drum, dome, opening, windows } = m;
  const end = blue ? 91 : 85;
  const metal = blue ? '#657e91' : lead;
  const base = blue ? 32 : 40, radius = blue ? 12 : 14;
  box(0,0,0,72,66,2,ashlar);
  box(0,0,2,65,60,14,stone);
  box(0,0,16,66,61,1,metal);
  box(0,0,17,55,54,4,marble);
  box(0,0,21,56,55,1,metal);
  court(m,end);
  for (const sign of sides) {
    minaret(m,sign*34,end,56,2);
    minaret(m,sign*34,30,blue ? 65 : 76,3);
    if (blue) minaret(m,sign*34,-30,65,3);
    for (let i = -3; i <= 3; i++) {
      opening(32.58*sign,i*7.2,5,3.4,8,sign*Math.PI/2);
      opening(i*7.2,30.08*sign,5,3.4,8,sign > 0 ? Math.PI : 0);
    }
    for (let i = -2; i <= 2; i++) {
      box(sign*31,i*11,1.5,5,2.8,16,marble);
      dome(sign*31,i*11,17.5,2.6,2,metal);
    }
    for (const y of sides) {
      drum(sign*14,y*14,22,4,3.6,base-24,stone,8);
      dome(sign*14,y*14,base-2,3.9,3.6,zinc);
      if (blue) dome(sign*20,y*20,22,7.3,5.7,metal);
    }
    if (blue) {
      dome(sign*15,0,22,13,10,metal,12,4);
    } else {
      for (let k = -2; k <= 2; k++) dome(sign*22,k*10.5,22,5.2,k % 2 ? 4 : 7,metal);
      box(sign*15,0,22,4,28,12,stone);
      for (let i = -2; i <= 2; i++) opening(sign*17.08,i*4.8,23,3,9,sign*Math.PI/2);
    }
    dome(0,sign*15,22,13,blue ? 10 : 14,metal,12,4);
  }
  drum(0,0,22,radius+2,radius+1,base-22,stone,16);
  windows(0,0,base-4,radius+1.45,16,2.1,3.4);
  dome(0,0,base,radius+1,blue ? 11 : 13,metal,16,5);
  drum(0,0,blue ? 43 : 53,.95,.18,3.6,brass,8);
}

// Hagia Sophia's large low dome, four piers, buttresses and unequal minarets.
// https://www.ktb.gov.tr/genel/SanalMuzeler/ayasofya/bilgi.htm
function hagiaSophia(b: LandmarkBuilder) {
  const m = site(b,.99);
  const { box, drum, dome, roof, opening, windows } = m;
  const plaster = '#d78c6f', ochre = '#c6754e', trim = '#efb98c';
  box(0,0,0,69,86,3,ashlar);
  box(0,0,3,64,78,16,plaster);
  box(0,0,19,65,79,1,lead);
  box(0,0,20,42,67,10,trim);
  box(0,0,30,43,68,1,lead);
  for (const sign of sides) {
    for (let i = -2; i <= 2; i++) {
      box(sign*31,i*14,1,11,6,20,ochre);
      roof(sign*31,i*14,21,11.6,6.6,3,lead);
      opening(sign*36.56,i*14,8,2.6,6,sign*Math.PI/2,shadow);
    }
    for (const y of sides) {
      box(sign*17,y*17,20,10,9,21,plaster);
      roof(sign*17,y*17,41,10.6,9.6,4,lead);
      dome(sign*14,y*29,26,8.7,8,lead,10,3);
      minaret(m,sign*34,y*42,y > 0 ? 64 : 61,1,sign === 1 && y === -1 ? ochre : stone);
    }
    box(sign*18,0,31,4,27,7,plaster);
    for (let i = -2; i <= 2; i++) opening(sign*20.1,i*4.8,31,3,6,sign*Math.PI/2);
    dome(0,sign*19,30,16,12,lead,14,4);
    for (let i = -3; i <= 3; i++) opening(i*7,sign*39.08,6,3.5,10,sign > 0 ? Math.PI : 0);
  }
  box(0,43,0,58,10,12,ochre);
  roof(0,43,12,59,11,4,lead);
  drum(0,0,30,19,17,14,trim,20);
  windows(0,0,39,17.8,20,2.7,4.5);
  drum(0,0,44,17.7,17.7,1,lead,20);
  dome(0,0,45,17,10,zinc,20,6);
  drum(0,0,55,1,.2,3,brass,8);
}

// Topkapı's second courtyard, viewed through the twin turrets of Bâbüsselâm.
// https://www.millisaraylar.gov.tr/Lokasyon/2/Topkapi-Sarayi
function topkapi(b: LandmarkBuilder) {
  const { box, roof, drum, opening, windows, dome } = site(b,-.49);
  const verdigris = '#487c78';
  box(0,0,0,118,164,1.8,'#7a9166');
  box(0,-1,1.8,10,152,.45,stone);
  for (const sign of sides) {
    box(sign*23,-22,1.8,5,118,.35,'#cbb791',-sign*.4);
    // The two green courts beside the ceremonial path are lined with cypresses.
    for (const [x,y,h] of [[27,-46,12],[31,-32,14],[12,-19,13],[13,-2,15],[13,18,11],[14,40,14]]) {
      drum(sign*x,y,1.8,.7,.7,2.8,'#695b40',6);
      drum(sign*x,y,4,2.8,3.2,h*.4,'#294e3b',7);
      drum(sign*x,y,4+h*.4,3.2,.25,h*.6,'#436448',7);
    }
    // Garden walls, colonnades and the domed kitchens across from the council.
    box(sign*51,2,0,17,149,10,stone);
    box(sign*51,2,10,19,149,1.1,lead);
    for (let i = -4; i <= 4; i++) {
      const y = i*15.5;
      opening(sign*42.42,y,2,10,7,-sign*Math.PI/2,shadow);
      dome(sign*51,y,11.1,7.7,6.7,lead,10,3);
      if (sign === 1) {
        drum(53,y,15,2.7,1.35,7,ashlar,6);
        drum(53,y,22,1.7,1.7,1.3,lead,6);
      }
    }
    box(sign*35,-73,0,51,8,11,stone);
    roof(sign*35,-73,11,52,9,3,lead);
    for (let i = 0; i < 6; i++) opening(sign*(19+i*6.8),-77.1,5,2,3.8);
    const x = sign*11.5;
    drum(x,-76,0,6.7,6,18.5,stone,8);
    drum(x,-76,18.5,6.7,6.7,1.1,ashlar,8);
    drum(x,-76,19.6,6.6,6.6,3.8,marble,8);
    windows(x,-76,20,6.64,8,1.2,2.8);
    drum(x,-76,23.4,7.3,.3,12,slate,8);
    drum(x,-76,35.4,.65,.1,2,brass,6);
  }
  box(0,-74,0,21,9,15,marble);
  box(0,-74,14.6,22,10,1.2,lead);
  opening(0,-78.6,.5,8,11.7,0,'#392d26');
  box(0,-78.7,12,6,.35,1.6,verdigris);
  // Gate of Felicity with projecting eaves.
  box(0,70,0,88,15,12,marble);
  roof(0,70,12,89,17,4,lead);
  box(0,63,0,22,12,13.5,stone);
  opening(0,56.9,2,9,10,0,shadow);
  box(0,63,13.5,31,20,1.4,verdigris);
  dome(0,63,14.9,9.7,7,lead,12,3);
  for (const sign of sides) box(sign*12,55,2,1.4,1.4,11.5,marble);
  // Kubbealtı with its three domes and the Tower of Justice behind it.
  box(-36,29,1,20,46,13,marble);
  box(-36,29,14,23,48,1.5,verdigris);
  for (const y of [14,29,44]) {
    dome(-36,y,15.5,7.5,7,zinc,10,3);
    opening(-25.9,y,2,9,10,Math.PI/2);
    drum(-36,y,22.5,.9,.2,2,brass,6);
  }
  box(-51,37,9,12,12,20,ashlar);
  box(-51,37,29,14,14,10,marble);
  for (let i = -1; i <= 1; i++) {
    opening(-51+i*4,29.94,30,2.5,8);
    opening(-43.94,37+i*4,30,2.5,8,Math.PI/2);
  }
  box(-51,37,39,16,16,1.2,ashlar);
  roof(-51,37,40.2,16,16,8,slate);
  drum(-51,37,48.2,.8,.1,2,brass,6);
}

// The Bosphorus front of Dolmabahçe, centred on the tall ceremonial hall.
// https://www.ktb.gov.tr/EN-113763/dolmabahce-palace.html
function dolmabahce(b: LandmarkBuilder) {
  const { box, roof, opening, point } = site(b,.36);
  function pavilion(x: number, w: number, d: number, h: number, n: number, projection = 0) {
    const front = -d/2-projection;
    box(x,-projection,1.4,w,d,h,stone);
    box(x,-projection,h+1.4,w+1.7,d+1.7,1.2,marble);
    box(x,-projection,h*.45,w+.9,d+.9,1.2,marble);
    roof(x,-projection,h+2.6,w,d,h*.16,lead);
    const spacing = w/n;
    for (let i = 0; i < n; i++) {
      const x0 = x - w/2 + (i+.5)*spacing;
      opening(x0,front-.1,3,spacing*.53,h*.26);
      opening(x0,front-.1,h*.47+1,spacing*.48,h*.4);
      box(x0-spacing*.44,front,h*.45,1.2,1.4,h*.55+1.4,marble);
    }
    if (!projection) return;
    const y = front-.9, z = h+2.6;
    b.triangle(point(x-w/2,y,z),point(x+w/2,y,z),point(x,y,z+5.8),marble);
    b.triangle(point(x-w*.35,y-.06,z+.7),point(x+w*.35,y-.06,z+.7),point(x,y-.06,z+4.8),stone);
    box(x,front-2,1.4,w*.78,6,1.5,marble);
  }
  box(0,-1,0,286,74,1.5,'#b5a78d');
  box(0,-37,1.5,286,2,1.1,marble);
  for (const sign of sides) {
    pavilion(sign*77,106,37,16,20);
    pavilion(sign*69,24,44,19,5,1);
    pavilion(sign*122,34,51,21,7,1.2);
    for (let i = 1; i <= 11; i++) box(sign*i*12,-37,2.6,1.3,1.6,2.2,marble);
  }
  pavilion(0,52,53,30,11,2);
}

// https://muze.gov.tr/s3/MysFileLibrary/6c1a430e-5fee-4d05-b6e3-7969e1ecc919.pdf
function galata(b: LandmarkBuilder) {
  const { drum, windows } = site(b,0);
  drum(0,0,0,8.7,8.4,3.5,ashlar,24);
  drum(0,0,3.5,8.4,8.4,29,'#c8ad86',24);
  for (const z of [8,15,22,29]) {
    drum(0,0,z-1,8.48,8.48,.38,ashlar,24);
    windows(0,0,z,8.43,12,1.4,z === 29 ? 2.9 : 2.2);
  }
  drum(0,0,32.5,8.4,9.3,2,ashlar,24);
  drum(0,0,34.5,9.3,9.3,5.5,stone,24);
  windows(0,0,34.9,9.34,16,2.1,4.5);
  drum(0,0,40,9.3,10.5,1.7,ashlar,24);
  drum(0,0,41.7,10.5,10.5,.8,marble,24);
  drum(0,0,42.5,10.4,10.4,.9,slate,24);
  drum(0,0,43.4,8.7,8.7,5,stone,24);
  windows(0,0,43.6,8.73,16,2.3,4.5);
  drum(0,0,48.4,10,9.8,1,slate,24);
  drum(0,0,49.4,9.8,.4,12.1,'#4c6872',24);
  drum(0,0,61.5,.5,.15,1.1,brass,8);
}

// https://kizkulesi.gov.tr/
function maidenTower(b: LandmarkBuilder) {
  const { box, roof, drum, dome, opening, point } = site(b,.25);
  box(0,7,0,35,29,1.3,'#888780');
  box(0,7,1.3,31,25,.7,stone);
  box(0,9,2,24,15,5.5,ashlar);
  roof(0,9,7.5,25,16,3.3,'#a25f43');
  for (let i = -3; i <= 3; i++) opening(i*3.2,1.42,3,1.5,2.8);
  box(0,0,2,8,8,11,stone);
  box(0,0,13,9.1,9.1,.65,marble);
  box(0,0,13.65,7.2,7.2,4.2,marble);
  for (let i = 0; i < 4; i++) {
    const yaw = i*Math.PI/2;
    for (let j = -1; j <= 1; j++) {
      const x = 3.64*Math.sin(yaw) + j*2*Math.cos(yaw);
      const y = -3.64*Math.cos(yaw) + j*2*Math.sin(yaw);
      opening(x,y,14.1,1.4,2.9,yaw);
    }
    opening(4.04*Math.sin(yaw),-4.04*Math.cos(yaw),8.2,1.7,2.8,yaw);
  }
  box(0,0,17.85,9.4,9.4,.6,slate);
  drum(0,0,18.45,5,3.2,1.25,lead,8);
  drum(0,0,19.7,3.2,3.2,1.8,marble,8);
  dome(0,0,21.5,3.45,2.9,slate,12,4);
  drum(0,0,24.4,.6,.16,1.7,brass,8);
  drum(0,0,26.1,.14,.1,4.9,marble,6);
  const cloth = (x: number, z: number, offset = 0) => point(x,x/15+offset,29.5+z-x/9);
  b.quad(cloth(0,-1.5),cloth(4.5,-1.5),cloth(4.5,1.5),cloth(0,1.5),'#e30a17');
  // Cut the crescent out of the circular segment so both sides remain legible.
  for (const sign of sides) {
    const mark = (x: number, z: number) => cloth(x,z,sign*.025);
    const arc = (i: number, r: number, cx: number, start: number) => {
      const t = start + i*(Math.PI-start)/8;
      return mark(cx+r*Math.cos(t),r*Math.sin(t));
    };
    const outer = (i: number) => arc(i,.75,1.5,Math.acos(.845));
    const inner = (i: number) => arc(i,.6,1.6875,Math.acos(.74375));
    for (let i = 0; i < 16; i++) b.quad(outer(i),outer(i+1),inner(i+1),inner(i),'#ffffff');
    const star = (i: number) => {
      const r = i % 2 ? .143 : .375, t = i*Math.PI/5;
      return mark(2.44-r*Math.cos(t),r*Math.sin(t));
    };
    for (let i = 0; i < 10; i++) b.triangle(mark(2.44,0),star(i),star(i+1),'#ffffff');
  }
}

export function buildIstanbulLandmark(kind: string, b: LandmarkBuilder): boolean {
  switch (kind) {
    case 'sultanahmet': imperialMosque(b,true); break;
    case 'suleymaniye': imperialMosque(b,false); break;
    case 'ayasofya': hagiaSophia(b); break;
    case 'topkapi': topkapi(b); break;
    case 'dolmabahce': dolmabahce(b); break;
    case 'galata': galata(b); break;
    case 'kizkulesi': maidenTower(b); break;
    default: return false;
  }
  return true;
}
