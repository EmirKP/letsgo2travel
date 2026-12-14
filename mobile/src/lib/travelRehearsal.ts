import type { TravelDayView } from '../hooks/useTravelDay';
import type { CockpitTrip } from './supabaseData';
import type { AppLocale } from './locale';
import type { MapJourney, JourneyStop } from './mapJourney';
import type { JourneyProgress } from './journeyProgress';
import { departureInfo, imminentTrip, travelDay, type DayCity } from './travelDay';

export const stages=['before','flight','walk','rain','late','budget','finish'] as const;
export type RehearsalStage=typeof stages[number];
export type RehearsalCity='IST'|'CDG';
type Point=[string,number,number,JourneyStop['place']['category']];
const points:Record<RehearsalCity,Point[]>={
  IST:[['Sultanahmet Meydanı',41.006,28.975,'square'],['Gülhane Parkı',41.013,28.981,'park'],
    ['İstanbul Arkeoloji Müzeleri',41.011,28.982,'museum'],['Sarayburnu',41.016,28.986,'viewpoint']],
  CDG:[['Palais Royal',48.864,2.337,'palace'],['Jardin des Tuileries',48.864,2.327,'garden'],
    ['Musée du Louvre',48.861,2.336,'museum'],['Pont des Arts',48.858,2.337,'viewpoint']],
};
const owner='rehearsal';
const stamp='2027-06-09T07:00:00.000Z';
const startDate='2027-06-12';
function clock(minutes:number){
  return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
}

/** Disposable view models only. Never hydrate a user plan, persist progress, or query a real walk. */
export function rehearsal({city,stage,completed,adapted,locale,photo,checklist}:{
  city:RehearsalCity;stage:RehearsalStage;completed:number;adapted:boolean;locale:AppLocale;photo:string;checklist:string[];
}){
  const turkey=city==='IST';
  const name=turkey?'İstanbul':'Paris';
  const center=turkey?{latitude:41.01,longitude:28.98}:{latitude:48.86,longitude:2.34};
  const place:DayCity={code:city,name,photo,center,countryCode:turkey?'TR':'FR',alpha3:turkey?'TUR':'FRA'};
  const day=stage==='before'?'09':stage==='flight'?'12':'13';
  // Keep the scene at the same local wall clock in Paris and İstanbul.
  const time=stage==='flight'?'05:45':stage==='finish'?'16:00':stage==='late'?(turkey?'08:30':'09:30'):(turkey?'07:50':'08:50');
  const now=Date.parse('2027-06-'+day+'T'+time+':00Z');
  const flight:CockpitTrip={id:'rehearsal-trip',userId:owner,destinationCode:place.countryCode,destinationCity:name,
    destinationCountry:turkey?'Türkiye':'France',originIata:'LHR',destinationIata:city,startDate,endDate:'2027-06-13',
    status:'upcoming',appLanguage:locale,createdAt:stamp,updatedAt:stamp,airline:null,flightNumber:null,
    flightPnr:null,departureAt:startDate+'T12:00:00.000Z',arrivalAt:null,
    checklistItems:checklist.map((label,id)=>({id:String(id),label,category:'documents',completed:id===0,createdAt:stamp})),
  };
  const items=points[city];
  const order=adapted&&stage==='rain'?[0,2,1,3]:adapted&&stage==='budget'?[0,1,3]:[0,1,2,3];
  const stops:JourneyStop[]=order.map((id,index)=>{
    const [title,latitude,longitude,category]=items[id];
    const offset=adapted&&stage==='late'&&index>0?45:0;
    return {id:'demo-stop-'+id,day:2,order:index,note:'',durationMinutes:45,
      fixedTime:clock(600+index*65+offset),priority:'normal',sourceUrl:null,
      place:{id:'demo-'+id,latitude,longitude,name:title,category,description:null,hours:null,free:null,
        accessible:null,website:null,representedCountry:null,sourceUrl:'',fetchedAt:stamp}};
  });
  const route:MapJourney={version:1,id:'rehearsal-'+city,city:name,title:name,center,dayCount:2,stops,
    startDate,pace:'balanced',interests:[],budgetNote:'',accommodation:null,createdAt:stamp,updatedAt:stamp};
  const done=stage==='finish'?stops.length:Math.max(0,Math.min(completed,stops.length));
  const iso=(at:number)=>new Date(at).toISOString();
  const active=done<stops.length;
  const entry:JourneyProgress={version:1,ownerId:owner,journeyId:route.id,day:2,stopIds:stops.map(s=>s.id),
    completedStopIds:stops.slice(0,done).map(s=>s.id),startedAt:iso(now-3600000),endedAt:active?null:iso(now),
    updatedAt:iso(now),expiresAt:active?iso(now+7*3600000):null};
  const preparing=stage==='before'||stage==='flight';
  const upcoming=preparing?imminentTrip([flight],owner,[place],[],[],now):undefined;
  const selected=upcoming||travelDay({owner,cities:[place],routes:[route],entries:[entry],now,readWalk:()=>12});
  if(!selected)throw Error('invalid-rehearsal-stage');
  const view:TravelDayView={...selected,now,departure:preparing?departureInfo(flight,now):undefined,upcoming:upcoming?.until,
    flight:undefined,returning:undefined,budget:undefined,tomorrow:undefined,loading:false,cached:false};
  const limit=turkey?240000:8000;
  const pocket={currency:turkey?'TRY':'EUR',limit,spent:Math.round(limit*(stage==='budget'?.95:.35))};
  return {view,pocket,stops};
}
