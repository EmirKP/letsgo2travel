import { isNativePlatform, plugin } from './capacitor';
import { landmarkMesh, nearbyLandmarks } from '../components/journeyLandmarks';

type Point={ latitude:number; longitude:number };
export type TravelFilm={
  city:string; dayLabel:string; stopLabel:string; stopNames:string[];
  title:string; center:Point; locale:string;
};
const W=720,H=1280, FPS=24;
const ink='#09254d', gold='#ffda24';
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
const ease=(x:number)=>clamp(x)**2*(3-2*clamp(x));
const mediaTypes=['video/mp4;codecs=avc1.42E01F','video/mp4','video/webm;codecs=vp8','video/webm'];

export function filmCodec(){
  if(typeof MediaRecorder==='undefined'||typeof HTMLCanvasElement==='undefined'||!HTMLCanvasElement.prototype.captureStream)return;
  return mediaTypes.find(type=>MediaRecorder.isTypeSupported(type));
}
export function filmChapters(names:string[]){
  // Keep a long day readable by showing highlights at even intervals, including
  // the very first and last stop. The total count is always the actual count.
  return Array.from({length:Math.min(8,names.length)},(_,i)=>{
    const index=names.length<=8?i:Math.round(i*(names.length-1)/7);
    return {order:index+1,name:names[index]};
  });
}

type Context=CanvasRenderingContext2D;
function label(c:Context,text:string,x:number,y:number,px:number,width:number,weight=750){
  c.font=weight+' '+px+'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  c.fillText(text,x,y,width);
}
function title(c:Context,text:string,y:number,size:number,maxWidth:number){
  const clean=text.replace(/\s+/g,' ').trim();
  c.font='800 '+size+'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  if(c.measureText(clean).width<=maxWidth)return label(c,clean,W/2,y,size,maxWidth,800);
  const words=clean.split(' ');
  const split=words.reduce((best,_,i)=>i>0&&Math.abs(words.slice(0,i).join(' ').length-clean.length/2)
    <Math.abs(words.slice(0,best).join(' ').length-clean.length/2)?i:best,1);
  if(words.length<2)return label(c,clean,W/2,y,size,maxWidth,800);
  label(c,words.slice(0,split).join(' '),W/2,y-size*.45,size*.84,maxWidth,800);
  label(c,words.slice(split).join(' '),W/2,y+size*.46,size*.84,maxWidth,800);
}

// Project our own nearby miniature once, then animate it as a cut-paper layer.
// No remote tiles or private camera photos are ever read by the encoder.
function landmarkPlate(model:string){
  const mesh=landmarkMesh(model);
  if(!mesh)return;
  const canvas=document.createElement('canvas');canvas.width=900;canvas.height=670;
  const c=canvas.getContext('2d');
  if(!c)return;
  const bytes=mesh.bytes, data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const faces:{p:number[];color:string;z:number}[]=[];
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(let i=0;i+47<bytes.byteLength;i+=48){
    const p:number[]=[];
    let z=0;
    for(let j=i;j<i+48;j+=16){
      const x=data.getFloat32(j,true),y=data.getFloat32(j+4,true),h=data.getFloat32(j+8,true);
      const depth=y*.91-x*.42;
      const u=x*.91+y*.42, v=-h*.97-depth*.24;
      z+=depth*.97-h*.24;
      p.push(u,v);
      left=Math.min(left,u);right=Math.max(right,u);top=Math.min(top,v);bottom=Math.max(bottom,v);
    }
    faces.push({p,z,color:'rgb('+bytes[i+12]+','+bytes[i+13]+','+bytes[i+14]+')'});
  }
  const scale=Math.min(892/(right-left),662/(bottom-top));
  if(!Number.isFinite(scale)||scale<=0)return;
  c.translate(450-(left+right)*.5*scale,665-bottom*scale);
  c.scale(scale,scale); c.lineWidth=.85/scale;c.lineJoin='round';
  for(const {p,color} of faces.sort((a,b)=>b.z-a.z)){
    c.fillStyle=c.strokeStyle=color;
    c.beginPath();c.moveTo(p[0],p[1]);c.lineTo(p[2],p[3]);c.lineTo(p[4],p[5]);c.closePath();c.fill();c.stroke();
  }
  return canvas;
}

function paintFilm(canvas:HTMLCanvasElement,data:TravelFilm){
  canvas.width=W;canvas.height=H;
  const c=canvas.getContext('2d',{alpha:false});
  if(!c)throw Error('missing-canvas');
  const stops=filmChapters(data.stopNames);
  const candidates=nearbyLandmarks(data.center,data.locale).filter(m=>m.model&&Math.hypot(
    (m.latitude-data.center.latitude)*111,(m.longitude-data.center.longitude)*111*Math.cos(data.center.latitude*Math.PI/180))<13);
  const chapters=stops.map(stop=>candidates.find(m=>m.name.localeCompare(stop.name,data.locale,{sensitivity:'base'})===0)?.model);
  const cityModel=chapters.find(Boolean)??candidates[0]?.model;
  // Pre-render at most four models regardless of the number of stops.
  const plates=new Map([...new Set([cityModel,...chapters])].filter((id):id is string=>!!id).slice(0,4).map(id=>[id,landmarkPlate(id)]));
  const sky=c.createLinearGradient(0,0,0,920);
  sky.addColorStop(0,'#004fd6');sky.addColorStop(.49,'#3db1ff');sky.addColorStop(.77,'#fed7a4');sky.addColorStop(1,'#fb946f');
  const evening=c.createLinearGradient(0,0,0,930);
  evening.addColorStop(0,'#081e50');evening.addColorStop(.5,'#50468f');evening.addColorStop(.82,'#ef8179');evening.addColorStop(1,'#ffba70');
  const plane=new Path2D('M-23 -3L-11 -4 -22 -28 -15 -28 7 -5 24 -4Q34 0 24 4L7 5 -15 28 -22 28 -11 4 -23 3 -30 10 -34 10 -31 0 -34 -10 -30 -10Z');
  const duration=2.9+stops.length*1.48;
  const draw=(t:number)=>{
    const progress=clamp(t/duration);
    const sunset=ease((progress-.32)/.64);
    c.fillStyle=sky;c.fillRect(0,0,W,H);
    c.globalAlpha=sunset;c.fillStyle=evening;c.fillRect(0,0,W,920);
    c.fillStyle='#fff7e0';
    for(let i=0;i<38;i++)c.fillRect((i*131+31)%W,(i*77+26)%610,2+i%3,2+i%3);
    c.globalAlpha=1;
    const sunX=267+163*progress,sunY=635-75*Math.sin(progress*Math.PI)+170*sunset;
    c.fillStyle='#ffec9d38';c.beginPath();c.arc(sunX,sunY,227,0,Math.PI*2);c.fill();
    c.fillStyle='#fff0b6';c.beginPath();c.arc(sunX,sunY,208,0,Math.PI*2);c.fill();
    for(let i=0;i<3;i++){
      c.fillStyle=['#5589ba','#245891','#123d71'][i];c.beginPath();c.moveTo(-10,925);
      for(let x=-10;x<=W+10;x+=4){
        const u=x+progress*(45+i*59);
        c.lineTo(x,720+i*57+36*Math.sin(u/91+i*5)+18*Math.cos(u/41)+9*Math.sin(u/22+i));
      }
      c.lineTo(W+10,925);c.fill();
    }
    const cursor=(t-1.3)/1.48;
    const current=Math.floor(cursor);
    const stop=stops[current];
    const fraction=cursor-current;
    // Reserve the city's emblem for the opening and closing frames. A
    // different stop should not be illustrated with that landmark.
    const plate=plates.get((stop?chapters[current]:cityModel)??'');
    c.save();
    const intro=stop?ease(fraction/.13):1;
    c.globalAlpha=.4+.6*intro;
    c.translate(0,24*(1-intro));
    if(plate){
      const scale=.74+progress*.08;
      c.drawImage(plate,360-450*scale,876-670*scale,900*scale,670*scale);
    }else{
      // A simple original hot-air balloon against the mountains.
      c.save();c.translate(360+45*Math.sin(progress*4),577+16*Math.sin(progress*9));
      c.fillStyle=ink;c.fillRect(-22,179,44,30);c.lineWidth=4;c.strokeStyle=ink;
      for(const d of [-1,1]){c.beginPath();c.moveTo(d*36,124);c.lineTo(d*16,181);c.stroke();}
      for(const [r,color] of [[128,ink],[88,'#fff8dd'],[45,'#ffb338']] as const){
        c.fillStyle=color;c.beginPath();c.moveTo(0,-147);
        c.bezierCurveTo(-r*1.48,-147,-r*1.18,36,-r*.27,143);c.lineTo(r*.27,143);
        c.bezierCurveTo(r*1.18,36,r*1.48,-147,0,-147);c.fill();
      }
      c.restore();
    }
    c.restore();
    c.textAlign='center';c.fillStyle='#fff';
    label(c,data.dayLabel,360,100,32,620);
    title(c,data.city,220+16*(1-ease(t/.76)),103,640);
    c.strokeStyle='rgba(255,255,255,.83)';c.lineWidth=3;c.setLineDash([10,13]);c.lineDashOffset=-progress*230;
    c.beginPath();c.moveTo(-10,421);c.quadraticCurveTo(320,305,740,382);c.stroke();c.setLineDash([]);
    // Follow the exact tangent of the decorative flight arc.
    c.save();
    const u=1-progress;
    c.translate(-10*u*u+640*u*progress+740*progress*progress,421*u*u+610*u*progress+382*progress*progress);
    c.rotate(Math.atan2(-116*u+77*progress,330*u+420*progress));
    c.fillStyle=gold;c.fill(plane);c.restore();
    c.fillStyle=ink;
    c.beginPath();c.moveTo(0,836);c.quadraticCurveTo(325,909,W,836);c.lineTo(W,H);c.lineTo(0,H);c.fill();
    const x=(i:number)=>stops.length===1?360:100+520*i/(stops.length-1);
    c.fillStyle='#516888';c.fillRect(x(0),918,x(stops.length-1)-x(0),4);
    c.fillStyle=gold;
    c.fillRect(x(0),918,(x(stops.length-1)-x(0))*clamp((cursor+.5)/stops.length),4);
    stops.forEach((_,i)=>{
      c.fillStyle=i<=current?gold:'#85a3cb';
      c.beginPath();c.arc(x(i),920,i===current?15:8,0,Math.PI*2);c.fill();
    });
    c.save();
    if(stop){
      const slide=ease(fraction/.12);
      c.globalAlpha=.18+.82*slide;
      c.translate(0,16*(1-slide));
    }
    c.fillStyle=gold;
    label(c,stop?String(stop.order).padStart(2,'0')+'  /  '+data.stopNames.length:data.stopLabel,360,989,35,590);
    c.fillStyle='#fff'; title(c,stop?.name||data.title,1090,57,610);
    c.restore();c.fillStyle='#d7e8ff';
    label(c,'LetsGo2Travel',360,1215,34,400,800);
  };
  return {draw,duration};
}

export function renderFilm(canvas:HTMLCanvasElement,data:TravelFilm,signal:AbortSignal,onProgress:(p:number)=>void):Promise<Blob>{
  const type=filmCodec();
  if(!type||!data.stopNames.length||signal.aborted||document.hidden)throw Error('film-unavailable');
  const {draw,duration}=paintFilm(canvas,data);
  draw(0);
  const stream=canvas.captureStream(FPS);
  return new Promise((resolve,reject)=>{
    let frame=0, deadline=0, done=false;
    const chunks:Blob[]=[];
    let recorder:MediaRecorder;
    const release=()=>{
      cancelAnimationFrame(frame);clearTimeout(deadline);
      signal.removeEventListener('abort',abort);
      document.removeEventListener('visibilitychange',abort);
      if(recorder?.state==='recording')recorder.stop();
      stream.getTracks().forEach(track=>track.stop());
    };
    const abort=()=>{if(done)return;done=true;release();reject(Error('film-interrupted'));};
    try{
      recorder=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:2_800_000});
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onerror=abort;
      recorder.onstop=()=>{
        if(done)return;done=true;release();
        const movie=new Blob(chunks,{type:type.split(';')[0]});
        if(movie.size<512||movie.size>12*1024*1024)reject(Error('film-size'));
        else resolve(movie);
      };
      signal.addEventListener('abort',abort,{once:true});
      document.addEventListener('visibilitychange',abort);
      deadline=window.setTimeout(abort,(duration+12)*1000);
      const start=performance.now();let last=-100,percent=-1;
      const tick=(now:number)=>{
        if(done)return;
        try{
          if(now-last>=1000/FPS-1){
            const t=Math.max(0,(now-start)/1000);last=now;
            draw(t);
            const next=Math.min(99,Math.floor(t/duration*100));
            if(next!==percent){onProgress(next);percent=next;}
            if(t>=duration){recorder.stop();return;}
          }
          frame=requestAnimationFrame(tick);
        }catch{abort();}
      };
      recorder.start();
      frame=requestAnimationFrame(tick);
    }catch{abort();}
  });
}

export async function shareFilm(movie:Blob,previewUrl:string){
  const extension=movie.type==='video/mp4'?'mp4':'webm';
  const name='LetsGo2Travel.'+extension;
  if(isNativePlatform()&&plugin('JourneyMovie')?.share){
    const base64=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(movie);
    });
    await plugin('JourneyMovie')!.share({base64});
    return;
  }
  const file=new File([movie],name,{type:movie.type});
  if(navigator.canShare?.({files:[file]})&&navigator.share)await navigator.share({files:[file]});
  else if(!isNativePlatform()){
    const link=document.createElement('a');link.download=name;link.href=previewUrl;link.click();
  }else throw Error('sharing-unavailable');
}
