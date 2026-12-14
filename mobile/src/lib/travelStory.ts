import world from '../data/worldMapPaths.json';
import { ALPHA3_TO_GEO_ID } from '../data/countryCodes';
import { isNativePlatform, plugin } from './capacitor';
import type { StorySource } from './travelMemories';
import { passportSummary } from './memoryPassport';
import type { AppLocale } from './locale';

const palettes={
  sky:{sky:['#092451','#1354ce','#289def','#062458'],ink:'#0a2657',gold:'#ffde37',light:'#cfecff',
    ridge:['#73c7ff','#2689da','#0a3579'],ocean:'#246bca',land:'#c3deff'},
  dusk:{sky:['#401d53','#913b65','#ff9364','#431c4b'],ink:'#341939',gold:'#ffde86',light:'#ffe6cc',
    ridge:['#ffb47c','#b95060','#722c55'],ocean:'#913b65',land:'#82445e'},
  night:{sky:['#030f24','#052d51','#007c90','#061f40'],ink:'#061c32',gold:'#75ffdf',light:'#c9fcff',
    ridge:['#218ca2','#165971','#093458'],ocean:'#007282',land:'#093552'},
};
export type StoryTheme=keyof typeof palettes;

// The renderer accepts only aggregate counts or public country codes. No
// user-provided text, GPS trail, booking detail, trip date or external photo.
export function drawStory(canvas:HTMLCanvasElement,source:StorySource,locale:AppLocale,theme:StoryTheme='sky') {
  canvas.width=1080;
  canvas.height=1920;
  const c=canvas.getContext('2d');
  if(!c)throw Error('canvas-unavailable');
  const t=(tr:string,en:string,sq:string,ro:string)=>({tr,en,sq,ro})[locale];
  const colors=palettes[theme],{ink,gold,light}=colors,cream='#fffdf3';
  function type(text:string,x:number,y:number,size:number,color=cream,weight=780,max=946){
    c!.fillStyle=color;c!.textAlign='center';c!.textBaseline='middle';
    c!.font=weight+' '+size+'px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
    c!.fillText(text,x,y,max);
  }
  function disc(x:number,y:number,r:number,color:string){
    c!.fillStyle=color;c!.beginPath();c!.arc(x,y,r,0,Math.PI*2);c!.fill();
  }
  function shape(d:string,color:string){c!.fillStyle=color;c!.fill(new Path2D(d));}
  function path(d:string,color:string,width:number,dashes:number[]=[]){
    c!.save();c!.lineCap='round';c!.lineWidth=width;c!.strokeStyle=color;c!.setLineDash(dashes);
    c!.stroke(new Path2D(d));c!.restore();
  }
  const sky=c.createLinearGradient(110,0,260,1930);
  colors.sky.forEach((color,i)=>sky.addColorStop([0,.38,.68,1][i],color));
  c.fillStyle=sky;c.fillRect(0,0,1080,1920);
  if(theme==='dusk'){
    for(let i=0;i<5;i++)path('M-40 '+(610+i*43)+' Q360 '+(455+i*40)+' 1150 '+(603+i*32),'#fff1be12',21);
  }else{
    for(let i=0;i<(theme==='night'?140:72);i++)disc((i*137+55)%1080,(i*71+19)%1010,1.5+i%3,'#ffffff55');
  }
  const stats=source.kind==='year'?source.stats:null;
  type(stats?t('SEYAHAT YILIM','MY YEAR IN TRAVEL','VITI IM NË UDHËTIM','ANUL MEU ÎN CĂLĂTORII'):
    t('DÜNYA HARİTAM','MY WORLD MAP','HARTA IME E BOTËS','HARTA LUMII MELE'),540,271,43,light,760,855);
  if(stats){
    type(String(stats.year),540,485,306,cream,900);
    if(theme==='night'){
      shape('M935 732 A137 137 0 1 0 1054 891 A136 136 0 0 1 935 732',cream);
    }else{
      disc(771,920,224,'#ffdf5655');disc(771,920,202,theme==='dusk'?'#fff0cb':'#ffe680');
    }
    shape('M0 1116 L0 895 110 825 260 912 414 762 619 952 780 856 964 990 1080 930 V1490 H0 Z',colors.ridge[0]);
    shape('M0 1040 L170 938 270 997 442 885 584 970 820 1090 1080 903 V1420 H0 Z',colors.ridge[1]);
    shape('M0 986 Q158 940 444 1100 T1080 1010 V1920 H0 Z',colors.ridge[2]);
    shape('M0 1150 Q341 1310 661 1130 T1080 1103 V1920 H0 Z',ink);
    path('M0 807 Q160 676 316 805 C556 1002 622 597 837 714','#fffdee',8,[13,24]);
    disc(113,742,17,cream);disc(113,742,9,ink);disc(310,800,17,cream);disc(310,800,9,ink);
    c.save();c.translate(851,712);c.rotate(.34);
    shape('M-60 -7 L-26 -10 -59 -79 -42 -79 20 -12 57 -10 Q93 0 57 10 L20 12 -42 79 -59 79 -26 10 -60 7 -82 28 -91 28 -79 0 -91 -28 -82 -28 Z',gold);
    c.restore();
    const cards:[number,string][]=[
      [stats.trips,t('Seyahat','Trips','Udhëtime','Călătorii')],
      [stats.days,t('Gezi günü','Travel days','Ditë udhëtimi','Zile de călătorie')],
      [stats.stops,t('Durak','Stops','Ndalesa','Opriri')],
      [stats.stamps,t('Şehir damgası','City stamps','Vula qytetesh','Ștampile de oraș')],
      [stats.entries,t('Günlük kaydı','Journal entries','Shënime ditari','Însemnări')],
      [stats.finished??0,t('Bitirilen rota','Finished routes','Rrugë të mbaruara','Trasee încheiate')],
    ];
    const visible=cards.filter(([n])=>n>0);
    const row=(start:number,count:number,y:number)=>{
      for(let i=0;i<count;i++){
        const [n,label]=visible[start+i];
        const width=926/count,x=77+width*(i+.5);
        type(String(n),x,y,116,gold,840,width-10);type(label,x,y+92,42,cream,670,width-12);
      }
    };
    const n=visible.length;
    if(n<=3)row(0,n,1368);
    else {
      const columns=n===6?3:2;
      row(0,columns,1247);
      path('M123 1415H957','#b7eaff55',3);
      row(columns,n-columns,1510);
    }
  }else if(source.kind==='world'){
    const passport=passportSummary(source.codes);
    const visited=new Set(passport.codes);
    const ids=new Set([...visited].map(code=>ALPHA3_TO_GEO_ID[code]));
    type(String(visited.size),540,492,296,gold,895);
    type(t('ülke ve bölge','countries and territories','vende dhe territore','țări și teritorii'),540,673,62);
    const percent=passport.ratio.toLocaleString(locale,{style:'percent',maximumFractionDigits:1});
    type(percent+'  ·  '+visited.size+' / '+passport.total,540,764,51,light);
    c.save();c.translate(36,866);c.scale(1.26,1.26);
    for(const item of world){
      const highlighted=item.id==='000'?item.name==='Kosovo'&&visited.has('XKK'):ids.has(item.id);
      shape(item.d,highlighted?gold:colors.land);
      path(item.d,colors.ocean,1.4);
    }
    c.restore();
    path('M-20 1475 C180 1620 435 1306 628 1468 S1000 1618 1100 1480','#e1f6ff99',7,[12,22]);
    disc(623,1464,20,cream);disc(623,1464,12,ink);
  }
  type('LetsGo2Travel',540,1710,52,cream,840);
}

export async function shareStory(url:string){
  const prefix='data:image/png;base64,';
  if(!url.startsWith(prefix)||url.length>4194304)throw Error('invalid-story');
  const encoded=url.slice(prefix.length);
  // PNG signature + IHDR through width and height, as checked by both native bridges.
  if(!encoded.startsWith('iVBORw0KGgoAAAANSUhEUgAABDgAAAeA'))throw Error('invalid-story');
  if(isNativePlatform()&&plugin('JourneyMovie')?.shareStory){
    await plugin('JourneyMovie')!.shareStory({base64:encoded});return;
  }
  const file=new File([Uint8Array.from(atob(encoded),char=>char.charCodeAt(0))],'LetsGo2Travel.png',{type:'image/png'});
  if(navigator.canShare?.({files:[file]})&&navigator.share){await navigator.share({files:[file]});return;}
  if(isNativePlatform())throw Error('share-unavailable');
  const href=URL.createObjectURL(file);
  const a=document.createElement('a');a.href=href;a.download=file.name;a.click();
  window.setTimeout(()=>URL.revokeObjectURL(href),2000);
}
