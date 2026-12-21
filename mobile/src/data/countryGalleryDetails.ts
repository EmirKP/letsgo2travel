import { cityDestination } from './cityDestinations';
import { cityEssentials } from './cityEssentials';
import { cityEssentialPhoto } from './cityEssentialPhotos';
import type { GalleryCity } from './countryGalleryPhotos';
import type { AppLocale } from '../lib/locale';

// Called only if the country has fewer than five covers. Give all its
// cities a turn before showing the second sight from the same city.
export function countrySights(cities:readonly GalleryCity[],countryCode:string,locale:AppLocale):GalleryCity[]{
  const lists=cities.filter(row=>row.countryCode===countryCode).map(({code,country})=>{
    const original=cityDestination(code,locale);
    if(!original||original.countryCode!==countryCode)return [];
    const result:GalleryCity[]=[];
    if(original.photoCredit)result.push({...original,code:code+'-panorama'});
    for(const place of cityEssentials(code,locale)?.places||[]){
      const image=cityEssentialPhoto(code,place.id);
      if(image)result.push({code:code+'-'+place.id,countryCode,country,name:place.name,...image});
    }
    for(const place of original.highlights){
      if(place.photoCredit&&place.id!=='vatican-museums')result.push({...place,code:code+'-'+place.id,countryCode,country});
    }
    return result;
  });
  return Array.from({length:Math.max(0,...lists.map(items=>items.length))},(_,i)=>lists.flatMap(items=>items.slice(i,i+1))).flat();
}
