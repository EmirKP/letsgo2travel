import { useMemo } from 'react';
import world from '../data/worldMapPaths.json';
import { ALPHA3_TO_GEO_ID } from '../data/countryCodes';
import { CountryFlag } from './CountryFlag';

// Use the same outlines as the world map. Small islands without an outline
// still receive their flag and ISO mark.
function outline(code:string){
  const id=ALPHA3_TO_GEO_ID[code];
  const path=world.find(s=>s.id===id&&(id!=='000'||s.name==='Kosovo'))?.d;
  if(!path)return;
  function bounds(segment:string){
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    for(const [,x,y] of segment.matchAll(/[ML]([\d.-]+),([\d.-]+)/g)){
      left=Math.min(left,+x);right=Math.max(right,+x);
      top=Math.min(top,+y);bottom=Math.max(bottom,+y);
    }
    return {left,top,width:right-left,height:bottom-top,area:(right-left)*(bottom-top)};
  }
  const all=bounds(path);
  if(!(all.width>0&&all.height>0))return;
  // When remote islands span oceans, frame a detail for this tiny stamp.
  const main=path.split(/(?=M)/).map(bounds).sort((a,b)=>b.area-a.area)[0];
  const box=main.area>0&&main.area*5<all.area?main:all;
  return {path,viewBox:[box.left,box.top,box.width,box.height].join(' ')};
}

type Props={code:string; name:string; selected:boolean; onSelect:()=>void};
export function CountrySeal({code,name,selected,onSelect}:Props){
  const shape=useMemo(()=>outline(code),[code]);
  const index=(code.charCodeAt(0)*7+code.charCodeAt(1)*5+code.charCodeAt(2))%4;
  return <button type="button" aria-pressed={selected} className="mt-seal" data-ink={index} onClick={onSelect}>
    <span aria-hidden="true">
      <CountryFlag code={code}/>
      <b>{code}</b>
      {shape?<svg viewBox={shape.viewBox}><path fill="currentColor" d={shape.path}/></svg>:
        <svg viewBox="0 0 40 24"><path fill="none" stroke="currentColor" strokeWidth="2" d="M1 7q5-6 10 0t10 0t10 0t10 0M1 15q5-6 10 0t10 0t10 0t10 0"/></svg>}
    </span>
    <strong>{name}</strong>
  </button>;
}
