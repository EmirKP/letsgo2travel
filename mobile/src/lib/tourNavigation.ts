import type { Coordinates } from '../../../lib/travel-assistant/types';
import { distanceKm } from '../../../lib/travel-assistant/places';
import type { JourneyMapRoute } from '../components/journeyMapTypes';

type Fix=Coordinates & {at:number;accuracy:number};
export function movement(from:Fix|undefined,to:Fix) {
  if(!from)return;
  const seconds=(to.at-from.at)/1000;
  if(seconds<=0||seconds>45||to.accuracy>35||from.accuracy>35)return;
  const meters=distanceKm(from,to)*1000;
  if(meters<Math.max(5,(to.accuracy+from.accuracy)*.42))return 'still' as const;
  if(meters/seconds>3.6)return;
  const rad=Math.PI/180;
  const dy=to.latitude-from.latitude,dx=(((to.longitude-from.longitude+540)%360)-180)*Math.cos(to.latitude*rad);
  return {meters,heading:(Math.atan2(dx,dy)/rad+360)%360};
}

// Test the actual line segments, never bridge a gap between provider legs.
export function awayFromPath(point:Coordinates,paths:JourneyMapRoute[],threshold=85){
  const scaleX=111195*Math.cos(point.latitude*Math.PI/180);
  let hasLine=false;
  for(const {coordinates} of paths){
    let x=0,y=0;
    for(let i=0;i<coordinates.length;i++){
      const [lat,lon]=coordinates[i];
      const px=(((lon-point.longitude+540)%360)-180)*scaleX,py=(lat-point.latitude)*111195;
      if(i>0&&Math.abs(px-x)<scaleX*180){
        hasLine=true;
        const a=px-x,b=py-y;
        const k=Math.min(1,Math.max(0,-(a*x+b*y)/(a*a+b*b||1)));
        if((x+k*a)**2+(y+k*b)**2<=threshold**2)return false;
      }
      x=px;y=py;
    }
  }
  return hasLine;
}

export type RouteSignal={target:string;outside:number;near:boolean};
export function routeSignal(last:RouteSignal|undefined,target:string,meters:number,away:boolean):RouteSignal{
  const prev=target===last?.target?last:undefined;
  const near=meters<=(prev?.near?82:55);
  return {target,near,outside:away&&!near?Math.min(2,(prev?.outside||0)+1):0};
}
