import { translateTuple } from "../lib/locale";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Coordinates, Place } from '../../../lib/travel-assistant/types';
import type { OfflineMapPack } from '../../../lib/travel-assistant/offline-map';
import { CATEGORY_LABELS, distanceKm } from '../../../lib/travel-assistant/places';
import { useI18n } from '../lib/i18n';
import { TRAVEL_CENTRES } from '../lib/travelAreas';
import { countryMapBounds } from '../lib/deviceArea';
import { readSavedPlaces, saveTravelPlace, setTravelDayStop, subscribeSavedPlaces } from '../lib/savedPlaces';
import { personalPinPlace, readPersonalMapPins, savePersonalMapPin, subscribePersonalMapPins, updatePersonalMapPin } from '../lib/personalMapPins';
import { findMapPlaces, searchMapAreas, getMapDirections, type MapDirections, type MapPlace, type MapAreaResult } from '../lib/travelMapClient';
import type { OpenMapPack } from '../lib/openMapOffline';
import { useActiveTripContext } from '../lib/activeTripContext';
import { openExternal } from '../lib/native';
import { isNativePlatform, nativePlatform } from '../lib/capacitor';
import { useJourneyVisible } from '../lib/journeyVisibility';
import { knownJourneyArea } from '../lib/mapJourneyClient';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import { TravelMapLibrary } from './TravelMapLibrary';
import { TravelMapDownloads } from './TravelMapDownloads';
import { TravelMapEmbassies } from './TravelMapEmbassies';
import './travel-map.css';
const UnifiedMapCanvas=lazy(()=>import('./UnifiedMapCanvas').then(m=>({default:m.UnifiedMapCanvas})));
const NativeTravelMapCanvas = lazy(() => import('./NativeTravelMapCanvas').then(m => ({ default: m.NativeTravelMapCanvas })));
const AppleTravelMapCanvas = lazy(() => import('./AppleTravelMapCanvas').then(m => ({ default: m.AppleTravelMapCanvas })));
export type TravelMapSection='map'|'saved'|'offline'|'nearby'|'needs'|'embassies';
const categories:Array<[string,string,string,string]>=[['all','Tümü','All','Të gjitha'],['embassy','Konsolosluk','Consulates','Konsullatat'],['museum','Müzeler','Museums','Muzetë'],['restaurant','Restoran','Restaurants','Restorante'],['cafe','Kafe','Cafes','Kafene'],['store','Mağazalar','Shops','Dyqane'],['market','Market','Markets','Tregje'],['pharmacy','Eczane','Pharmacies','Farmaci'],['atm','ATM','ATMs','Bankomate'],['hospital','Hastane','Hospitals','Spitale'],['park','Parklar','Parks','Parqe'],['transit','Ulaşım','Transport','Transport']];
const listPageSize=12;
function revealMapControl(target:HTMLElement|undefined|null,block:ScrollLogicalPosition='center'){
  if(!target?.isConnected)return;
  const instant=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches||Math.abs(target.getBoundingClientRect().top)>window.innerHeight*1.5;
  target.scrollIntoView({block,behavior:instant?'instant':'smooth'});
}
const pointOf=(p:Coordinates)=>({latitude:p.latitude,longitude:p.longitude});
const inRegion=(point:Coordinates,bounds:OpenMapPack['bounds'])=>point.latitude>=bounds.south&&point.latitude<=bounds.north&&point.longitude>=bounds.west&&point.longitude<=bounds.east;
const outsideRegion=(p:Coordinates,pack:OpenMapPack|null,legacy:OfflineMapPack|null)=>Boolean(pack&&!inRegion(p,pack.bounds)||legacy&&distanceKm(legacy.center,p)>1.5);
export function TravelMap({ownerId,destinationCountry='',initialSection='map',nearbySearch,onNearbySearchHandled}:{ownerId?:string|null;destinationCountry?:string;initialSection?:TravelMapSection;nearbySearch?:{id:number;query:string;center:Coordinates;category?:Place['category'];label?:string};onNearbySearchHandled?:(id:number)=>void}){
  const {copy,locale}=useI18n(),trip=useActiveTripContext(ownerId);
  const foreground=useJourneyVisible();
  const [initial]=useState(()=>{
    const tripArea=knownJourneyArea(trip?.city||'');
    const tripCountry=tripArea&&'country' in tripArea&&typeof tripArea.country==='string'?tripArea.country:trip?.countryCode;
    // A country the traveller chose now takes priority over an older trip.
    // Known city metadata is more reliable than a conflicting trip label.
    if(tripArea&&(!destinationCountry||tripCountry===destinationCountry))return tripArea;
    return TRAVEL_CENTRES.find(c=>c.country===destinationCountry)||TRAVEL_CENTRES[0];
  });
  const [center,setCenter]=useState<Coordinates>(()=>pointOf(initial)),[areaName,setAreaLabel]=useState<string|null>(initial.name),[mapCenter,setMapCenter]=useState<Coordinates>(()=>pointOf(initial));
  const areaLabel=areaName??copy('Konumum','My location','Vendndodhja ime');
  const [section,setSection]=useState<TravelMapSection>(initialSection),[view,setView]=useState<'map'|'list'>('map'),[category,setCategory]=useState(initialSection==='needs'?'pharmacy':initialSection==='embassies'?'embassy':'all');
  const exploring=section!=='saved'&&section!=='offline';
  const canvasVisible=exploring&&view==='map';
  // While mounted, "center" is a camera command. A pan updates only
  // mapCenter. Remember the actual viewport before recreating a canvas.
  useEffect(()=>{if(!canvasVisible)setCenter(mapCenter);},[canvasVisible,mapCenter]);
  const [embassyCountry,setEmbassyCountry]=useState(destinationCountry),[citizenship,setCitizenship]=useState(''),[embassyContactsOpen,setEmbassyContactsOpen]=useState(initialSection==='embassies');
  const embassyCountryEdited=useRef(false);
  const [query,setQuery]=useState(''),[areaResults,setAreaResults]=useState<MapAreaResult[]>([]),[places,setPlaces]=useState<MapPlace[]>([]),[selected,setSelected]=useState<MapPlace|null>(null);
  const [tilePlaces,setTilePlaces]=useState<Place[]>([]);
  const [areaSource,setAreaSource]=useState<'apple'|'openstreetmap'>('openstreetmap');
  const [saved,setSaved]=useState(()=>readSavedPlaces(ownerId)),[pins,setPins]=useState(()=>readPersonalMapPins(ownerId));
  const [busy,setBusy]=useState(false),[searchError,setSearchError]=useState(''),[limited,setLimited]=useState(false),[stale,setStale]=useState(false),[notice,setNotice]=useState('');
  const [lastSearch,setLastSearch]=useState<{center:Coordinates;category:string;text:string}|null>(null);
  const [outsidePlace,setOutsidePlace]=useState<Place|null>(null);
  const [pack,setPack]=useState<OpenMapPack|null>(null),[legacy,setLegacy]=useState<OfflineMapPack|null>(null),[online,setOnline]=useState(()=>typeof navigator==='undefined'||navigator.onLine);
  // A downloaded region always owns its renderer, even while the device is online.
  const platform = isNativePlatform() ? nativePlatform() : 'web';
  const [appleUnavailable, setAppleUnavailable] = useState(false);
  const useApple = !pack && !legacy && !appleUnavailable && (platform === 'ios' || platform === 'android');
  const MapCanvas = !useApple ? UnifiedMapCanvas : platform === 'ios' ? NativeTravelMapCanvas : AppleTravelMapCanvas;
  function switchRenderer(failed: boolean) {
    setTilePlaces([]);
    setCenter(pointOf(mapCenter));
    setAppleUnavailable(failed);
  }
  const wasOnline = useRef(online);
  useEffect(() => {
    if (!online) { wasOnline.current = false; return; }
    // Defer loading the heavier renderer until the app is visible again.
    if (!foreground || !navigator.onLine) return;
    const resumed = !wasOnline.current;
    wasOnline.current = true;
    if (!resumed || !appleUnavailable) return;
    // Retry once on reconnect, without closing or replacing an active download.
    setTilePlaces([]);
    if (!pack && !legacy) setCenter(pointOf(mapCenter));
    setAppleUnavailable(false);
  }, [foreground, online, appleUnavailable, pack, legacy, mapCenter]);
  const [location,setLocation]=useState<Coordinates|null>(null),[watching,setWatching]=useState(false),[locationBusy,setLocationBusy]=useState(false),[locationIssue,setLocationIssue]=useState<''|'outside'|'denied'|'unavailable'|'failed'>(''),[focusRequest,setFocusRequest]=useState(0);
  const locationError=locationIssue==='denied'
    ? copy('Konum izni verilmedi. Şehir arayarak devam edebilirsin.','Location permission was not granted. You can search for a city.','Leja e vendndodhjes nuk u dha. Mund të kërkosh qytet.')
    : locationIssue==='failed'
    ? copy('Konum alınamadı. Şehir seçebilir veya yeniden deneyebilirsin.','Location could not be found. Choose a city or retry.','Vendndodhja nuk u gjet. Zgjidh qytet ose provo sërish.')
    : locationIssue==='unavailable'
    ? copy('Konum bu cihazda kullanılamıyor.','Location is unavailable on this device.','Vendndodhja nuk është e disponueshme.')
    : locationIssue==='outside'&&(pack||legacy)
    ? copy('Konumun bu indirme alanının dışında. Başka bir bölge aç.','Your location is outside this download. Open another region.','Vendndodhja është jashtë kësaj zone. Hap një zonë tjetër.') : '';
  // The result list still has live distances and a Stop button. The library
  // and downloads do not. Neither may keep an invisible high-accuracy watch.
  const canTrack=foreground&&exploring;
  const trackingArea=useRef({pack,legacy});
  const panRevision=useRef(0);
  useEffect(()=>{trackingArea.current={pack,legacy};},[pack,legacy]);
  const [pinMode,setPinMode]=useState(false),[pendingPin,setPendingPin]=useState<Coordinates|null>(null),[pinName,setPinName]=useState(''),[pinError,setPinError]=useState('');
  const [routeMode,setRouteMode]=useState<'walking'|'driving'>('walking'),[route,setRoute]=useState<MapDirections|null>(null),[routeBusy,setRouteBusy]=useState(false),[routeError,setRouteError]=useState(''),[routeOrigin,setRouteOrigin]=useState<Coordinates|null>(null);
  const searchController=useRef<AbortController|null>(null),routeController=useRef<AbortController|null>(null),serial=useRef(0),manualArea=useRef(false);
  const [selectedOrigin,setSelectedOrigin]=useState<Coordinates|null>(null),detailRef=useRef<HTMLElement|null>(null);
  const [pickingOrigin,setPickingOrigin]=useState(false),[routeFromLocation,setRouteFromLocation]=useState(false);
  const [listLimit,setListLimit]=useState(listPageSize);
  const listRef=useRef<HTMLDivElement>(null),stageRef=useRef<HTMLDivElement>(null);
  const returnRow=useRef<{id:string;top:number;center:Coordinates}|null>(null);
  const lastNearbySearch=useRef<number|null>(null);
  useEffect(()=>{
    const search=nearbySearch;
    if(!search||lastNearbySearch.current===search.id)return;
    let active=true;const revision=serial.current;
    // StrictMode replays mount effects with the same refs. Start and consume
    // the intent only after that replay, so cleanup cannot strand its spinner.
    void Promise.resolve().then(()=>{
      if(!active||revision!==serial.current||lastNearbySearch.current===search.id)return;
      lastNearbySearch.current=search.id;manualArea.current=true;
      if(search.label)setAreaLabel(search.label);
      setQuery(search.query);setCenter(search.center);setMapCenter(search.center);
      setCategory(search.category||'all');setSelected(null);resetRoute();setFocusRequest(v=>v+1);
      void searchArea(search.center,search.category||'all',search.query);
      onNearbySearchHandled?.(search.id);
    });
    // Parent acknowledgement removes the intent; the started request keeps
    // its own controller/serial guards until completion or explicit navigation.
    return()=>{active=false;};
  },[nearbySearch]);
  useEffect(()=>{
    if(!nearbySearch&&busy&&(initialSection==='saved'||initialSection==='offline'))cancelSearch();
    setSection(initialSection);
    if(initialSection==='needs')setCategory('pharmacy');
    if(initialSection==='embassies'){setCategory('embassy');setEmbassyContactsOpen(true);}
  },[initialSection]);
  useEffect(()=>{if(destinationCountry&&!embassyCountryEdited.current)setEmbassyCountry(destinationCountry);},[destinationCountry]);
  useEffect(()=>{
    const updateSaved=()=>setSaved(readSavedPlaces(ownerId));
    const updatePins=()=>{
      // The pin store also listens for device-wide resets. Those events
      // often concern other data. Preserve the canvas array when unchanged.
      const next=readPersonalMapPins(ownerId);
      setPins(previous=>{
        if(previous.error!==next.error||previous.items.length!==next.items.length)return next;
        return previous.items.every((pin,i)=>{
          const other=next.items[i];
          return pin.id===other.id&&pin.name===other.name&&pin.note===other.note&&pin.inDay===other.inDay
            &&pin.createdAt===other.createdAt&&pin.destinationCode===other.destinationCode
            &&pin.latitude===other.latitude&&pin.longitude===other.longitude;
        })?previous:next;
      });
    };
    updateSaved();updatePins();
    const stopSaved=subscribeSavedPlaces(updateSaved,ownerId),stopPins=subscribePersonalMapPins(updatePins,ownerId);
    return()=>{stopSaved();stopPins();};
  },[ownerId]);
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine);
    // The webview may miss connectivity events while the app is backgrounded.
    const resume=()=>{if(!window.document?.hidden)update();};
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    window.addEventListener('pageshow',resume);
    window.document?.addEventListener('visibilitychange',resume);
    return()=>{
      window.removeEventListener('online',update);
      window.removeEventListener('offline',update);
      window.removeEventListener('pageshow',resume);
      window.document?.removeEventListener('visibilitychange',resume);
    };
  },[]);
  // Some native resumes have no corresponding DOM visibility or online event.
  // Settle the controls before painting the restored map, even if the
  // WebView defers normal effects for several frames.
  useLayoutEffect(()=>{if(foreground)setOnline(navigator.onLine);},[foreground]);
  useEffect(()=>()=>{searchController.current?.abort();routeController.current?.abort();serial.current++;},[]);
  useEffect(()=>{
    if(!destinationCountry||TRAVEL_CENTRES.some(c=>c.country===destinationCountry)||manualArea.current)return;
    let active=true;
    void countryMapBounds(destinationCountry).then(bounds=>{
      if(!active||!bounds||manualArea.current)return;
      const [[south,west],[north,east]]=bounds;
      // A box can span the date line, but map providers need a wrapped point.
      const midpoint=(west+east)/2;
      const c={latitude:(south+north)/2,longitude:midpoint>180?midpoint-360:midpoint};
      setCenter(c);setMapCenter(c);setAreaLabel(destinationCountry);
    }).catch(()=>{});
    return()=>{active=false;};
  },[destinationCountry]);
  useEffect(()=>{
    if(!watching)return;
    const stop=()=>{
      setLocationBusy(false);
      setWatching(false);
      setLocation(null);
    };
    if(!canTrack){stop();setLocationIssue('');return;}
    if(!navigator.geolocation){
      stop();
      setLocationIssue('unavailable');
      return;
    }
    setLocationBusy(true);
    const requestedAt=serial.current,cameraAtStart=panRevision.current;
    let first=true,active=true;
    const fail=(error?:GeolocationPositionError)=>{
      if(!active)return;
      active=false;
      stop();
      setLocationIssue(error?.code===1?'denied':'failed');
    };
    const update=({coords}:GeolocationPosition)=>{
      if(!active)return;
      const c=pointOf(coords);
      if(!Number.isFinite(c.latitude)||!Number.isFinite(c.longitude)||Math.abs(c.latitude)>90||Math.abs(c.longitude)>180){fail();return;}
      const {pack,legacy}=trackingArea.current;
      const outside=outsideRegion(c,pack,legacy);
      setLocation(previous=>previous?.latitude===c.latitude&&previous.longitude===c.longitude?previous:c);
      setLocationBusy(false);
      setLocationIssue(outside?'outside':'');
      if(!first)return;
      first=false;
      // A newer city or POI choice owns the camera even if the GPS provider
      // is only now delivering its first fix. Still show the live dot.
      if(requestedAt!==serial.current||cameraAtStart!==panRevision.current||outside)return;
      manualArea.current=true;
      setCenter(c);
      setMapCenter(c);
      if(!pack&&!legacy)setAreaLabel(null);
      setFocusRequest(v=>v+1);
    };
    try {
      const id=navigator.geolocation.watchPosition(update,fail,{enableHighAccuracy:true,timeout:15000,maximumAge:15000});
      return()=>{active=false;navigator.geolocation.clearWatch(id);};
    } catch {fail();}
  },[watching,canTrack]);
  const hasLocation=!!location;
  useEffect(()=>{
    // Directions belong to the chosen origin. Do not display a GPS line as a
    // manual route after Stop or keep fetching directions in a hidden tab.
    if((!exploring&&routeBusy)||(routeOrigin&&routeFromLocation!==hasLocation))resetRoute();
  },[exploring,routeBusy,routeOrigin,routeFromLocation,hasLocation]);
  // MapKit displays its own labels, but doesn't publish the vector tiles that
  // populate the list on the open map. Seed only the initial public city centre.
  // Never move the camera or replace a later user search, GPS fix or selection.
  useEffect(() => {
    if (!foreground || watching || !useApple || !online || !navigator.onLine || nearbySearch || section !== 'map' || category !== 'all' ||
        location || manualArea.current || serial.current || places.length || selected ||
        (destinationCountry && !TRAVEL_CENTRES.some(city => city.country === destinationCountry))) return;
    const controller = new AbortController();
    const origin = pointOf(initial);
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted || manualArea.current || serial.current) return;
      const result = await findMapPlaces(origin, 'all', '', controller.signal);
      if (controller.signal.aborted || manualArea.current || serial.current) return;
      setPlaces(result.places);
      setLimited(result.limited);
      setStale(Boolean(result.stale));
    }).catch(() => { /* Optional markers. Explicit search retains its own retry UI. */ });
    return () => controller.abort();
  }, [foreground, watching, useApple, online, nearbySearch, section, category, location, places.length, selected, destinationCountry, initial]);
  const allSaved=useMemo(()=>[...saved.items.map(i=>i.place),...pins.items.map(personalPinPlace)],[saved.items,pins.items]);
  const shown=useMemo(()=>{
    if(!exploring)return [];
    const primary=places.filter(p=>distanceKm(mapCenter,p)<=3&&(category==='all'||p.category===category||category==='store'&&['boutique','craft','gift','market'].includes(p.category)));
    const source=pack?.places||legacy?.places||(primary.length?primary:tilePlaces.filter(p=>distanceKm(mapCenter,p)<=3));const nearbySaved=allSaved.filter(p=>pack?inRegion(p,pack.bounds):distanceKm(mapCenter,p)<=5);const list=[...source,...nearbySaved,...(selected?[selected]:[])];const seen=new Set<string>();
    return list.filter(p=>{if(seen.has(p.id))return false;seen.add(p.id);return category==='all'||p.category===category||category==='store'&&['boutique','craft','gift'].includes(p.category);});
  },[pack,legacy,places,tilePlaces,allSaved,selected,category,exploring,mapCenter]);
  const rows=useMemo(()=>view==='list' ? shown.slice(0,listLimit).map(p=>({
    p,distance:distanceKm(location||mapCenter,p).toFixed(1),
  })) : [],[view,shown,listLimit,location,mapCenter]);
  function morePlaces(){
    const firstNew=listLimit;
    setListLimit(firstNew+listPageSize);
    requestAnimationFrame(()=>{
      const row=listRef.current?.querySelectorAll('button')[firstNew];
      row?.focus({preventScroll:true});
      revealMapControl(row);
    });
  }
  // A native selection can request a frame before React has committed the
  // newly selected card. Wait for both, in either order.
  const pendingDetail=useRef<(()=>void)|null>(null);
  useLayoutEffect(()=>{
    const pending=pendingDetail.current;
    pendingDetail.current=null;
    pending?.();
  });
  function showDetail(){
    const previousFocus=window.document?.activeElement;
    const revision=serial.current;
    const focus=()=>{
      const card=detailRef.current;
      if(!card?.isConnected||revision!==serial.current)return;
      // A delayed map frame must not send an Enter intended for Directions
      // to the Close button after the user has already moved focus.
      const active=card.ownerDocument.activeElement;
      if(active&&active!==card.ownerDocument.body&&active!==previousFocus)return;
      card.querySelector('button')?.focus({preventScroll:true});
      revealMapControl(card,'start');
    };
    requestAnimationFrame(()=>{
      if(revision!==serial.current)return;
      if(detailRef.current?.isConnected)focus();
      else pendingDetail.current=focus;
    });
  }
  function closeDetail(){
    const previous=returnRow.current;
    returnRow.current=null;
    resetRoute();setSelected(null);setPickingOrigin(false);setOutsidePlace(null);
    if(!previous||previous.id!==selected?.id)return;
    // The route may have panned the map far enough to filter out the original row.
    setMapCenter(previous.center);setCenter(previous.center);setView('list');
    requestAnimationFrame(()=>{
      const row=Array.from(listRef.current?.querySelectorAll('button')||[]).find(el=>el.dataset.placeId===previous.id);
      if(!row?.isConnected)return;
      row.focus({preventScroll:true});
      window.scrollBy({top:row.getBoundingClientRect().top-previous.top,behavior:'instant'});
    });
  }
  useEffect(()=>{
    if(!route&&!routeError)return;
    const card=detailRef.current;
    if(!card)return;
    // Do not pull someone back from the map when directions arrive late.
    const action=card.querySelector('.um-route-button')?.getBoundingClientRect();
    if(action&&action.bottom>0&&action.top<window.innerHeight){
      revealMapControl(card.querySelector<HTMLElement>('.um-route-result summary, .um-notice[role=alert]'),'nearest');
    }
  },[route,routeError]);
  const nameOf=(p:Place)=>p.name||translateTuple(locale, CATEGORY_LABELS[p.category])||copy('İşaret','Pin','Shenjë');
  const outsideOpenRegion=(p:Coordinates)=>outsideRegion(p,pack,legacy);
  const saveErrorText=copy('Kaydedilemedi. Depolamayı ve kayıt sınırını kontrol et; önceki kayıtların korunuyor.','Could not save. Check storage and the saved-place limit; previous records are intact.','Nuk u ruajt. Kontrollo ruajtjen dhe kufirin; regjistrimet e mëparshme mbeten.');
  async function searchArea(target=mapCenter,nextCategory=category,text=''){
    if(!online){setSearchError(copy('Yeni yer aramak için internet gerekir. İndirilen bölgeyi veya kayıtlarını açabilirsin.','Searching for new places needs internet. Open a downloaded region or your saved places.','Kërkimi i vendeve të reja kërkon internet. Hap zonën e shkarkuar ose vendet e ruajtura.'));return;}
    const cameraAtStart=panRevision.current;
    setListLimit(listPageSize);returnRow.current=null;
    searchController.current?.abort();const controller=new AbortController();searchController.current=controller;const request=++serial.current;setBusy(true);setSearchError('');setAreaResults([]);setLastSearch({center:pointOf(target),category:nextCategory,text});
    try{
      const areaSearch=text.length>=2?searchMapAreas(text,target,locale,controller.signal).then(results=>{if(request===serial.current&&!controller.signal.aborted)setAreaResults(results);return results;}):null;
      const responses=await Promise.allSettled([findMapPlaces(target,nextCategory,text,controller.signal),...(areaSearch?[areaSearch]:[])]);
      if(request!==serial.current||controller.signal.aborted)return;const result=responses[0];
      if(result.status==='fulfilled'&&!Array.isArray(result.value)){setPlaces(result.value.places);setLimited(result.value.limited);setStale(Boolean(result.value.stale));}
      const areas=responses[1];if(areas?.status==='fulfilled')setAreaResults(areas.value as MapAreaResult[]);
      if(result.status==='rejected'&&(!areas||areas.status==='rejected'||!(areas.value as MapAreaResult[]).length))throw result.reason;
      if(result.status==='rejected')setSearchError(copy('Arama sonuçları hazır; yakındaki yerler alınamadı. Bir sonuç seçebilir veya aramayı yeniden deneyebilirsin.','Search results are ready, but nearby places could not load. Choose a result or retry the search.','Rezultatet e kërkimit janë gati, por vendet pranë nuk u ngarkuan. Zgjidh një rezultat ose provo sërish kërkimin.'));
      else if(areas?.status==='rejected')setSearchError(copy('Arama önerileri alınamadı. Haritayı kullanabilir veya yeniden deneyebilirsin.','Search suggestions could not load. Use the map or retry the search.','Sugjerimet e kërkimit nuk u ngarkuan. Përdor hartën ose provo sërish kërkimin.'));
      // Keep useful results near the new viewport, without snapping the
      // camera back to the position used by a slow area search.
      if(cameraAtStart===panRevision.current)setCenter(target);
      setPack(null);setLegacy(null);setSection('map');setNotice('');
    }catch(e){if(request===serial.current&&!controller.signal.aborted){const delay=e&&typeof e==='object'&&'retryAfter'in e&&typeof e.retryAfter==='number'?e.retryAfter:0;setSearchError((e instanceof Error&&e.message==='busy'?copy('Arama şu anda yoğun. Biraz sonra yeniden dene.','Search is busy. Please retry shortly.','Kërkimi është i zënë. Provo pak më vonë.'):copy('Yerler alınamadı. Haritayı kullanabilir, kayıtlarını açabilir veya yeniden deneyebilirsin.','Places could not load. Use the map, open saved places, or retry.','Vendet nuk u ngarkuan. Përdor hartën, vendet e ruajtura ose provo sërish.'))+(delay?copy(` ${delay} saniye sonra yeniden dene.`,` Retry in ${delay} seconds.`,` Provo sërish pas ${delay} sekondash.`):''));}}
    finally{if(request===serial.current)setBusy(false);}
  }
  // A newer tab, place or download choice owns the view, even when a provider
  // finishes an earlier search after that choice.
  function cancelSearch(keepResults=false){searchController.current?.abort();searchController.current=null;serial.current++;setBusy(false);setAreaResults([]);setSearchError('');if(!keepResults){setLimited(false);setStale(false);}}
  function resetRoute(){routeController.current?.abort();routeController.current=null;setRouteBusy(false);setRoute(null);setRouteError('');setRouteOrigin(null);setRouteFromLocation(false);}
  async function searchEmbassyAddress(address:string,forDirections=false){
    const addressQuery=address.normalize('NFC').replace(/\s+/g,' ').replace(/\p{Cc}/gu,'').trim().slice(0,80).trimEnd();
    setQuery(addressQuery);setCategory('embassy');setEmbassyContactsOpen(false);setSelected(null);resetRoute();
    const request=serial.current+1;
    await searchArea(mapCenter,'embassy',addressQuery);
    if(request===serial.current)setNotice(forDirections
      ? copy('Adrese uyan temsilciliği seç, ardından yol tarifini aç.','Select the mission matching the address, then open directions.','Zgjidh përfaqësinë që përputhet me adresën, pastaj hap udhëzimet.')
      : copy('Haritada göstermek için adrese uyan sonucu seç.','Select the result matching the address to show it on the map.','Zgjidh rezultatin që përputhet me adresën për ta shfaqur në hartë.'));
  }
  function chooseArea(a:MapAreaResult){
    returnRow.current=null;manualArea.current=true;
    cancelSearch();resetRoute();setPickingOrigin(false);setPinMode(false);setNotice('');
    setSection('map');setView('map');setSelectedOrigin(pointOf(a.kind==='place'?mapCenter:a));
    setQuery('');setCenter(pointOf(a));setMapCenter(pointOf(a));setAreaLabel(a.name);
    setAreaSource(a.source||'openstreetmap');setFocusRequest(v=>v+1);
    setPack(null);setLegacy(null);setOutsidePlace(null);setRouteOrigin(null);setTilePlaces([]);
    if(a.kind==='place'){
      const p:MapPlace={...pointOf(a),id:a.id||a.osmId!,category:a.category||'attraction',name:a.name,
        address:a.address,description:null,hours:null,free:null,accessible:null,website:null,
        representedCountry:null,sourceUrl:a.sourceUrl,fetchedAt:new Date().toISOString()};
      setCategory('all');setSelected(p);setPlaces([p]);showDetail();
    }else{
      setPlaces([]);setSelected(null);void searchArea(pointOf(a),category);
    }
  }
  function choosePlace(p:Place){
    returnRow.current=null;manualArea.current=true;
    cancelSearch();resetRoute();setPickingOrigin(false);setPinMode(false);setNotice('');
    setSelectedOrigin(pointOf(mapCenter));setSelected(p);setSection('map');
    if(view!=='list'||section==='saved')setCategory('all');
    if(outsideOpenRegion(p)){setOutsidePlace(p);setView('list');return;}
    setOutsidePlace(null);setCenter(pointOf(p));setFocusRequest(v=>v+1);showDetail();
  }
  function savePlace(p:Place){try{if(p.id.startsWith('personal/'))return;saveTravelPlace(p,ownerId);setNotice(copy('Kaydedildi. Notlarını Kaydettiklerim’den düzenleyebilirsin.','Saved. Edit notes in Saved places.','U ruajt. Ndrysho shënimet te vendet e ruajtura.'));}catch{setNotice(saveErrorText);}}
  function addDay(p:Place){try{if(p.id.startsWith('personal/'))updatePersonalMapPin(p.id,{inDay:true},ownerId);else{saveTravelPlace(p,ownerId);setTravelDayStop(p.id,true,ownerId);}setNotice(p.id.startsWith('personal/')?copy('Gezi için işaretlendi.','Marked for your trip.','U shënua për udhëtim.'):copy('Gezi sırana eklendi.','Added to your day list.','U shtua në rendin e vizitave.'));}catch{setNotice(saveErrorText);}}
  function changeMode(mode:typeof routeMode){
    if(mode===routeMode)return;
    if(selected&&online&&!pickingOrigin&&(routeBusy||route)&&distanceKm(location||selectedOrigin||mapCenter,selected)>=0.005){
      void directions(selected,mode);
      return;
    }
    resetRoute();setRouteMode(mode);
  }
  async function directions(p:Place,mode=routeMode){
    // The saved-place Directions shortcut must respect the same explicit
    // download-boundary choice as selecting that place from the library.
    if(outsideOpenRegion(p)){choosePlace(p);return;}
    if(!online){choosePlace(p);setView('map');setRouteError(copy('Yeni yol tarifi için internet gerekir. Kayıtlı yer ve sokak haritası çevrimdışı açılabilir.','New directions need internet. Saved places and downloaded street maps work offline.','Udhëzimet e reja kërkojnë internet. Vendet dhe harta e shkarkuar punojnë pa internet.'));return;}
    manualArea.current=true;cancelSearch();setView('map');setPickingOrigin(false);routeController.current?.abort();const c=new AbortController();routeController.current=c;setSelected(p);setSection('map');setRouteBusy(true);setRouteError('');setRoute(null);setRouteMode(mode);
    const origin=location||selectedOrigin||mapCenter;setRouteOrigin(origin);setRouteFromLocation(!!location);
    try{const data=await getMapDirections(origin,p,mode,locale,c.signal);if(!c.signal.aborted)setRoute(data);}catch{if(!c.signal.aborted)setRouteError(copy('Bu yol tarifi alınamadı. Diğer ulaşım türünü seçebilir veya yeniden deneyebilirsin.','Directions could not load. Try the other travel mode or retry.','Udhëzimet nuk u ngarkuan. Provo mënyrën tjetër ose sërish.'));}finally{if(!c.signal.aborted)setRouteBusy(false);}
  }
  function moved(point:Coordinates){
    // Initial renderer callbacks can repeat the requested camera even when
    // the user hasn't panned. Ignore sub-five-metre rounding in either point.
    if((!manualArea.current||busy||(watching&&!location))&&distanceKm(mapCenter,point)>0.005&&distanceKm(center,point)>0.005){
      manualArea.current=true;
      panRevision.current++;
    }
    setMapCenter(prev=>prev.latitude===point.latitude&&prev.longitude===point.longitude?prev:point);
  }
  function locate(){
    setLocationIssue('');
    if(busy)cancelSearch(true);
    if(!watching){setWatching(true);return;}
    if(!location)return;
    if(outsideOpenRegion(location)){setLocationIssue('outside');return;}
    manualArea.current=true;
    setCenter(location);setMapCenter(location);
    if(!pack&&!legacy)setAreaLabel(null);
    setFocusRequest(v=>v+1);
  }
  const appleData = (!pack && !legacy && areaSource === 'apple') || areaResults.some(a => a.source === 'apple') || shown.some(p => p.id.startsWith('apple/'));
  const openData = shown.some(p => !p.id.startsWith('apple/') && !p.id.startsWith('personal/')) || areaResults.some(a => a.source === 'openstreetmap');
  return <section className="um-shell" aria-label={copy('Harita','Map','Harta')}>
    <form className="um-search" role="search" onSubmit={e=>{e.preventDefault();void searchArea(mapCenter,category,query.trim());}}><Icon name="search" size={20}/><input type="search" aria-label={copy('Şehir, yer veya marka ara','Search city, place or brand','Kërko qytet, vend ose markë')} placeholder={copy('Şehir, yer veya marka ara','City, place or brand','Qytet, vend ose markë')} value={query} onChange={e=>{
      setQuery(e.target.value);
      if(busy||areaResults.length||searchError){cancelSearch(true);setLastSearch(null);}
    }} maxLength={80}/><button type="submit" disabled={busy||!online}>{busy?<span className="button-loader dark"/>:<Icon name="search" size={18}/>}<span className="sr-only">{copy('Haritada ara','Search map','Kërko në hartë')}</span></button></form>
    {!!areaResults.length&&<div className="um-area-results" aria-label={copy('Arama sonuçları','Search results','Rezultatet')}>
      {areaResults.map(a=><button type="button" key={a.id||a.osmId} onClick={()=>chooseArea(a)}><Icon name="map" size={18}/><span><strong>{a.name}</strong><small>{a.address}{a.source==='apple'?' · Apple Maps':''}</small></span><Icon name="chevron" size={15}/></button>)}
    </div>}
    {searchError&&<div className="um-notice" role="alert"><p>{searchError}</p>{lastSearch&&<button type="button" disabled={busy||!online} onClick={()=>void searchArea(lastSearch.center,lastSearch.category,lastSearch.text)}>{copy('Aramayı yeniden dene','Retry search','Provo kërkimin sërish')}</button>}</div>}
    <nav className="um-sections" aria-label={copy('Harita bölümleri','Map sections','Seksionet e hartës')}>
      {(['map','saved','offline'] as const).map(s=><button type="button" key={s} aria-pressed={section===s||s==='map'&&['nearby','needs','embassies'].includes(section)} onClick={()=>{cancelSearch();returnRow.current=null;setPickingOrigin(false);setSection(s);setPinMode(false);setCategory('all');}}>{s==='map'?copy('Keşfet','Explore','Zbulo'):s==='saved'?copy('Kaydettiklerim','Saved','Të ruajturat'):copy('İndirilenler','Downloads','Shkarkimet')}{s==='saved'&&allSaved.length>0&&<small>{allSaved.length}</small>}</button>)}
    </nav>
    {section==='saved'?<TravelMapLibrary ownerId={ownerId} onSelectPlace={choosePlace} onDirections={p=>void directions(p)} onExplore={()=>{setSection('map');setCategory('all');}}/>:section==='offline'?<TravelMapDownloads online={online} center={mapCenter} places={places} name={areaLabel} onOpenPack={p=>{manualArea.current=true;cancelSearch();resetRoute();setView('map');setPickingOrigin(false);setPack(p);setLegacy(null);setCenter(p.center);setMapCenter(p.center);setAreaLabel(p.name);setSection('map');setCategory('all');setSelected(null);setRoute(null);}} onOpenLegacy={p=>{manualArea.current=true;cancelSearch();resetRoute();setView('map');setPickingOrigin(false);setLegacy(p);setPack(null);setCenter(p.center);setMapCenter(p.center);setSection('map');setCategory('all');setSelected(null);setRoute(null);}}/>:<>
      <div className="um-categories" role="group" aria-label={copy('Yer türleri','Place types','Llojet e vendeve')}>{categories.map(([id,tr,en,sq])=><button key={id} type="button" aria-pressed={category===id} onClick={()=>{returnRow.current=null;setListLimit(listPageSize);setCategory(id);if(id==='embassy')setEmbassyContactsOpen(true);resetRoute();if(online&&!pack&&!legacy)void searchArea(mapCenter,id);}}>{copy(tr,en,sq)}</button>)}</div>
      {category==='embassy'&&<TravelMapEmbassies country={embassyCountry} citizenship={citizenship} open={embassyContactsOpen} onOpenChange={setEmbassyContactsOpen} onCountryChange={code=>{embassyCountryEdited.current=true;setEmbassyCountry(code);}} onCitizenshipChange={setCitizenship} onShowMap={address=>{void searchEmbassyAddress(address);}} onDirections={address=>{void searchEmbassyAddress(address,true);}}/>}
      <div className="um-area-bar"><span><Icon name="map" size={15}/>{pack?pack.name:legacy?copy('Kayıtlı sokak haritası','Saved street map','Harta e ruajtur'):areaLabel}</span><div role="group" aria-label={copy('Sonuç görünümü','Results view','Pamja')}><button type="button" aria-pressed={view==='map'} onClick={()=>{returnRow.current=null;setView('map');}}>{copy('Harita','Map','Hartë')}</button><button type="button" aria-pressed={view==='list'} onClick={()=>setView('list')}>{copy('Liste','List','Listë')}</button></div></div>
      {(pack||legacy||!online)&&<div className="um-offline-status"><Icon name="offline" size={15}/>{pack||legacy?copy('İndirilen harita · Yer bilgileri kayıt tarihine aittir.','Downloaded map · Place information is a saved snapshot.','Harta e shkarkuar · Të dhënat janë të ruajtura.'):copy('İnternet yok · İndirilenler ve kayıtların kullanılabilir.','Offline · Downloads and saved places are available.','Pa internet · Shkarkimet dhe vendet e ruajtura janë të disponueshme.')}{online&&(pack||legacy)&&<button type="button" onClick={()=>{setPack(null);setLegacy(null);}}>{copy('Canlı harita','Live map','Harta aktive')}</button>}</div>}
      {pinMode&&<p className="um-pin-hint" role="status">{copy('İşaretlemek istediğin noktaya haritada dokun.','Tap the point you want to mark on the map.','Prek në hartë pikën që dëshiron të shënosh.')}</p>}
      {pickingOrigin&&<p className="um-pin-hint" role="status">{copy('Yol tarifinin başlayacağı noktaya haritada dokun.','Tap your route start on the map.','Prek në hartë pikën e nisjes së rrugës.')}</p>}
      {outsidePlace&&selected?.id===outsidePlace.id&&<div className="um-notice" role="status"><p>{copy('Bu yer açık indirme alanının dışında. Kayıt bilgileri burada; haritada görmek için uygun bölgeyi aç.','This place is outside the open download. Its saved details are here; open the matching region to see it on the map.','Ky vend është jashtë zonës së hapur. Hollësitë ruhen këtu; hap zonën përkatëse për ta parë në hartë.')}</p><div className="um-boundary-actions">{online&&<button type="button" onClick={()=>{setPack(null);setLegacy(null);setOutsidePlace(null);setView('map');setCenter(pointOf(outsidePlace));setMapCenter(pointOf(outsidePlace));setAreaLabel(nameOf(outsidePlace));setPlaces([]);setTilePlaces([]);setFocusRequest(v=>v+1);}}>{copy('Canlı haritada aç','Open live map','Hap hartën aktive')}</button>}<button type="button" onClick={()=>setSection('offline')}>{copy('İndirilen bölgeleri aç','Open downloaded regions','Hap zonat e shkarkuara')}</button></div></div>}
      {view==='map'?<><div className="um-map-stage" data-renderer={useApple ? 'apple' : 'open'} ref={stageRef}><Suspense fallback={<div className="um-map-loading" role="status">{copy('Harita açılıyor…','Opening map…','Po hapet harta…')}</div>}><MapCanvas key={ownerId} onUnavailable={() => switchRenderer(true)} center={center} places={shown} selectedId={selected?.id} location={location} route={route?.coordinates} pack={pack} legacy={legacy} focusRequest={focusRequest} tileCategory={category} tileQuery={lastSearch?.text||''} onTilePlaces={next=>setTilePlaces(previous=>previous.length===next.length&&previous.every((p,i)=>p.id===next[i].id&&p.name===next[i].name&&p.latitude===next[i].latitude&&p.longitude===next[i].longitude)?previous:next)} pinMode={pinMode||pickingOrigin} onSelect={choosePlace} onPoint={(p,name)=>{if(pickingOrigin){setSelectedOrigin(p);setPickingOrigin(false);resetRoute();
        requestAnimationFrame(()=>{
          const action=detailRef.current?.querySelector<HTMLButtonElement>('.um-route-button');
          action?.focus({preventScroll:true});
          revealMapControl(action);
        });
        return;}setPendingPin(p);setPinName(name||'');setPinError('');setPinMode(false);}} onMove={moved}/></Suspense><button type="button" className={`um-locate${watching?' active':''}`} onClick={locate} disabled={locationBusy} aria-label={copy('Konumuma dön','My location','Vendndodhja ime')} title={copy('Konumuma dön','My location','Vendndodhja ime')} aria-pressed={watching}>{locationBusy?<span className="button-loader dark"/>:<Icon name="compass" size={22}/>}</button></div>{!pack&&!legacy&&<button className="um-search-area" type="button" disabled={busy||!online} onClick={()=>void searchArea()}><Icon name="search" size={16}/>{busy?copy('Yerler aranıyor…','Finding places…','Po kërkohen vendet…'):copy('Bu bölgede ara','Search this area','Kërko në këtë zonë')}</button>}</>:<>
        <div className="um-results-list" ref={listRef}>{rows.map(({p,distance})=><button type="button" key={p.id} data-place-id={p.id} onClick={e=>{
          choosePlace(p);
          if(e?.currentTarget)returnRow.current={id:p.id,top:e.currentTarget.getBoundingClientRect().top,center:mapCenter};
        }}><span className="um-list-icon"><Icon name="map" size={20}/></span><span><strong>{nameOf(p)}</strong><small>{translateTuple(locale, CATEGORY_LABELS[p.category])}</small></span><small>{distance} km</small></button>)}</div>
        {listLimit<shown.length&&<button className="um-more-places" type="button" onClick={morePlaces}>{copy('Daha fazla göster','Show more','Shfaq më shumë')} ({shown.length-listLimit})</button>}
      </>}
      {appleUnavailable && view === 'map' && online && !pack && !legacy && <div className="um-notice" role="status">
        <p>{copy('Apple Maps açılamadı. Alternatif harita kullanımda.', 'Apple Maps is unavailable. Using the backup map.', 'Apple Maps nuk është në dispozicion. Po përdoret harta rezervë.')}</p>
        <button type="button" onClick={() => switchRenderer(false)}>{copy('Apple Maps’i tekrar dene', 'Retry Apple Maps', 'Provo sërish Apple Maps')}</button>
      </div>}
    <div className="um-toolbar"><button type="button" onClick={()=>{setPickingOrigin(false);setPinMode(v=>!v);setSection('map');setView('map');setNotice('');}} aria-pressed={pinMode}><Icon name="plus" size={17}/>{copy('İşaret ekle','Add pin','Shto shenjë')}</button></div>
    {locationError&&<p className="um-notice" role="status">{locationError}</p>}
    {watching&&<div className="um-location-state"><span className="um-status-dot"/>{copy('Konum haritada izleniyor','Location is shown live','Vendndodhja shfaqet drejtpërdrejt')}<button type="button" onClick={()=>{setWatching(false);setLocationBusy(false);setLocation(null);setLocationIssue('');}}>{copy('Durdur','Stop','Ndalo')}</button></div>}
      {!pack&&!legacy&&tilePlaces.length>0&&!places.some(p=>distanceKm(mapCenter,p)<=3&&(category==='all'||p.category===category))&&<p className="um-footnote">{copy('Haritada yüklü OpenStreetMap yerleri gösteriliyor. Kaynak güncelleme tarihi ve çalışma saatleri bilinmiyor.','Showing OpenStreetMap places from the loaded map. Source update dates and opening hours are unknown.','Shfaqen vendet OpenStreetMap nga harta e ngarkuar. Data e burimit dhe oraret nuk dihen.')}</p>}
      {!busy&&!searchError&&!areaResults.length&&shown.length===0&&<p className="um-empty">{copy('Yerleri görmek için bu bölgede ara veya bir şehir adı yaz.','Search this area or enter a city to see places.','Kërko në këtë zonë ose shkruaj qytet për të parë vendet.')}</p>}
      {limited&&<p className="um-footnote">{copy('Bu bölgede kaynağın sağladığı sınırlı sonuçlar gösteriliyor. Kategori veya isimle daraltabilirsin.','Showing the limited results supplied for this area. Narrow by category or name.','Shfaqen rezultate të kufizuara. Kufizo sipas kategorisë ose emrit.')}</p>}
      {stale&&<p className="um-footnote">{copy('Son alınan yer kayıtları gösteriliyor; saatler ve hizmetler değişmiş olabilir.','Showing the last place snapshots; hours and services may have changed.','Shfaqen regjistrimet e fundit; oraret mund të kenë ndryshuar.')}</p>}
      {selected&&<article ref={detailRef} className="um-place-card"><div className="um-place-heading"><div><small>{selected.id.startsWith('personal/')?copy('KİŞİSEL İŞARET','PERSONAL PIN','SHENJË PERSONALE'):translateTuple(locale, CATEGORY_LABELS[selected.category])}</small><h3>{nameOf(selected)}</h3></div><button type="button" aria-label={copy('Yer ayrıntısını kapat','Close place details','Mbyll hollësitë')} onClick={closeDetail}><Icon name="close" size={18}/></button></div>
        <p className="um-place-distance">{distanceKm(location||selectedOrigin||mapCenter,selected).toFixed(1)} km · {location?copy('konumundan, kuş uçuşu','from your location, straight line','nga vendndodhja, vijë e drejtë'):copy('seçtiğin başlangıçtan, kuş uçuşu','from your selected start, straight line','nga nisja e zgjedhur, vijë e drejtë')}</p>{selected.address&&<p>{selected.address}</p>}{selected.hours&&<p><Icon name="clock" size={15}/>{selected.hours==='24/7'?copy('24 saat açık olarak listeleniyor','Listed as open 24 hours','Shënohet hapur 24 orë'):selected.hours}</p>}
        <div className="um-place-actions"><button type="button" onClick={()=>savePlace(selected)} disabled={allSaved.some(p=>p.id===selected.id)}><Icon name="bookmark" size={16}/>{allSaved.some(p=>p.id===selected.id)?copy('Kaydedildi','Saved','U ruajt'):copy('Kaydet','Save','Ruaj')}</button><button type="button" onClick={()=>addDay(selected)}><Icon name="plus" size={16}/>{selected.id.startsWith('personal/')?copy('Gezi için işaretle','Mark for trip','Shëno për udhëtim'):copy('Rotama ekle','Add to my route','Shto në itinerar')}</button></div>
        <div className="um-route-heading"><strong>{copy('Yol tarifi','Directions','Udhëzime')}</strong><div role="group" aria-label={copy('Ulaşım türü','Travel mode','Mënyra e udhëtimit')}><button type="button" aria-pressed={routeMode==='walking'} onClick={()=>changeMode('walking')}>{copy('Yürüyüş','Walking','Në këmbë')}</button><button type="button" aria-pressed={routeMode==='driving'} onClick={()=>changeMode('driving')}>{copy('Araç','Driving','Me makinë')}</button></div></div>
        {!location&&<><p className="um-footnote">{copy('Başlangıç: seçtiğin harita noktası. Konumundan başlamak için “Konumuma dön”ü kullan.','Start: your selected map point. Use My location to start from your location.','Nisja: pika e zgjedhur në hartë. Përdor vendndodhjen tënde për nisje reale.')}</p><button className="um-origin-choice" type="button" aria-pressed={pickingOrigin} onClick={()=>{setPickingOrigin(v=>!v);setPinMode(false);setView('map');if(!pickingOrigin)requestAnimationFrame(()=>revealMapControl(stageRef.current));}}>{copy('Başlangıcı haritada seç','Choose start on map','Zgjidh nisjen në hartë')}</button></>}
        <button type="button" className="um-route-button" disabled={routeBusy||!online||distanceKm(location||selectedOrigin||mapCenter,selected)<0.005} onClick={()=>void directions(selected)}>{routeBusy?<span className="button-loader dark"/>:<Icon name="route" size={18}/>} {copy('Yol tarifini göster','Show directions','Shfaq udhëzimet')}</button>
        {routeError&&<p className="um-notice" role="alert">{routeError}</p>}{route&&<div className="um-route-result"><strong role="status">{Math.max(1,Math.round(route.durationSeconds/60))} {copy('dk','min','min')} · {(route.distanceMeters/1000).toFixed(1)} km</strong><span>{route.mode==='walking'?copy('Yürüyüş rotası','Walking route','Rrugë në këmbë'):copy('Araç rotası · trafik dahil değil','Driving route · no live traffic','Rrugë me makinë · pa trafik të drejtpërdrejtë')}</span>{routeOrigin&&!routeFromLocation&&<small>{copy('Seçtiğin başlangıçtan','From your selected start','Nga nisja e zgjedhur')}</small>}<details><summary>{copy('Yol tarifi adımları','Route instructions','Hapat e rrugës')}</summary><ol>{route.steps.map((s,i)=><li key={i}>{s.instruction}<small>{Math.round(s.distanceMeters)} m</small></li>)}</ol></details><small>© OpenStreetMap · FOSSGIS / OSRM</small></div>}
        {!selected.id.startsWith('personal/')&&<button type="button" className="um-origin-choice" onClick={()=>void openExternal(selected.sourceUrl)}>{copy('Yer kaynağını aç','Open place source','Hap burimin e vendit')} <Icon name="external" size={13}/></button>}
      </article>}
      <p className="um-provider">
        <span>{[(useApple || appleData) && 'Apple Maps', (!useApple || openData) && '© OpenStreetMap', !useApple && 'OpenFreeMap'].filter(Boolean).join(' · ')}</span>
        {!useApple && <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">{copy('Harita hatası bildir','Report a map issue','Raporto gabim në hartë')}</a>}
      </p>
    </>}
    {notice&&<p className="um-notice" role="status">{notice}</p>}
    <Sheet open={!!pendingPin} title={copy('Kişisel işaret','Personal pin','Shenjë personale')} onClose={()=>setPendingPin(null)} className="um-pin-sheet"><p>{copy('Bu noktayı bu cihazdaki kişisel haritana kaydet.','Save this point to your personal map on this device.','Ruaje këtë pikë në hartën personale të kësaj pajisjeje.')}</p><label>{copy('İşaretin adı','Pin name','Emri i shenjës')}<input value={pinName} maxLength={100} onChange={e=>setPinName(e.target.value)} placeholder={copy('Örn. buluşma noktası','e.g. meeting point','p.sh. pika e takimit')}/></label>{pinError&&<p role="alert">{pinError}</p>}<button type="button" className="primary-wide" disabled={!pinName.trim()} onClick={()=>{if(!pendingPin)return;try{const pin=savePersonalMapPin(pendingPin,pinName,ownerId);setPendingPin(null);choosePlace(personalPinPlace(pin));setNotice(copy('Kişisel işaret kaydedildi.','Personal pin saved.','Shenja personale u ruajt.'));}catch{setPinError(saveErrorText);}}}>{copy('İşareti kaydet','Save pin','Ruaj shenjën')}</button></Sheet>
  </section>;
}
