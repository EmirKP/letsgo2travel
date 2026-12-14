import type { Map as GLMap } from 'maplibre-gl';
import { nearbyLandmarks, type JourneyLandmark } from './journeyLandmarks';
import { landmarkAxis, landmarkLayer, LANDMARK_LAYER, modelZoom } from './openLandmarkLayer';
import type { JourneyMapProps, JourneyMapStop } from './journeyMapTypes';

type Rect={x:number; y:number; w:number; h:number};
const intersects=(a:Rect,b:Rect)=>Math.abs(a.x-b.x)<a.w+b.w && Math.abs(a.y-b.y)<a.h+b.h;
// The original projected point remains the tail of the marker. Only displace
// collisions, with short leaders and deterministic positions during a pinch.
export function separatePin(pin:Rect,placed:Rect[],models:Rect[],width:number,top:number,bottom:number){
  if(pin.x<0 || pin.x>width || pin.y<top || pin.y>bottom || !placed.some(p=>intersects(pin,p)))return;
  for(const [dx,dy] of [[50,0],[-50,0],[0,-50],[0,50],[50,-50],[-50,-50],[50,50],[-50,50]]){
    const next={...pin,x:pin.x+dx,y:pin.y+dy};
    if(next.x<24||next.x>width-24||next.y<top+24||next.y>bottom-24)continue;
    if(!placed.some(p=>intersects(next,p)) && !models.some(m=>intersects(next,m)))return next;
  }
}
const kinds=['attraction','monument','castle','historic','ruins','palace','museum','archaeological_site'];

// Supplement the offline gazetteer with nearby landmarks already in the visible
// OpenFreeMap vector tiles. No extra tile requests or third-party search calls.
function tileLandmarks(map:GLMap,source:string,locale:string,known:JourneyLandmark[]){
  if(map.getZoom()<14 || !source)return [];
  const seen=new Set(known.map(item=>item.name.toLowerCase()));
  const items:JourneyLandmark[]=[];
  const bounds=map.getBounds();
  const features=map.querySourceFeatures(source,{sourceLayer:'poi',
    filter:['any',['in',['get','class'],['literal',kinds]],['in',['get','subclass'],['literal',kinds]]]});
  for(const feature of features) {
    if(feature.geometry.type!=='Point')continue;
    const [longitude,latitude]=feature.geometry.coordinates;
    if(!bounds.contains([longitude,latitude]))continue;
    const p=feature.properties;
    const name=[p['name:'+locale],p['name_'+locale],p.name,p.name_en].find(value=>typeof value==='string'&&value.trim());
    if(!name || name.length>68 || seen.has(name.toLowerCase()))continue;
    if(known.some(place=>Math.abs(place.latitude-latitude)<.0008 && Math.abs(place.longitude-longitude)<.0012))continue;
    seen.add(name.toLowerCase());
    items.push({id:'tile-'+latitude+'-'+longitude,name,latitude,longitude,rank:5});
    if(items.length>=36)break;
  }
  return items;
}

// Labels share the stop markers' projected coordinate system. Reserve
// the area occupied by every number first, including stops yet to be revealed.
export function attachLandmarks(map:GLMap,locale:string,tilt:boolean,getStops:()=>JourneyMapStop[],
  getInsets:()=>JourneyMapProps['contentInsets'],buttons:ReadonlyMap<string,HTMLButtonElement>,
  onSelect?: (id:string)=>void,night:()=>boolean=()=>false){
  const overlay=document.createElement('div');
  overlay.className='oj-sights';
  if(!onSelect)overlay.setAttribute('aria-hidden','true');
  map.getCanvasContainer().appendChild(overlay);
  const labels=new Map<string,HTMLSpanElement>();
  const targets=new Map<string,HTMLButtonElement>();
  const source=map.getStyle().layers.find(l=>'source-layer' in l && l['source-layer']==='building');
  const vector=source && 'source' in source ? source.source : '';
  let anchor=map.getCenter().wrap();
  const lookup=()=>nearbyLandmarks({latitude:anchor.lat,longitude:anchor.lng},locale);
  let catalog=lookup(), extras:JourneyLandmark[]=[];
  let models=catalog.filter(p=>p.model);
  const custom=tilt && (map.getProjection()?.type ?? 'mercator')==='mercator';
  if(custom)map.addLayer(landmarkLayer(map,()=>models,night,getInsets),'l2t-journey-edge');
  function place(){
    const zoom=map.getZoom(), canvas=map.getCanvas();
    const width=canvas.clientWidth,height=canvas.clientHeight;
    const insets=getInsets();
    const top=insets?.top??0,bottom=height-(insets?.bottom??0)-42;
    const stops=getStops();
    const pins=stops.map(s=>{
      const {x,y}=map.project([s.longitude,s.latitude]);
      return {x,y,w:24,h:24};
    });
    const shown=new Set<string>();
    const tappable=new Set<string>();
    function target(item:JourneyLandmark,x:number,y:number,w:number,h:number) {
      if(!onSelect || !item.model || x<4 || y<top || x>width-4 || y>bottom)return;
      tappable.add(item.id);
      let button=targets.get(item.id);
      if(!button){
        button=document.createElement('button');
        button.type='button';
        button.className='oj-model-touch';
        button.setAttribute('aria-label',item.name);
        button.onclick=event=>{event.stopPropagation();onSelect?.(item.id);};
        targets.set(item.id,button);
        overlay.append(button);
      }
      button.style.width=Math.round(Math.max(44,w))+'px';
      button.style.height=Math.round(Math.max(44,h))+'px';
      button.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px) translate(-50%,-50%)';
    }
    const raised=custom && map.getPitch()>=1 && zoom>=modelZoom;
    const bounds=map.getBounds();
    const position=(point:JourneyLandmark)=>{
      const lngLat=landmarkAxis(point);
      return bounds.contains(lngLat)?map.project(lngLat):null;
    };
    const modelRadius=Math.min(78,24+Math.max(0,zoom-modelZoom)*9+Math.max(0,zoom-15.5)*16);
    const occupied:Rect[]=[];
    if(raised)for(const item of models){
      const p=position(item);
      if(p&&p.y>=top&&p.y<=bottom){
        occupied.push({x:p.x,y:p.y-modelRadius*.5,w:modelRadius,h:modelRadius*1.16});
        target(item,p.x,p.y-modelRadius*.45,modelRadius*1.4,modelRadius*1.8);
      }
    }
    // Let the number sit beside the miniature with a short leader ending on
    // the original waypoint. The map and hit-target remain independently usable.
    const placed:Rect[]=[];
    pins.forEach((pin,index)=>{
      const button=buttons.get(stops[index].id);
      if(!button)return;
      const model=occupied.find(m=>Math.hypot(pin.x-m.x,pin.y-m.y-m.h*.32)<modelRadius*1.1);
      const anchorX=pin.x,anchorY=pin.y;
      if(model) {
        const angle=pin.x===model.x ? Math.PI : Math.atan2(pin.y-model.y-model.h*.32,pin.x-model.x);
        for(const delta of [0,-.65,.65,-1.3,1.3,Math.PI]){
          const x=model.x+Math.cos(angle+delta)*Math.min(72,modelRadius+16);
          const y=model.y+model.h*.32+Math.sin(angle+delta)*Math.min(72,modelRadius+16);
          const dx=Math.round(x-pin.x),dy=Math.round(y-pin.y),length=Math.hypot(dx,dy);
          if(length>74 || x<24 || x>width-24 || y<top+22 || y>bottom-22 ||
            pins.some(other=>other!==pin && intersects(other,{x,y,w:21,h:21})))continue;
          pin.x=x;pin.y=y;
          break;
        }
      }
      if(pin.x===anchorX && pin.y===anchorY) {
        const next=separatePin(pin,placed,occupied,width,top,bottom);
        if(next){pin.x=next.x;pin.y=next.y;}
      }
      placed.push(pin);
      const dx=Math.round(pin.x-anchorX),dy=Math.round(pin.y-anchorY);
      const offset=dx!==0 || dy!==0;
      if(offset) {
        button.style.setProperty('--oj-shift',dx+'px '+dy+'px');
        button.style.setProperty('--oj-tail-length',Math.hypot(dx,dy)+'px');
        button.style.setProperty('--oj-tail-angle',Math.atan2(-dy,-dx)+'rad');
      }
      button.classList.toggle('oj-clear-model',offset);
    });
    occupied.push(...pins);
    // The selected stop's caption sits below its marker. Reserve the CSS
    // footprint without forcing a layout read during every pan or pinch.
    const selected=stops.findIndex(stop=>buttons.get(stop.id)?.getAttribute('aria-pressed')==='true');
    if(selected>=0){
      const pin=pins[selected];
      const lines=Math.ceil((buttons.get(stops[selected].id)?.title.length||1)/24);
      const h=9+Math.min(5,lines)*9;
      occupied.push({x:pin.x,y:pin.y+27+h,w:110,h});
    }
    for(const item of [...catalog,...extras]){
      if(shown.size>=6)break;
      if(zoom<11+(item.rank-1)*.92)continue;
      const p=position(item);
      if(!p || p.x<3 || p.x>width-3 || p.y<top || p.y>bottom)continue;
      const major=!!item.model;
      const w=Math.min(77,Math.ceil(item.name.length*(major?3.85:3.55))+9);
      const h=item.name.length>19?17:10;
      const x=Math.min(width-w-4,Math.max(w+4,p.x));
      const below=major && raised ? Math.round(modelRadius*(zoom>15.8?1.16:.82)) : 8;
      const options=[
        {x,y:p.y+below+h,w,h}, {x,y:p.y+Math.max(28,below+6)+h,w,h},
        {x:p.x+w+30,y:p.y,w,h}, {x:p.x-w-30,y:p.y,w,h},
        {x,y:p.y-(major && raised?modelRadius*1.7:30)-h,w,h},
      ];
      const rect=options.find(r=>r.x-w>=0&&r.x+w<=width&&r.y-h>=top&&r.y+h<=bottom&&!occupied.some(o=>intersects(r,o)));
      if(!rect)continue;
      occupied.push(rect);
      shown.add(item.id);
      if(!raised)target(item,rect.x,rect.y,w*2,h*2);
      let label=labels.get(item.id);
      if(!label){
        label=document.createElement('span');
        label.className=major?'oj-iconic':'';
        label.textContent=item.name;
        label.setAttribute('aria-hidden','true');
        if(major && onSelect){
          label.style.pointerEvents='auto';
          label.style.cursor='pointer';
          label.onclick=event=>{event.stopPropagation();onSelect(item.id);};
        }
        labels.set(item.id,label);
        overlay.append(label);
      }
      label.style.transform='translate('+Math.round(rect.x)+'px,'+Math.round(rect.y)+'px) translate(-50%,-50%)';
    }
    for(const [id,label] of labels)if(!shown.has(id)){label.remove();labels.delete(id);}
    for(const [id,button] of targets)if(!tappable.has(id)){button.remove();targets.delete(id);}
  }
  // A pinch or a camera transition may deliver several move events between
  // paints. Project against the final transform once per rendered frame.
  let pending=false;
  function queueLayout(){pending=true;}
  function render(){
    if(!pending)return;
    pending=false;
    place();
  }
  function moved(){
    const next=map.getCenter().wrap();
    if(anchor.distanceTo(next)>15000){
      anchor=next;
      catalog=lookup();
      models=catalog.filter(p=>p.model);
      extras=[];
      if(custom)map.triggerRepaint();
    }
    queueLayout();
  }
  function idle(){
    extras=tileLandmarks(map,vector,locale,catalog);
    pending=false;
    place();
  }
  map.on('move',queueLayout);
  map.on('render',render);
  map.on('moveend',moved);
  map.on('idle',idle);
  place();
  return ()=>{
    for(const button of buttons.values())button.classList.remove('oj-clear-model');
    map.off('move',queueLayout);
    map.off('render',render);
    map.off('moveend',moved);
    map.off('idle',idle);
    overlay.remove();
    if(custom&&map.getLayer(LANDMARK_LAYER))map.removeLayer(LANDMARK_LAYER);
  };
}
