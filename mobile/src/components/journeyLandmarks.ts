import catalog from '../data/journeyLandmarks.json';
import { LandmarkBuilder } from './landmarkMesh';
import { buildIstanbulLandmark } from './istanbulLandmarkModels';
import { worldModels } from './worldLandmarkModels';
import { additionalModels } from './additionalLandmarkModels';
import { cityModels } from './cityLandmarkModels';

type Coordinate = { latitude:number; longitude:number };
type Entry = Coordinate & { id:string; rank:number; en:string; tr?:string; sq?:string; ro?:string };
export type JourneyLandmark = Coordinate & { id:string; name:string; rank:number; model?:string };
const entries:readonly Entry[] = catalog;
const istanbul = ['sultanahmet','topkapi','ayasofya','galata','kizkulesi','dolmabahce','suleymaniye'];
const models={...worldModels,...additionalModels,...cityModels};
export const modelIds: ReadonlySet<string> = new Set([...istanbul,...Object.keys(models)]);

export function landmarkMesh(id:string) {
  if (!modelIds.has(id)) return;
  const b = new LandmarkBuilder();
  if (!buildIstanbulLandmark(id,b)) models[id](b,id);
  return b.finish();
}

function localized(entry:Entry,locale:string):JourneyLandmark {
  const {id,latitude,longitude,rank}=entry;
  const name=(locale==='tr' || locale==='sq' || locale==='ro' ? entry[locale] : null) || entry.en;
  return {id,latitude,longitude,rank,name,...(modelIds.has(id)?{model:id}:{})};
}

export function landmarkById(id:string,locale:string):JourneyLandmark|undefined {
  const match=entries.find(entry=>entry.id===id);
  return match && localized(match,locale);
}

// Only visual context. Never treat a monument as a selected stop, routing waypoint,
// nearby search result, or user preference. Query when a city changes, not per frame.
export function nearbyLandmarks(center:Coordinate,locale:string):JourneyLandmark[] {
  if (!(Math.abs(center.latitude)<=90 && Math.abs(center.longitude)<=180)) return [];
  const rad=Math.PI/180, cos=Math.cos(center.latitude*rad);
  const matches:{entry:Entry; distance:number}[]=[];
  for (const entry of entries) {
    const dy=(entry.latitude-center.latitude)*rad;
    if (Math.abs(dy)>.0055) continue;
    const dx=(entry.longitude-center.longitude)*rad;
    const distance=Math.sin(dy/2)**2+cos*Math.cos(entry.latitude*rad)*Math.sin(dx/2)**2;
    if (distance<=Math.sin(35/(2*6371))**2) matches.push({entry,distance});
  }
  return matches.sort((a,b)=>Number(modelIds.has(b.entry.id))-Number(modelIds.has(a.entry.id))
    || a.entry.rank-b.entry.rank || a.distance-b.distance)
    .slice(0,128).map(({entry})=>localized(entry,locale));
}

function base64(bytes:Uint8Array) {
  let binary='';
  for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}

export function nativeLandmarkPayload(center:Coordinate,locale:string) {
  const landmarks=nearbyLandmarks(center,locale);
  const landmarkModels:Record<string,string>={};
  let available=5_000_000, count=0;
  for(const item of landmarks){
    if(!item.model)continue;
    const mesh=count<16 ? landmarkMesh(item.model) : null;
    if(!mesh || mesh.bytes.length>Math.min(600_000,available)*.75){
      delete item.model;
      continue;
    }
    const encoded=base64(mesh.bytes);
    landmarkModels[item.model]=encoded;
    available-=encoded.length;
    count++;
  }
  return {landmarks,landmarkModels};
}
