import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Map as GLMap, Marker, NavigationControl, AttributionControl, addProtocol, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useI18n } from '../lib/i18n';
import { getThemeSnapshot, subscribeTheme } from '../lib/theme';
import { loadOpenMapStyle, preparedMapStyle, resourceTransform, resolveMapResource } from '../lib/openMapOffline';
import { applyOpenMapAppearance, openMapAppearanceStyle } from '../lib/openMapAppearance';
import { journeyMapCategory } from './journeyMapCategory';
import { safeJourneyPhotoUrl } from '../../../lib/travel-assistant/places';
import type { JourneyMapPoint, JourneyMapProps, JourneyMapStop } from './journeyMapTypes';
import { cameraPadding, dayColor, lngLat, openMapPins, pathBounds, stopProgress, usablePoint, visiblePaths, walkingTrack } from './openJourneyGeometry';
import { addJourneyLayers, revealRoute, setBuildings, updateRoute } from './openJourneyLayers';
import { nearTower, towerZoom } from './openJourneyEiffel';
import { attachLandmarks } from './openLandmarkLabels';
import { frameLandmarks } from './openLandmarkLayer';
import './journey-map.css';
import './open-journey-map.css';

setWorkerUrl(workerUrl);
addProtocol('l2t-map', (request, abort) => resolveMapResource(request.url, abort.signal, request.type));

function pinButton(point: JourneyMapPoint, stop: JourneyMapStop | undefined, locale: string, props: JourneyMapProps) {
  const category = journeyMapCategory(point.category, locale);
  const label = point.name || category.label;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'oj-pin ' + (stop ? 'oj-stop' : 'oj-place');
  button.setAttribute('role', 'button');
  button.setAttribute('aria-label', stop ? props.labels.stop(stop.order, stop.day, label) : props.labels.place(label));
  button.title = label;
  const badge = document.createElement('span');
  badge.className = 'oj-badge';
  if (stop) {
    button.style.setProperty('--oj-color',dayColor(stop.day));
    badge.textContent = String(stop.order);
  } else {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    for (const [key, value] of Object.entries({viewBox:'0 0 24 24',width:'21',height:'21',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round'})) svg.setAttribute(key, value);
    const path = document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',category.path);
    svg.append(path); badge.append(svg);
  }
  // Keep preview numbers unobstructed. Place details retain the licensed photo and credits.
  const url = !props.tour && safeJourneyPhotoUrl(point.imageUrl);
  if (url) {
    const image = document.createElement('img');
    image.alt = ''; image.draggable = false; image.referrerPolicy = 'no-referrer';
    image.onerror = () => image.remove();
    image.src = url; button.append(image);
  }
  const tooltip = document.createElement('span');
  tooltip.className = 'journey-marker-label'; tooltip.textContent = label;
  button.append(badge,tooltip);
  return button;
}

const motionQuery = '(prefers-reduced-motion: reduce)';
const reportLabel = {tr:'Harita hatası bildir',en:'Report a map error',sq:'Raporto një gabim në hartë',ro:'Raportează o eroare pe hartă'};
const reduced = () => window.matchMedia(motionQuery).matches;
const noSubscription = () => () => {};
function subscribeMotion(listener: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener('change',listener);
  return () => media.removeEventListener('change',listener);
}

export function OpenJourneyMap(props: JourneyMapProps) {
  const { locale, copy } = useI18n();
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot);
  const reduce = useSyncExternalStore(subscribeMotion, reduced) || !!props.tour?.conserve;
  const host = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  useLayoutEffect(() => { current.current = props; });
  const [map, setMap] = useState<GLMap | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const original = useRef<StyleSpecification | null>(null);
  const elements = useRef(new Map<string, HTMLButtonElement>());
  const [revision, resize] = useState(0);
  const { activeDay, tour, selectedPlaceId, contentInsets } = props;
  const editing = !tour;
  const tilt = !!tour?.tilt && !reduce;
  const visibleStops = useRef<JourneyMapStop[]>([]);
  const progress = tour?.mode === 'preview' && !reduce ? Math.min(1,Math.max(0,tour.progress)) : 1;
  const discovered = editing ? props.discoveredPlaces : undefined;
  const { stops, places } = useMemo(() => openMapPins({ stops:props.stops, activeDay, discoveredPlaces:discovered }),[props.stops,activeDay,discovered]);
  useLayoutEffect(() => { visibleStops.current = stops; },[stops]);
  const paths = useMemo(() => visiblePaths(props.routes,activeDay), [props.routes,activeDay]);
  const bounds = useMemo(() => pathBounds(stops,paths),[stops,paths]);
  const reveals = useMemo(() => stopProgress(stops, paths.length === 1 ? paths[0].coordinates : undefined), [stops,paths]);
  const selected = [...stops, ...places].find(p => p.id === selectedPlaceId);
  const next = stops.find(p => p.id === tour?.nextId);
  const preview = tour?.mode==='preview';
  const clock = preview && !reduce ? tour.clock : undefined;
  const interactive=!!props.onSelectLandmark;
  const track = useMemo(()=>walkingTrack(paths),[paths]);
  const cinematicTrack = preview && tilt && tour.cinematic !== undefined && !!track;
  const following = cinematicTrack && tour.cinematic;
  // The fallback camera changes exactly once. The normal flight, stroke and
  // badges are drawn directly on the map without re-rendering the tour.
  const hasIntro = tilt && preview && !cinematicTrack && stops.length > 0;
  const intro = useSyncExternalStore(hasIntro && clock ? clock.subscribe : noSubscription,
    () => hasIntro && (clock?.read() ?? progress) < .16);
  const interrupted=useRef(false);
  const night=useRef(false);
  useLayoutEffect(()=>{night.current=theme.resolved==='dark';},[theme.resolved]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const controller = new AbortController();
    let live = true, loaded = false;
    let instance: GLMap | undefined;
    let observer: ResizeObserver | undefined;
    const failed = new Set<string>();
    let contextLost=false;
    setMap(null); setError(false);
    let announced: boolean | undefined;
    const announce = (ready: boolean) => {
      if (live && ready !== announced) {
        announced = ready;
        current.current.onMapReady?.(ready);
      }
    };
    const fail = () => {
      if (!live) return;
      setError(true);
      announce(false);
    };
    const recovered = () => {
      if (!live || !loaded || contextLost || failed.size) return;
      setError(false); announce(true);
    };
    const timeout = window.setTimeout(() => { if (!loaded) { controller.abort(); fail(); } }, 15000);
    void (async () => {
      const raw = preparedMapStyle(await loadOpenMapStyle(controller.signal));
      if (!live || controller.signal.aborted) return;
      original.current = raw;
      const style = openMapAppearanceStyle(raw,getThemeSnapshot().resolved);
      addJourneyLayers(style);
      const { center, labels } = current.current;
      const gl = instance = new GLMap({
        container, style, center: usablePoint(center) ? lngLat(center) : [0,0],
        zoom: usablePoint(center) ? 13 : 2, minZoom: 2, maxZoom: 19,
        // Keep overlay text and controls at full resolution, limit GPU work
        // for the full-screen street and building pass on high-density phones.
        pixelRatio:Math.min(window.devicePixelRatio||1,current.current.tour?.conserve?1.25:2),
        canvasContextAttributes:{antialias:window.devicePixelRatio <= 1.5},
        dragRotate: false, pitchWithRotate: false, touchPitch: false,
        locale: {'NavigationControl.ZoomIn':labels.zoomIn,'NavigationControl.ZoomOut':labels.zoomOut,
          'AttributionControl.ToggleAttribution':copy('Harita kaynakları','Map sources','Burimet e hartës')},
        attributionControl: false, transformRequest: url => resourceTransform(url),
      });
      gl.touchZoomRotate.disableRotation();
      gl.addControl(new NavigationControl({showCompass:false}), 'bottom-right');
      // OpenFreeMap's TileJSON carries all three linked credits, including OpenMapTiles.
      gl.addControl(new AttributionControl({ compact:true,
        customAttribution:'<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">'+reportLabel[locale]+'</a>',
      }), 'bottom-left');
      gl.on('style.load', () => { if (live) setMap(gl); });
      gl.on('load', () => {
        if (!live) return;
        window.clearTimeout(timeout); loaded = true;
        recovered();
      });
      gl.on('webglcontextlost', () => {contextLost=true;fail();});
      gl.on('webglcontextrestored', () => {contextLost=false;recovered();});
      gl.on('error', event => {
        const tile = 'tile' in event ? event.tile as { tileID?:{key?:unknown} } : null;
        const key = tile?.tileID?.key;
        // MapLibre can cancel a superseded tile during a pinch. Keep a
        // working canvas and itinerary alive when a single tile misses.
        if ((event.error instanceof Error && event.error.name==='AbortError') || (loaded && tile))return;
        failed.add('sourceId' in event && key !== undefined ? event.sourceId + ':' + key : 'unknown');
        fail();
      });
      gl.on('sourcedata', event => {
        const key = event.tile?.tileID?.key ?? event.coord?.key;
        if (live && event.tile?.state === 'loaded' && failed.delete(event.sourceId + ':' + key)) recovered();
      });
      // A pinch can retire a failed tile before the initial load settles.
      // Its old key will never emit another loaded event at the new zoom.
      gl.on('sourcedataabort', event => {
        if (!live || !failed.size) return;
        const key = event.tile?.tileID?.key ?? event.coord?.key;
        if (key !== undefined && failed.delete(event.sourceId + ':' + key)) recovered();
      });
      gl.on('moveend', () => {
        if (!live) return;
        const c = gl.getCenter().wrap(), b = gl.getBounds();
        const world = b.getEast() - b.getWest() >= 360;
        current.current.onViewportChange?.({ center:{ latitude:c.lat, longitude:c.lng }, zoom:gl.getZoom(),
          bounds:{north:b.getNorth(),south:b.getSouth(),west:world ? -180 : b.getSouthWest().wrap().lng,
            east:world ? 180 : b.getNorthEast().wrap().lng} });
      });
      if (typeof ResizeObserver !== 'undefined') {
        let width = -1, height = -1;
        observer = new ResizeObserver(() => {
          if (!live) return;
          const w = container.clientWidth, h = container.clientHeight;
          if (w === width && h === height) return;
          width = w; height = h;
          if (w === 0 || h === 0) return;
          gl.resize(); resize(value => value + 1);
        });
        observer.observe(container);
      }
    })().catch(fail);
    return () => {
      live = false; window.clearTimeout(timeout); controller.abort();
      observer?.disconnect(); instance?.remove(); original.current = null;
    };
  },[retry,locale,props.ownerId]);

  useEffect(()=>{
    const ratio=Math.min(window.devicePixelRatio||1,tour?.conserve?1.25:2);
    if(map && Math.abs(map.getPixelRatio()-ratio)>.01)map.setPixelRatio(ratio);
  },[map,tour?.conserve]);

  useEffect(() => {
    if (!map || !original.current) return;
    applyOpenMapAppearance(map, original.current, theme.resolved);
    setBuildings(map, tilt, theme.resolved === 'dark');
  },[map,theme.resolved,tilt]);

  useEffect(() => {
    if (!map) return;
    if (!editing) return attachLandmarks(map,locale,tilt,()=>visibleStops.current,()=>current.current.contentInsets,elements.current,
      interactive ? id=>current.current.onSelectLandmark?.(id) : undefined,()=>night.current);
  },[map,locale,editing,tilt,interactive]);

  useEffect(() => { if (map) updateRoute(map,paths); },[map,paths]);
  useEffect(() => {
    if (!map) return;
    const draw = () => revealRoute(map,paths,clock?.read() ?? progress);
    draw();
    // Multiple disconnected provider lines have no single progress gradient.
    if(paths.length === 1)return clock?.subscribe(draw);
  },[map,paths,progress,clock]);

  useEffect(()=>{
    interrupted.current=false;
    if(!map)return;
    if(!preview){
      const moved=({originalEvent}:{originalEvent?:unknown})=>{if(originalEvent)interrupted.current=true;};
      map.on('movestart',moved);
      return ()=>{map.off('movestart',moved);};
    }
    const target=map.getContainer();
    const stop=()=>{if(!interrupted.current){interrupted.current=true;map.stop();}};
    const events=['pointerdown','wheel','keydown'];
    events.forEach(type=>target.addEventListener(type,stop,true));
    return ()=>events.forEach(type=>target.removeEventListener(type,stop,true));
  },[map,preview,activeDay,tour?.mode,tour?.focusKey]);

  useEffect(()=>{
    if(!map || !host.current || !track || !cinematicTrack || interrupted.current || selected)return;
    if(!following){map.stop();return;}
    const {clientWidth,clientHeight}=host.current;
    const padding=cameraPadding(contentInsets,clientWidth,clientHeight,false);
    const width=Math.max(160,clientWidth-padding.left-padding.right);
    const metersAcross=Math.min(4200,Math.max(380,track.length*.36));
    const draw=()=>{
      if(interrupted.current)return;
      const center=track.point(clock?.read() ?? progress);
      const zoom=Math.max(12.3,Math.min(16.5,Math.log2(Math.cos(center[1]*Math.PI/180)*78271.52*width/metersAcross)));
      // One easing identifier prevents a fresh moveend/idle/tile scan per frame.
      map.easeTo({center,zoom,padding,pitch:45,bearing:0,duration:120,easeId:'tour-preview',easing:t=>t});
    };
    draw();
    return clock?.subscribe(draw);
  },[map,cinematicTrack,following,track,progress,clock,selected?.id,contentInsets,revision]);

  // Long polling, a new photo, GPS fixes or a frame tick must not undo a manual pan.
  const frameKey = JSON.stringify([activeDay, tour?.mode, tour?.focusKey, tilt, reduce, cinematicTrack,
    selected?.id, selected?.longitude, selected?.latitude, next?.id]);
  const cameraKey = JSON.stringify([frameKey,bounds,contentInsets,revision,intro]);
  const centerKey = JSON.stringify([props.center.latitude, props.center.longitude]);
  const previous = useRef<{camera:string;center:string;frame:string;stops:JourneyMapStop[];padding:string} | null>(null);
  useEffect(() => {
    if (!map || !host.current) return;
    if (cinematicTrack && !selected) { previous.current=null; return; }
    const width = host.current.clientWidth, height = host.current.clientHeight;
    if (!width || !height) return;
    const padding = cameraPadding(contentInsets,width,height,editing);
    const last=previous.current;
    const explicit = last?.camera === cameraKey && last.center !== centerKey;
    const paddingKey = JSON.stringify(padding);
    const frame = {camera:cameraKey,center:centerKey,frame:frameKey,stops,padding:paddingKey};
    previous.current = frame;
    // A delayed walking line must not undo a pinch. When the sheet moves,
    // keep the user's zoom and shift only the usable part of the viewport.
    if(interrupted.current && last?.frame===frameKey && last.center===centerKey
      && last.stops.length===stops.length && stops.every((stop,i)=>stop.id===last.stops[i].id
        && stop.latitude===last.stops[i].latitude && stop.longitude===last.stops[i].longitude)){
      if(last.padding===paddingKey)return;
      let cancelled = false;
      const adjust = () => {
        if(cancelled)return;
        frame.padding=paddingKey;
        map.easeTo({padding,duration:reduce?0:210});
      };
      // Even a padding-only ease interrupts a pinch. Leave the old padding
      // marked as applied so a later route update can reschedule this work.
      if(map.isMoving()){
        frame.padding=last.padding;
        map.once('moveend',adjust);
        return ()=>{cancelled=true;map.off('moveend',adjust);};
      }
      adjust();
      return;
    }
    const target = selected ?? (intro ? stops[0] : explicit ? props.center : tour?.mode === 'active'
      ? (usablePoint(tour.location) ? tour.location : next) : undefined);
    const pitch = tilt ? (intro || tour?.mode === 'active' ? 45 : 33) : 0;
    const duration = reduce ? 0 : tour?.mode === 'preview' ? 950 : 380;
    if (target && usablePoint(target)) {
      const landmark=tilt && nearTower(target);
      const heightLeft=height-padding.top-padding.bottom;
      const zoom=landmark ? towerZoom(heightLeft,width) : intro ? 16 : Math.max(map.getZoom(), tour?.mode==='active' ? 16 : 14);
      if(landmark) padding.top += Math.floor(heightLeft*.31);
      map.easeTo({center:lngLat(target), zoom, padding, pitch, duration});
    } else if (bounds) {
      const framed=tour && tour.mode!=='active' ? frameLandmarks(bounds,stops) : bounds;
      if(framed!==bounds){
        const w=width-padding.left-padding.right,h=height-padding.top-padding.bottom;
        padding.left+=Math.min(26,Math.floor(w*.10));padding.right+=Math.min(26,Math.floor(w*.10));
        padding.top+=Math.floor(h*(tilt && stops.some(nearTower) ? .2 : .115));
        padding.bottom+=Math.min(25,Math.floor(h*.07));
      }
      const fitted = map.cameraForBounds(framed, {padding,absolutePadding:true,maxZoom:16});
      if (fitted) map.easeTo({...fitted, zoom:Math.max(2,(fitted.zoom ?? 14) - (pitch ? 0.24 : 0)), pitch, duration});
    } else if (usablePoint(props.center)) {
      map.easeTo({center:lngLat(props.center),zoom:13,padding,pitch,duration});
    }
  },[map,cameraKey,centerKey]);

  // The geolocation watch emits one approach edge per destination. Honour
  // any manual pan, zoom or selection, even if a later fix is more precise.
  const approach = tour?.mode==='active' && tour.approaching ? next?.id : undefined;
  useEffect(()=>{
    if(!map || !approach || !next || interrupted.current || selected || reduce || tour?.conserve || !host.current)return;
    const {clientWidth,clientHeight}=host.current;
    map.easeTo({center:lngLat(next),padding:cameraPadding(contentInsets,clientWidth,clientHeight,false),
      zoom:Math.max(16.7,map.getZoom()),pitch:tilt?42:0,duration:650});
  },[map,approach]);

  // Keep the same DOM buttons while the line is drawing or a guide is advancing.
  const markerKey = useMemo(()=>JSON.stringify([stops,places,editing,locale]),[stops,places,editing,locale]);
  useEffect(() => {
    if (!map) return;
    const buttons = elements.current;
    const markers: Marker[] = [];
    function add(point: JourneyMapPoint, map: GLMap, stop?: JourneyMapStop) {
      const button = pinButton(point,stop,locale,current.current);
      button.onclick = event => {
        event.stopPropagation();
        current.current.onSelectPlace(point, stop ? 'stop' : 'discovered');
      };
      buttons.set(point.id,button);
      markers.push(new Marker({element:button, anchor:'center'}).setLngLat(lngLat(point)).addTo(map));
    }
    stops.forEach(stop=>add(stop,map,stop));
    places.forEach(place=>add(place,map));
    return () => { markers.forEach(marker => marker.remove()); buttons.clear(); };
  },[map,markerKey]);

  useEffect(() => {
    if(editing)return;
    const draw=()=>{
      const fraction=clock?.read() ?? progress;
      stops.forEach((stop,index)=>{
        const button=elements.current.get(stop.id);
        const hidden=reveals[index]>fraction;
        if(button && button.hidden!==hidden)button.hidden=hidden;
      });
    };
    draw();
    return clock?.subscribe(draw);
  },[map,markerKey,progress,clock,reveals,editing,stops]);

  useEffect(() => {
    const completed = new Set(tour?.completedIds);
    const numbers = new Map(stops.map(stop=>[stop.id,String(stop.order)]));
    for (const [id,element] of elements.current) {
      const done=completed.has(id);
      if(done && !element.classList.contains('oj-complete') && element.dataset.wasPending==='yes'
        && tour?.mode==='active' && !reduce && !tour.conserve){
        element.querySelector('.oj-badge')?.animate?.(
          [{transform:'scale(.85)'},{transform:'scale(1.2)'},{transform:'scale(1)'}],{duration:320,easing:'ease-out'});
      }
      element.setAttribute('data-was-pending',!done && tour?.mode==='active'?'yes':'no');
      element.classList.toggle('oj-complete',done);
      if(!editing) {
        const badge=element.querySelector('.oj-badge');
        const label=done?'✓':numbers.get(id);
        if(badge && label && badge.textContent!==label)badge.replaceChildren(label);
      }
      element.classList.toggle('oj-next', id === tour?.nextId);
      element.setAttribute('aria-pressed', String(id === selectedPlaceId));
    }
  },[map,markerKey,selectedPlaceId,tour?.mode,tour?.nextId,tour?.completedIds,editing,reduce,stops]);

  const location = tour?.mode === 'active' ? tour.location : undefined;
  const position = useRef<{marker:Marker;arrow:HTMLSpanElement;angle:number} | null>(null);
  const showLocation=usablePoint(location);
  useEffect(() => {
    if (!map || !showLocation) return;
    const dot = document.createElement('div');
    dot.className = 'oj-location'; dot.setAttribute('role','img');
    dot.setAttribute('aria-label',copy('Konumun','Your location','Vendndodhja jote'));
    const arrow=document.createElement('span');
    arrow.hidden=true;
    dot.append(arrow);
    const marker = new Marker({element:dot}).setLngLat(lngLat(location)).addTo(map);
    position.current={marker,arrow,angle:0};
    return () => { position.current=null;marker.remove(); };
  },[map,showLocation,locale]);
  useEffect(()=>{
    const fix=position.current;
    if(!map || !fix || !usablePoint(location))return;
    const previous=fix.marker.getLngLat();
    if(previous.lat!==location.latitude||previous.lng!==location.longitude)fix.marker.setLngLat(lngLat(location));
  },[map,location?.latitude,location?.longitude,locale]);
  useEffect(()=>{
    const fix=position.current;
    if(!map || !fix)return;
    const heading=tour?.heading;
    if(typeof heading!=='number'||!Number.isFinite(heading)||heading<0||heading>=360){fix.arrow.hidden=true;return;}
    const orient=()=>{
      fix.angle+=((heading-map.getBearing()-fix.angle)%360+540)%360-180;
      fix.arrow.style.transform='rotate('+fix.angle+'deg)';
    };
    orient();
    map.on('rotate',orient);
    fix.arrow.hidden=false;
    return ()=>{map.off('rotate',orient);};
  },[map,showLocation,tour?.heading,locale]);

  const peers=useRef(new Map<string,Marker>());
  useEffect(()=>{
    const markers=peers.current;
    return ()=>{for(const marker of markers.values())marker.remove();markers.clear();};
  },[map,props.ownerId]);
  const friends=tour?.mode==='active'?tour.friends:undefined;
  useEffect(()=>{
    if(!map)return;
    const live=new Set<string>();
    for(const peer of friends?.slice(0,24)??[]){
      if(!usablePoint(peer)||Math.abs(peer.latitude)>85.051129||typeof peer.id!=='string'||!peer.id.trim()
        ||peer.id.length>128||typeof peer.name!=='string'||!peer.name.trim()||live.has(peer.id))continue;
      live.add(peer.id);
      const label=Array.from(peer.name.trim()).slice(0,32).join('');
      let marker=peers.current.get(peer.id);
      if(!marker){
        const tag=document.createElement('div');
        tag.className='oj-friend';tag.setAttribute('role','img');
        marker=new Marker({element:tag,anchor:'bottom',offset:[0,-6]}).setLngLat(lngLat(peer)).addTo(map);
        peers.current.set(peer.id,marker);
      }else{
        const previous=marker.getLngLat();
        if(previous.lat!==peer.latitude||previous.lng!==peer.longitude)marker.setLngLat(lngLat(peer));
      }
      const element=marker.getElement();
      if(element.textContent!==label){
        element.textContent=label;
        element.setAttribute('aria-label',label);
      }
    }
    for(const [id,marker] of peers.current)if(!live.has(id)){marker.remove();peers.current.delete(id);}
  },[map,friends,props.ownerId]);

  return <div className={'journey-map-shell oj-shell' + (editing ? ' oj-editor' : '')} style={{
    '--oj-left':(contentInsets?.left ?? 12)+'px', '--oj-bottom':(contentInsets?.bottom ?? 12)+'px',
    '--oj-top':(contentInsets?.top ?? 12)+'px',
  } as CSSProperties}>
    <div ref={host} className="journey-map-canvas" role="region" aria-label={props.labels.map}/>
    {(error || !map) && <div className="journey-map-tile-error" role="status">
      <span>{error ? props.labels.tilesUnavailable : copy('Harita açılıyor…','Opening map…','Po hapet harta…')}</span>
      {error && <button type="button" onClick={() => setRetry(value => value + 1)}>{props.labels.retryTiles}</button>}
    </div>}
  </div>;
}
