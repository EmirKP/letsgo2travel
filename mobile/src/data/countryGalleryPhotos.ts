import type { AppLocale } from '../lib/locale';
import { supplementalCities, type CityDestination } from './cityDestinations';
import landmarks from '../assets/city-destinations/photo-credits.json';
import bali from '../assets/city-destinations/uluwatu.webp';
import dubaiSkyline from '../assets/city-guide/dubai-skyline.webp';
import dubaiReflection from '../assets/city-guide/dubai-reflection.webp';
import macauSkyline from '../assets/city-guide/macau-skyline.webp';
import macauGrandLisboa from '../assets/city-guide/macau-grand-lisboa.webp';
import baliUbud from '../assets/city-guide/bali-ubud.webp';
import baliRice from '../assets/city-guide/bali-rice.webp';
import bangkokPalace from '../assets/city-guide/bangkok-palace.webp';
import bangkokArun from '../assets/city-guide/bangkok-arun-dusk.webp';
import hkFerry from '../assets/city-guide/hong-kong-ferry.webp';
import hkVictoria from '../assets/city-guide/hong-kong-victoria.webp';
import kualaDistrict from '../assets/city-guide/kuala-business-district.webp';
import kualaDusk from '../assets/city-guide/kuala-dusk.webp';
import meccaClock from '../assets/city-guide/mecca-clock.webp';
import meccaCourtyard from '../assets/city-guide/mecca-courtyard.webp';
import tokyo from '../assets/city-guide/tokyo-skyline.webp';
import galata from '../assets/city-guide/istanbul-galata-view.webp';
import pamukkale from '../assets/city-guide/pamukkale-pools.webp';
import mostar from '../assets/city-guide/mostar-stari-most.webp';
import latinBridge from '../assets/city-guide/sarajevo-latin-bridge.webp';
import noviSad from '../assets/city-guide/novi-sad-dusk.webp';
import belgrade from '../assets/city-guide/belgrade-sunset.webp';
import berat from '../assets/city-guide/berat-old-town.webp';
import ethemBey from '../assets/city-guide/tirana-ethem-bey.webp';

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
  DPS:[commons(baliUbud,'Rice_terraced_fields_in_Ubud.JPG','Rudolph.A,.furtado'),
    commons(baliRice,'A_beautiful_rice_field_view._Bali_island._(44459745554).jpg','Artem Beliaikin')],
  BKK:[commons(bangkokPalace,'Grand_Palace_Bangkok_(Unsplash).jpg','Hanny Naibaho'),
    commons(bangkokArun,'Wat_Arun_from_Chao_Phraya_River_at_sunset.jpg','SingyeDzong')],
  HKG:[commons(hkFerry,'Star_Ferry_Hong_Kong._(39837102942).jpg','Bernard Spragg. NZ'),
    commons(hkVictoria,'Hong-Kong_skyline.JPG','Robster1983')],
  KUL:[commons(kualaDistrict,'PetronastowersKLCBD.jpg','Mfrk'),
    commons(kualaDusk,'Kuala_Lumpur_Skyline_at_dusk_1.jpg','Walkerssk')],
  QCA:[commons(meccaClock,'Clock_Tower_in_Mecca.jpg','Al Badr Massa'),
    commons(meccaCourtyard,'Holy_Kaaba.jpg','MohmmadRjab')],
  DXB:[commons(dubaiSkyline,'Dubai-Skyline-2019.jpg','CommunistSquared'),
    commons(dubaiReflection,'Dubai_Skyline_reflection.jpg','Tvisha2','CC BY-SA 4.0','licenses/by-sa/4.0')],
  MFM:[commons(macauGrandLisboa,'Macau_Grand_Lisboa_(3454582131).jpg','Sylvain Kalache','CC BY 2.0','licenses/by/2.0'),
    commons(macauSkyline,'Macau_skyline_(22747558948).jpg','Joybot','CC BY-SA 2.0','licenses/by-sa/2.0')],
};
const order:Partial<Record<string,string[]>>={
  IT:['FCO','VCE','FLR'], GB:['LHR','EDI','CWL','BFS'], ES:['MAD','BCN','SVQ'], FR:['CDG','SXB','LYS','NCE'],
};

// These slides can depict places outside our routable cities. Keep their own
// caption and never use another city's airport code or compact photo for them.
type GuideSlide = Image & { code: string; name: string | Record<AppLocale,string> };
const guideSlides: Partial<Record<string,GuideSlide[]>> = {
  JP: [
    {code:'JP-tokyo',name:{tr:'Tokyo Kulesi',en:'Tokyo Tower',sq:'Kulla e Tokios',ro:'Turnul Tokyo'},
      ...commons(tokyo,'Tokyo_Tower_at_night_-_DSC00818.JPG','Daderot')},
  ],
  TR: [
    {code:'TR-pamukkale',name:'Pamukkale',
      ...commons(pamukkale,'Pamukkale_Hierapolis_Travertine_pools.JPG','Pvasiliadis','CC BY-SA 3.0','licenses/by-sa/3.0')},
    {code:'TR-galata',name:{tr:'Galata’dan İstanbul',en:'Istanbul from Galata',sq:'Stambolli nga Galata',ro:'Istanbul văzut din Galata'},
      ...commons(galata,'View_of_Istanbul_from_Galata_Tower.jpg','RndmCrs')},
  ],
  BA: [
    {code:'BA-mostar',name:{tr:'Mostar Köprüsü',en:'Old Bridge, Mostar',sq:'Ura e Vjetër, Mostar',ro:'Podul Vechi, Mostar'},
      ...commons(mostar,'Old_Bridge_in_Mostar_during_sunset.jpg','Duesseljan')},
    {code:'BA-latin-bridge',name:{tr:'Latin Köprüsü',en:'Latin Bridge',sq:'Ura Latine',ro:'Podul Latin'},
      ...commons(latinBridge,'Latin_Bridge_in_Sarajevo.jpg','Tumi-1983')},
  ],
  RS: [
    {code:'RS-novi-sad',name:'Novi Sad',
      ...commons(noviSad,'Novi_Sad_panorama_from_Petrovaradin_Fortress.jpg','NinaZizakic','CC BY-SA 4.0','licenses/by-sa/4.0')},
    {code:'RS-belgrade',name:{tr:'Belgrad',en:'Belgrade',sq:'Beograd',ro:'Belgrad'},
      ...commons(belgrade,'Zalazak_sunca_sa_Kalemegdana.jpg','Ivanbuki','CC BY-SA 4.0','licenses/by-sa/4.0')},
  ],
  AL: [
    {code:'AL-berat',name:'Berat',...commons(berat,'0610_Berat.jpg','Rakoon')},
    {code:'AL-ethem-bey',name:{tr:'Ethem Bey Camii',en:'Et’hem Bey Mosque',sq:'Xhamia e Et’hem Beut',ro:'Moscheea Et’hem Bey'},
      ...commons(ethemBey,"Mosquée_Et'hem_Bey_-_53341893036.jpg",'Marmontel','CC BY 2.0','licenses/by/2.0')},
  ],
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
  const extras=group.length ? (guideSlides[countryCode]||[]).map(slide=>({
    ...slide,countryCode,country:group[0].country,name:typeof slide.name==='string'?slide.name:slide.name[locale],
  })) : [];
  return [...first,...views,...extras];
}

export function gallerySlides(rows:readonly GalleryCity[],failed:string[]=[]){
  const seen=new Set(failed);
  return rows.filter(row=>{
    if(!row.photo||!row.photoCredit||seen.has(row.photo)||seen.has(row.photoCredit.source))return false;
    seen.add(row.photo);seen.add(row.photoCredit.source);
    return true;
  }).slice(0,5);
}
