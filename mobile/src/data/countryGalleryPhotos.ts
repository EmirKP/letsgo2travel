import type { AppLocale } from '../lib/locale';
import { supplementalCities, type CityDestination } from './cityDestinations';
import landmarks from '../assets/city-destinations/photo-credits.json';
import bali from '../assets/city-destinations/uluwatu.webp';
import dubaiSkyline from '../assets/city-guide/dubai-skyline.webp';
import dubaiReflection from '../assets/city-guide/dubai-reflection.webp';
import macauSkyline from '../assets/city-guide/macau-skyline.webp';
import macauGrandLisboa from '../assets/city-guide/macau-grand-lisboa.webp';

export type GalleryCity=Pick<CityDestination,'code'|'name'|'country'|'countryCode'|'photo'|'photoCredit'>;
type Credit=NonNullable<GalleryCity['photoCredit']>;
type Image={photo:string;photoCredit:Credit};
function cc0(photo:string,file:keyof typeof landmarks):Image {
  const row=landmarks[file];
  return {photo,photoCredit:{title:row.subject,author:row.photographer,source:row.source,license:'CC0 1.0',licenseUrl:row.license}};
}
function commons(photo:string,file:string,author:string,license='CC0 1.0',path='publicdomain/zero/1.0'):Image {
  return {photo,photoCredit:{title:file.replaceAll('_',' '),author,license,
    source:'https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(file),
    licenseUrl:'https://creativecommons.org/'+path+'/'}};
}

// A cover without source metadata is not eligible. Use an exact same-city
// landmark where available. These replacements have no compact image variant.
const substitutes:Partial<Record<string,Image>>={
  DPS:cc0(bali,'uluwatu.webp'),
};
const more:Partial<Record<string,Image[]>>={
  DXB:[commons(dubaiSkyline,'Dubai-Skyline-2019.jpg','CommunistSquared'),
    commons(dubaiReflection,'Dubai_Skyline_reflection.jpg','Tvisha2','CC BY-SA 4.0','licenses/by-sa/4.0')],
  MFM:[commons(macauGrandLisboa,'Macau_Grand_Lisboa_(3454582131).jpg','Sylvain Kalache','CC BY 2.0','licenses/by/2.0'),
    commons(macauSkyline,'Macau_skyline_(22747558948).jpg','Joybot','CC BY-SA 2.0','licenses/by-sa/2.0')],
};
const order:Partial<Record<string,string[]>>={
  IT:['FCO','VCE','FLR'], GB:['LHR','EDI','CWL','BFS'], ES:['MAD','BCN','SVQ'], FR:['CDG','SXB','LYS','NCE'],
};

export function countryPhotos(cities:readonly GalleryCity[],countryCode:string,locale:AppLocale):GalleryCity[]{
  if(!/^[A-Z]{2}$/.test(countryCode))return [];
  const group=[...cities,...supplementalCities(locale)].filter(c=>c.countryCode===countryCode);
  const sequence=order[countryCode];
  if(sequence)group.sort((a,b)=>(sequence.indexOf(a.code)+1||99)-(sequence.indexOf(b.code)+1||99));
  const first=group.flatMap(city=>{
    if(city.photoCredit)return [city];
    const replacement=substitutes[city.code];
    return replacement?[{...city,...replacement,code:city.code+'-cover'}]:[];
  });
  const views=group.flatMap(city=>(more[city.code]||[]).map((image,i)=>({...city,...image,code:city.code+'-view-'+i})));
  return [...first,...views];
}

export function gallerySlides(rows:readonly GalleryCity[],failed:string[]=[]){
  const seen=new Set(failed);
  return rows.filter(row=>{
    if(!row.photo||!row.photoCredit||seen.has(row.photo)||seen.has(row.photoCredit.source))return false;
    seen.add(row.photo);seen.add(row.photoCredit.source);
    return true;
  }).slice(0,5);
}
