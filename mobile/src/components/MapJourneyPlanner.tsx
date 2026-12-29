import { DATE_LOCALES } from "../lib/locale";
import { rememberWalk } from '../lib/homeWalking';
import { translateTuple } from "../lib/locale";
import { formatAppDate } from '../lib/localeFormatting';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as PanelPointerEvent, type MouseEvent as PanelClickEvent, type DragEvent as PanelDragEvent, type RefObject, type CSSProperties } from 'react';
import { useI18n } from '../lib/i18n';
import { Icon } from './Icon';
import { RouteAllowance } from './RouteAllowance';
import { routeAllowanceLabel } from '../lib/routeAllowance';
import { JourneyMap, type JourneyMapRoute } from './JourneyMap';
import { CATEGORY_LABELS } from '../../../lib/travel-assistant/places';
import type { Coordinates } from '../../../lib/travel-assistant/types';
import { TRAVEL_CENTRES } from '../lib/travelAreas';
import { JourneySetupSurvey, type JourneySurveyValues } from './JourneySetupSurvey';
import { generateJourneyPlan, journeyFromAiPlan, loadJourneyPlanQuota, hasPendingJourneyPlan, hasJourneyPlanRecovery, type JourneyPlanQuota } from '../lib/journeyPlanClient';
import { locateForTravel, directionsUrl } from '../lib/travelAssistant';
import { openExternal } from '../lib/native';
import { readSavedPlaces, saveTravelPlace, subscribeSavedPlaces } from '../lib/savedPlaces';
import { syncSavedRoutes } from '../lib/routeSync';
import { prepareJourneySurveySignIn, takeJourneySurveySignIn, clearJourneySignInClaim, rememberJourneyRecoveryScope, readJourneyRecoveryDraft, type JourneySurveyDraft } from '../lib/journeySurveyDraft';
import { createId } from '../lib/id';
import { readMapJourneys, saveMapJourney } from '../lib/mapJourneyStorage';
import { addJourneyStop, moveJourneyStop, reorderJourneyStop, removeJourneyStop, updateJourneyStop, optimizeJourney, journeyDayStops, journeyStopNoteLocale, scheduleJourneyDay, formatJourneyTime, validateMapJourney, decodeStoredMapJourney, type MapJourney, type JourneyPlace, type JourneyLeg, type JourneyStop, type ScheduleIssue } from '../lib/mapJourney';
import { discoverJourneyPlaces, discoveryCentersForRoute, knownJourneyArea, loadWalkingRoute, type DiscoveryGroup, type WalkingRoute, type DiscoveryResponse } from '../lib/mapJourneyClient';
import './map-journey-planner.css';
import { RouteTranslation } from './RouteTranslation';
import { JourneyPlacePhoto } from './JourneyPlacePhoto';
import { SocialPlaceImport } from './SocialPlaceImport';
import { journeyPhotoKey, loadJourneyPhotos } from '../lib/journeyPhotoClient';
import type { JourneyPhoto } from '../../../lib/travel-assistant/journey-types';
import { useActiveTripContext } from '../lib/activeTripContext';
import type { JourneyArea } from '../lib/mapJourneyClient';
import type { NoticeAction } from '../lib/notices';
import { JourneyLiveGuide } from './JourneyLiveGuide';
import { JourneyTour } from './JourneyTour';
import { useJourneyDayStrip } from './useJourneyDayStrip';
import { usesOpenJourneyMap } from '../lib/journeyMapRequest';
import { resumeJourneyDay } from '../lib/journeyProgress';
import type { JourneyMapProps } from './journeyMapTypes';

export type JourneyLinkGuard = { journeyId: string | undefined; leave: (action: () => void) => void };
type Props = { ownerId?: string | null; accessToken: string; initialCity?: string; initialArea?: JourneyArea; cityRequestId?:number; cityNames?:readonly string[]; initialJourney?: MapJourney; initialDay?:number; initialDayRequestId?:number; linkGuardRef?:RefObject<JourneyLinkGuard|null>; tripId?:string; onNotice:(message:string,action?:NoticeAction)=>void; onOpenSaved?:(id?:string)=>void; onClose?:()=>void; onOpenAccount?:()=>void; onUpdateTrip?:(journey:MapJourney)=>Promise<void> };
const groups: DiscoveryGroup[] = ['culture','food','shopping','nature','essentials'];
const groupNames = { culture:['Kültür','Culture','Kulturë'], food:['Yeme & içme','Food & drink','Ushqim & pije'], shopping:['Alışveriş','Shopping','Blerje'], nature:['Doğa','Nature','Natyrë'], essentials:['İhtiyaçlar','Essentials','Nevoja'] };
const groupIcons = {culture:'◈',food:'☕',shopping:'◇',nature:'❧',essentials:'＋'};
const dayColors = ['#175fe6','#b6419b','#008271','#b86100','#744ac2','#b73d42','#1276a1'];

// Drafts survive closing this panel in the same session and are isolated by owner.
// Durable storage and account sync use the existing saved-route system only.
const drafts = new Map<string,MapJourney>();
type DayRoute = WalkingRoute & { stopSignature:string };
const stopSignature = (stops:JourneyStop[]) => JSON.stringify(stops.map(stop=>[stop.id,stop.place.latitude,stop.place.longitude]));
const walkingKey = (stops:JourneyStop[]) => JSON.stringify(stops.map(s=>[s.place.latitude,s.place.longitude]));
type OrderProposal = {
  original: MapJourney; suggested: MapJourney; day: number | null;
  changes: { day:number; before: JourneyStop[]; after: JourneyStop[] }[];
  checking?: boolean; measured?: DayRoute | null; conflict?: boolean;
};

function walkingLegs(stops: JourneyStop[], route: DayRoute): JourneyLeg[] {
  if (route.stopSignature !== stopSignature(stops)) return [];
  return route.legs.flatMap((leg,index) => stops[index+1] ? [{
    fromId:stops[index].id, toId:stops[index+1].id, mode:'walking' as const,
    durationMinutes:leg.durationSeconds/60, sourceUrl:route.sourceUrl, fetchedAt:route.fetchedAt,
  }] : []);
}
type WalkBefore = Pick<DayRoute, 'distanceMeters'|'durationSeconds'|'sourceUrl'|'fetchedAt'> & {day:number; target:string};

// Only compare a permutation of the very same stops. Moving to another day,
// dropping a stop or replacing its location must never look like a saving.
function beforeReorder(previous:MapJourney|null,next:MapJourney,routes:Record<number,DayRoute>):WalkBefore[] {
  if(!previous||previous.id!==next.id||previous.stops.length!==next.stops.length)return [];
  const byId=new Map(previous.stops.map(stop=>[stop.id,stop]));
  const changed=new Set<number>();
  for(const stop of next.stops){
    const before=byId.get(stop.id);
    if(!before||before.day!==stop.day||before.place.id!==stop.place.id||
      before.place.latitude!==stop.place.latitude||before.place.longitude!==stop.place.longitude)return [];
    if(before.order!==stop.order)changed.add(stop.day);
  }
  const result:WalkBefore[]=[];
  for(const day of changed){
    const route=routes[day];
    if(!route||route.stopSignature!==stopSignature(journeyDayStops(previous,day)))return [];
    const {distanceMeters,durationSeconds,sourceUrl,fetchedAt}=route;
    const age=Date.now()-Date.parse(fetchedAt);
    if(!(age>=0 && age<15*60_000))return [];
    result.push({day,distanceMeters,durationSeconds,sourceUrl,fetchedAt,target:stopSignature(journeyDayStops(next,day))});
  }
  return result;
}

function walkDifference(before:WalkBefore[],visible:[string,DayRoute][],activeDay:number|null,locale:keyof typeof DATE_LOCALES) {
  const changes=before.filter(item=>activeDay===null||item.day===activeDay);
  if(!changes.length)return null;
  let seconds=0, meters=0;
  for(const item of changes){
    const route=visible.find(([day])=>Number(day)===item.day)?.[1];
    if(!route||route.sourceUrl!==item.sourceUrl||route.stopSignature!==item.target||
      !(Math.abs(Date.parse(item.fetchedAt)-Date.parse(route.fetchedAt))<15*60_000))return null;
    seconds+=route.durationSeconds-item.durationSeconds;
    meters+=route.distanceMeters-item.distanceMeters;
  }
  if(!Number.isFinite(seconds)||!Number.isFinite(meters))return null;
  const format=(value:number)=>value.toLocaleString(DATE_LOCALES[locale],{signDisplay:'exceptZero',maximumFractionDigits:0});
  const duration=Math.abs(seconds)<60 ? format(seconds)+' '+({tr:'sn',en:'s',sq:'s',ro:'s'})[locale]
    : format(seconds/60)+' '+(locale==='tr'?'dk':'min');
  const title={tr:'Önceki sıraya göre yürüyüş',en:'Walk vs. previous order',sq:'Ecja krahasuar me rendin e mëparshëm',ro:'Mers pe jos față de ordinea anterioară'}[locale];
  return `${title} · ${duration} · ${format(meters)} m`;
}
const surveyDraft=(values:JourneySurveyValues):JourneySurveyDraft=>({step:3,query:values.area.name,area:values.area,dayText:String(values.dayCount),dateMode:values.startDate?'specific':'flexible',startDate:values.startDate||'',firstDayStartTime:values.firstDayStartTime||'',party:values.party,budget:values.budget,pace:values.pace,walking:values.walking,interests:values.interests,notes:values.notes});
function uniquePlaces(places:JourneyPlace[]) { return [...new Map(places.map(place => [place.id,place])).values()]; }
function photoBatchKey(places:JourneyPlace[]) {
  return JSON.stringify(places.filter(place=>!place.imageUrl)
    .map(({id,name,latitude,longitude,sourceUrl})=>({id,name,latitude,longitude,sourceUrl})));
}
function guideSnapshot(value:MapJourney) { return JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item); }

type PanelGlide = {panel:HTMLElement; frame:number; height:number};
type PanelPosition = {
  top:number; tab:'plan'|'discover'; day:number|null;
  place?:string; edit?:boolean; offset?:number; original?:MapJourney;
};
function sidewaysSwipe(start:{x:number;y:number},event:PanelPointerEvent){
  return Math.abs(start.x-event.clientX)>Math.max(8,Math.abs(start.y-event.clientY));
}
// A fast swipe on a handle can start a browser fling which eats the next
// button tap. Listen only on the active handle, never on the scroll body.
function guardPanelSwipe(handle:HTMLElement, startY:number){
  const move=(event:TouchEvent)=>{
    if(event.cancelable && event.touches.length===1 && Math.abs(event.touches[0].clientY-startY)>=4)event.preventDefault();
  };
  handle.addEventListener('touchmove',move,{passive:false});
  return ()=>handle.removeEventListener('touchmove',move);
}
function clearPanelLayer(panel:HTMLElement){
  panel.classList.remove('is-dragging');
  panel.style.removeProperty('--mj-drag-y');
}
// Share the finger's transform with the native map clip. A CSS height transition
// would reflow the itinerary on every frame and leave the map a frame behind.
function glidePanel(panel:HTMLElement,from:number,glide:RefObject<PanelGlide|null>,measurePanel:RefObject<(()=>void)|null>){
  if(!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches)return;
  const to=panel.getBoundingClientRect().height;
  if(Math.abs(to-from)<1)return;
  panel.classList.add('is-dragging');
  const max=panel.getBoundingClientRect().height;
  const motion={panel,frame:0,height:from};
  glide.current=motion;
  const start=performance.now();
  const duration=Math.min(210,120+Math.abs(to-from)*.2);
  const draw=(now:number)=>{
    if(glide.current!==motion)return;
    const progress=Math.max(0,(now-start)/duration);
    if(progress>=1){
      glide.current=null;
      clearPanelLayer(panel);
      measurePanel.current?.();
      return;
    }
    motion.height=to+(from-to)*(1-progress)**3;
    panel.style.setProperty('--mj-drag-y',Math.max(0,max-motion.height)+'px');
    motion.frame=requestAnimationFrame(draw);
  };
  draw(start);
}

export function MapJourneyPlanner(props:Props) {
  // An account switch remounts the complete editor, including all async fences.
  const cityRequest = Number.isSafeInteger(props.cityRequestId) && props.cityRequestId! > 0 ? `:city-request:${props.cityRequestId}` : '';
  return <JourneyEditor key={`${props.ownerId || 'guest'}:${props.initialJourney?.id || (props.initialArea ? `area:${props.initialArea.latitude}:${props.initialArea.longitude}` : props.initialCity || 'draft')}${cityRequest}`} {...props}/>;
}

function JourneyEditor({ownerId,accessToken,initialCity,initialArea,cityRequestId,cityNames,initialJourney,initialDay,initialDayRequestId,linkGuardRef,tripId,onNotice,onOpenSaved,onClose,onOpenAccount,onUpdateTrip}:Props) {
  const activeTrip = useActiveTripContext(ownerId);
  const {copy,locale} = useI18n();
  const owner = ownerId || 'guest';
  const entryScope = initialJourney?.id || (initialArea ? `area:${initialArea.latitude}:${initialArea.longitude}` : initialCity ? `city:${initialCity.slice(0,120)}` : activeTrip ? `trip:${activeTrip.tripId}` : 'new');
  const draftOwner = `${owner}:${entryScope}`;
  const explicitCityEntry = Number.isSafeInteger(cityRequestId) && cityRequestId! > 0;
  const [journey,setJourney] = useState<MapJourney|null>(() => {
    const saved = decodeStoredMapJourney(initialJourney); if (saved) return saved;
    const cached = drafts.get(draftOwner);
    const knownCached = cached && knownJourneyArea(cached.city), knownTarget = initialArea && knownJourneyArea(initialArea.name);
    const sameKnownCity = knownCached && knownTarget && knownCached.latitude === knownTarget.latitude && knownCached.longitude === knownTarget.longitude;
    const sameCatalogCity = cityNames && cached && initialArea && cityNames.some(name => name.localeCompare(cached.city, undefined, { sensitivity: 'base' }) === 0)
      && cityNames.some(name => name.localeCompare(initialArea.name, undefined, { sensitivity: 'base' }) === 0);
    if (cached && explicitCityEntry && initialArea && !(cached.center.latitude === initialArea.latitude && cached.center.longitude === initialArea.longitude
      || cached.city.trim().localeCompare(initialArea.name.trim(), undefined, { sensitivity: 'base' }) === 0 || sameKnownCity || sameCatalogCity)) return null;
    return cached || null;
  });
  const [undo,setUndo] = useState<MapJourney|null>(null);
  const [exporting, setExporting] = useState(false);
  const [step,setStep] = useState<'setup'|'map'>(() => initialJourney && validateMapJourney(initialJourney) ? 'map':'setup');
  const [surveyValues,setSurveyValues]=useState<JourneySurveyValues|undefined>(()=>journey?.planning?{area:{...journey.center,name:journey.city},dayCount:journey.dayCount,startDate:journey.startDate,firstDayStartTime:journey.firstDayStartTime,...journey.planning.preferences}:undefined);
  const [signInSurvey,setSignInSurvey]=useState<ReturnType<typeof takeJourneySurveySignIn>>(null);
  const signInHandled=useRef<string|null>(null);
  const [recoverySurvey,setRecoverySurvey]=useState(()=>!explicitCityEntry&&hasPendingJourneyPlan(ownerId)?readJourneyRecoveryDraft(ownerId):null);
  const [surveyScope,setSurveyScope]=useState(signInSurvey?.scope || initialJourney?.id || recoverySurvey?.scope || entryScope);
  useEffect(()=>{
    if(explicitCityEntry||!ownerId||initialJourney||signInHandled.current===ownerId)return;
    signInHandled.current=ownerId;
    const pending=takeJourneySurveySignIn(ownerId);
    if(pending){setSignInSurvey(pending);setSurveyScope(pending.scope);setSurveyValues(undefined);}
  },[ownerId,initialJourney,explicitCityEntry]);
  const [generating,setGenerating]=useState(false);
  const [generationError,setGenerationError]=useState('');
  const generation=useRef(0);
  const generationController=useRef<AbortController|null>(null);
  const quotaIdentity=ownerId&&accessToken?`${ownerId}:${accessToken}`:'';
  const [quotaRefresh,setQuotaRefresh]=useState(0);
  const [quotaState,setQuotaState]=useState<{identity:string;state:'loading'|'ready'|'error'|'sign-in';data?:JourneyPlanQuota}>({identity:quotaIdentity,state:'loading'});
  const quota=quotaState.identity===quotaIdentity&&quotaState.state==='ready'&&quotaState.data?quotaState.data:null;
  const needsSignIn=!quotaIdentity||quotaState.identity===quotaIdentity&&quotaState.state==='sign-in';
  const pendingRecovery=step==='setup' && hasPendingJourneyPlan(ownerId);
  const recoveryAvailable=pendingRecovery&&(!explicitCityEntry||recoverySurvey?.scope===surveyScope||signInSurvey?.scope===surveyScope);
  const [bookmarks,setBookmarks] = useState(()=>readSavedPlaces(ownerId));
  const [savedJourneys,setSavedJourneys] = useState(()=>readMapJourneys(ownerId));
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [activeDay,setActiveDay] = useState<number|null>(()=>Number.isInteger(initialDay)&&initialDay!>=1&&initialDay!<=(journey?.dayCount||0)?initialDay!:journey?resumeJourneyDay(ownerId,journey):1);
  const [presentation,setPresentation]=useState<'preview'|'ready'|'editor'>('ready');
  const useOpenMap = usesOpenJourneyMap();
  const showTour=!!journey?.planning && presentation!=='editor' && !!activeDay;
  const dayStrip=useJourneyDayStrip(activeDay,step==='map'&&!showTour,locale);
  const [tab,setTab] = useState<'plan'|'discover'>('plan');
  const [category,setCategory] = useState<DiscoveryGroup>('shopping');
  const [kind,setKind] = useState('');
  const [found,setFound] = useState<JourneyPlace[]>([]);
  const [searchMeta,setSearchMeta] = useState('');
  const [selectedId,setSelectedId] = useState<string|null>(null);
  const [photos,setPhotos] = useState<Record<string,JourneyPhoto>>({});
  const [mapCenter,setMapCenter] = useState<Coordinates>(journey?.center || knownJourneyArea(initialCity || '') || TRAVEL_CENTRES[0]);
  const [panelHeight,setPanelHeight] = useState(0);
  useEffect(()=>{
    if(!Number.isInteger(initialDay)||initialDay!<1||initialDay!>(initialJourney?.dayCount||0))return;
    setActiveDay(initialDay!);setPresentation('ready');setTab('plan');setPanelHeight(49);setSelectedId(null);
  },[initialDay,initialDayRequestId,initialJourney?.id]);
  const [mapInsets,setMapInsets] = useState({top:130,right:12,bottom:120,left:12});
  const [routes,setRoutes] = useState<Record<number,DayRoute>>({});
  const [previousWalks,setPreviousWalks] = useState<WalkBefore[]>([]);
  const [proposal,setProposal] = useState<OrderProposal|null>(null);
  const proposalRequest = useRef<AbortController|null>(null);
  const [routeStatus,setRouteStatus] = useState<'idle'|'loading'|'ready'|'unavailable'>('idle');
  const [routeRetry,setRouteRetry] = useState(0);
  const [saveStatus,setSaveStatus] = useState('');
  const [saveBusy,setSaveBusy] = useState(false);
  const [confirmClose,setConfirmClose] = useState(false);
  const [closeError,setCloseError] = useState('');
  const [baseline,setBaseline] = useState<MapJourney|null>(()=>decodeStoredMapJourney(initialJourney));
  const baselineRef = useRef(baseline);
  const dirty = useMemo(()=>!!journey && JSON.stringify(journey) !== JSON.stringify(baseline),[journey,baseline]);
  const editorRoot = useRef<HTMLDivElement>(null);
  const pendingAction = useRef<(()=>void)|null>(null);
  const stayButton = useRef<HTMLButtonElement>(null);
  const promptOpener = useRef<HTMLElement|null>(null);
  const viewport = useRef<Coordinates>(mapCenter);
  const alive = useRef(true);
  const operation = useRef(0);
  const request = useRef<AbortController|null>(null);
  const routeCache = useRef(new Map<string,WalkingRoute>());
  const saving = useRef(false);
  const workspace = useRef<HTMLDivElement>(null);
  const panelScroll = useRef<HTMLDivElement>(null);
  // A mode switch replaces the focused button. Continue keyboard navigation
  // in the new panel, without moving focus on initial loads.
  const transferPanelFocus=useRef(false);
  function rememberPanelFocus(){
    transferPanelFocus.current=!!workspace.current?.querySelector('button:focus');
  }
  useLayoutEffect(()=>{
    if(!transferPanelFocus.current)return;
    transferPanelFocus.current=false;
    const selector=showTour?'.jt-handle':'.mj-panel-tabs button[aria-pressed=true]';
    workspace.current?.querySelector<HTMLButtonElement>(selector)?.focus({preventScroll:true});
  },[showTour]);
  const returnToList = useRef<PanelPosition|null>(null);
  const previousTab = useRef<PanelPosition|null>(null);
  const restorePanel = useRef<PanelPosition|null>(null);
  const drag = useRef<{
    panel:HTMLElement; pointer:number; x:number; y:number; lastY:number; peak:number; limit:number; live:number; painted:number; frame:number; max:number; interrupted:boolean;
    sideways?:boolean;
    releaseTouch?:()=>void;
  }|null>(null);
  const suppressRowTap = useRef(false);
  const measurePanel = useRef<(()=>void)|null>(null);
  const releasedAtLimit = useRef(false);

  const glide=useRef<PanelGlide|null>(null);
  const glideFrom=useRef(0);

  function changePanelHeight(next:number,from?:number){
    if(next===panelHeight)return;
    const panel=workspace.current?.querySelector<HTMLElement>('.mj-panel');
    if(panel && !showTour && !drag.current)glideFrom.current=from??glide.current?.height??panel.getBoundingClientRect().height;
    setPanelHeight(next);
  }

  function promptToSave(action:(()=>void)|null){
    const focused=typeof document!=='undefined' ? document.activeElement : null;
    const root=workspace.current || editorRoot.current;
    promptOpener.current=focused && focused instanceof HTMLElement && root?.contains(focused)
      ? focused : root?.querySelector<HTMLButtonElement>('.mj-exit') ?? null;
    pendingAction.current=action;
    setCloseError('');
    setConfirmClose(true);
  }

  function closePlace(){
    const list=returnToList.current;
    returnToList.current=null;
    restorePanel.current=list;
    // Only an entry opened from the all-days list returns to Overview.
    // Map selections and moves between individual days follow the pin.
    if(list?.tab==='plan' && list.day===null && list.offset!==undefined)setActiveDay(null);
    setSelectedId(null);
    setPanelHeight(height=>height||49);
  }

  function selectPanelTab(next:typeof tab){
    if(next!==tab){
      restorePanel.current=previousTab.current;
      previousTab.current={top:panelScroll.current?.scrollTop??0,tab,day:activeDay};
    }
    setTab(next);
    // Open a compact panel, but never move an expanded tab row out from
    // under the finger and put the floating map search in its place.
    if(panelHeight<49)changePanelHeight(49);
  }
  useLayoutEffect(()=>{
    const from=glideFrom.current;
    glideFrom.current=0;
    const panel=from && !showTour && workspace.current?.querySelector<HTMLElement>('.mj-panel');
    if(panel)glidePanel(panel,from,glide,measurePanel);
    return ()=>{
      const motion=glide.current;
      if(!motion)return;
      cancelAnimationFrame(motion.frame);
      clearPanelLayer(motion.panel);
      glide.current=null;
    };
  },[panelHeight,showTour,step]);

  // Lay out the scroll area once, then slide the same layer under the finger.
  // Neither the photo nor the itinerary needs to reflow for each pointer sample.
  function beginDrag(e:PanelPointerEvent<HTMLDivElement>){
    const panel=e.currentTarget.parentElement;
    if(!panel || drag.current || !e.isPrimary || e.button!==0)return;
    suppressRowTap.current=false;
    // A new touch takes over at the visible edge, not the full-size drag layer.
    const interrupted=glide.current;
    if(interrupted){cancelAnimationFrame(interrupted.frame);glide.current=null;}
    const height=interrupted?.height??panel.getBoundingClientRect().height;
    const target=(e.target as Element).closest('button')??e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const releaseTouch=e.pointerType==='touch'?guardPanelSwipe(e.currentTarget,e.clientY):undefined;
    drag.current={panel,pointer:e.pointerId,x:e.clientX,y:e.clientY,lastY:e.clientY,peak:height,live:height,painted:height,limit:workspace.current?.clientHeight||600,frame:0,max:0,interrupted:!!interrupted,releaseTouch};
  }
  function resizePanel(e:PanelPointerEvent<HTMLDivElement>){
    const d=drag.current;
    if(!d || d.pointer!==e.pointerId)return;
    // Lock the initial direction before requesting a layer. A horizontal
    // swipe across the tabs must not become a click or a vertical resize.
    if(!d.max && !d.frame){
      if(sidewaysSwipe(d,e))d.sideways=true;
      if(d.sideways||Math.abs(d.y-e.clientY)<4)return;
    }
    // Discard travel past either edge. Reversing direction must move the
    // sheet immediately, even when several samples arrive before paint.
    d.live=Math.min(d.max||Infinity,Math.max(88,d.live+d.lastY-e.clientY));
    d.lastY=e.clientY;
    if(!d.max)d.peak=Math.max(d.peak,d.live);
    if(d.frame || (d.max && d.live===d.painted))return;
    d.frame=requestAnimationFrame(()=>{
      d.frame=0;
      if(drag.current!==d)return;
      if(!d.max){
        d.panel.classList.add('is-dragging');
        d.max=d.panel.getBoundingClientRect().height;
        // The first samples may have reversed before the CSS limit was known.
        d.live=Math.max(88,d.live-Math.max(0,d.peak-d.max));
        suppressRowTap.current=true;
      }else if(d.live===d.painted)return;
      d.painted=d.live;
      d.panel.style.setProperty('--mj-drag-y',(d.max-d.painted)+'px');
    });
  }
  function finishDrag(e:PanelPointerEvent<HTMLDivElement>){
    const d=drag.current;
    if(!d || d.pointer!==e.pointerId)return;
    drag.current=null;
    d.releaseTouch?.();
    if(d.frame)cancelAnimationFrame(d.frame);
    clearPanelLayer(d.panel);
    if(e.type==='pointerup'){
      if(d.sideways||(!d.max&&!d.frame&&sidewaysSwipe(d,e))){
        suppressRowTap.current=true;
      }else if(!d.max && Math.abs(e.clientY-d.y)<4){
        if(e.currentTarget.classList.contains('mj-drag')){
          changePanelHeight(panelHeight?0:62,d.painted);
          return;
        }
      }
      else {
        suppressRowTap.current=true;
        const px=Math.min(d.max||d.limit*.86,d.live+d.lastY-e.clientY);
        const next=px<112 ? 0 : 100*px/d.limit;
        if(next!==panelHeight){
          releasedAtLimit.current=!!d.max && d.max-px<.5;
          // The final pointer sample may never have reached the display.
          // Settle from the painted edge, including at CSS height limits.
          changePanelHeight(next,d.painted);
          return;
        }
      }
    }
    if(d.max||d.interrupted)glidePanel(d.panel,d.painted,glide,measurePanel);
  }
  const gripHandlers={
    onPointerDown:beginDrag,onPointerMove:resizePanel,onPointerUp:finishDrag,onPointerCancel:finishDrag,onLostPointerCapture:finishDrag,
    // WebKit can start dragging a stray selection before the first frame,
    // stealing both the remaining moves and the release from this handle.
    onDragStart(event:PanelDragEvent<HTMLDivElement>){event.preventDefault();},
  };
  const dragHandlers={
    ...gripHandlers,
    onClickCapture(event:PanelClickEvent<HTMLDivElement>){
      // Dragging across a tab or Back must not also activate it. Keyboard clicks have detail 0.
      if(suppressRowTap.current && event.detail>0){event.preventDefault();event.stopPropagation();}
    },
  };
  const savedCurrent = useRef(journey);

  useEffect(()=>{
    const root=workspace.current;if(step!=='map'||!root)return;
    const measure=()=>{
      if(glide.current||drag.current?.panel.classList.contains('is-dragging'))return;
      const box=root.getBoundingClientRect();if(!box.width||!box.height)return;
      const toolbar=root.querySelector('.mj-topbar')?.getBoundingClientRect();
      const tabs=root.querySelector('.mj-day-tabs')?.getBoundingClientRect();
      const panel=root.querySelector('.mj-panel')?.getBoundingClientRect();
      if(toolbar)root.style?.setProperty('--mj-toolbar-bottom',`${toolbar.bottom-box.top+10}px`);
      if(panel)root.style?.setProperty('--mj-panel-size',`${panel.height}px`);
      const widePanel=Boolean(panel&&panel.width>box.width*.7);
      const next={top:Math.max(12,Math.round((tabs?.bottom??toolbar?.bottom??box.top)-box.top+12)),right:12,
        bottom:widePanel&&panel?Math.max(12,Math.round(box.bottom-panel.top+12)):24,
        left:panel&&!widePanel?Math.max(12,Math.round(panel.right-box.left+12)):12};
      setMapInsets(previous=>Object.keys(next).every(key=>previous[key as keyof typeof next]===next[key as keyof typeof next])?previous:next);
    };
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;
    const observe=()=>{root.querySelectorAll('.mj-topbar,.mj-day-tabs,.mj-panel').forEach(element=>observer?.observe(element));measure();};
    observer?.observe(root);observe();
    measurePanel.current=measure;
    const controls=typeof MutationObserver==='function'&&showTour?new MutationObserver(observe):undefined;
    // Only the panel, toolbar and day bar affect the visible rectangle. Pin
    // changes inside the map must not force layout on every animation frame.
    const stage=root.querySelector('.jt-stage');
    if(stage)controls?.observe(stage,{childList:true});
    window.addEventListener('resize',measure);
    return()=>{
      controls?.disconnect();observer?.disconnect();window.removeEventListener('resize',measure);
      measurePanel.current=null;releasedAtLimit.current=false;
      if(drag.current?.frame)cancelAnimationFrame(drag.current.frame);
      drag.current?.releaseTouch?.();
      drag.current=null;
    };
  },[step,showTour]);

  // The drag layer already has its maximum CSS height. A release at that
  // limit cannot trigger ResizeObserver, so resync once after React commits.
  useEffect(()=>{
    if(releasedAtLimit.current){
      releasedAtLimit.current=false;
      measurePanel.current?.();
    }
  },[panelHeight]);

  useEffect(()=>{alive.current=true;return()=>{alive.current=false;operation.current++;request.current?.abort();};},[]);
  useEffect(()=>{
    const sheet=(step==='map'?workspace.current:editorRoot.current)?.closest('.sheet');
    const beforeClose=(event:Event)=>{
      if(event.target!==sheet)return;
      if(step==='map' && !showTour && selectedId && !confirmClose){
        event.preventDefault();
        closePlace();
        return;
      }
      if(!dirty)return;
      event.preventDefault();
      if(!confirmClose)promptToSave(onClose || null);
    };
    sheet?.addEventListener('sheet:before-close',beforeClose);
    return()=>sheet?.removeEventListener('sheet:before-close',beforeClose);
  },[dirty,onClose,step,showTour,selectedId,confirmClose]);
  useLayoutEffect(()=>{
    if(confirmClose){
      stayButton.current?.focus({preventScroll:true});
      return;
    }
    const opener=promptOpener.current;
    promptOpener.current=null;
    if(opener?.isConnected)opener.focus({preventScroll:true});
  },[confirmClose]);
  useEffect(()=>{
    if(!dirty)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);
  useEffect(()=>{if(journey&&!onUpdateTrip) drafts.set(draftOwner,journey);savedCurrent.current=journey;},[journey,draftOwner,onUpdateTrip]);
  useEffect(()=>subscribeSavedPlaces(()=>setBookmarks(readSavedPlaces(ownerId)),ownerId),[ownerId]);
  useEffect(()=>{if(step!=='map'){operation.current++;request.current?.abort();setBusy(false);}},[step]);
  useEffect(()=>{generation.current++;generationController.current?.abort();generationController.current=null;setGenerating(false);setGenerationError('');return()=>{generation.current++;generationController.current?.abort();};},[locale,accessToken]);
  useEffect(()=>{
    if(step!=='setup'||!quotaIdentity)return;
    let current=true;const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    setQuotaState({identity:quotaIdentity,state:'loading'});
    void loadJourneyPlanQuota(accessToken,controller.signal).then(data=>{
      if(!current)return;
      setQuotaState({identity:quotaIdentity,state:'ready',data});
      timer=setTimeout(()=>{if(current)setQuotaRefresh(value=>value+1);},Math.max(1,Date.parse(data.resetAt)-Date.now()+500));
    }).catch(failure=>{
      if(!current)return;
      const code=failure&&typeof failure==='object'&&'code' in failure?String(failure.code):'';
      setQuotaState({identity:quotaIdentity,state:['unauthorized','plan_sign_in'].includes(code)?'sign-in':'error'});
    });
    return()=>{current=false;controller.abort();if(timer)clearTimeout(timer);};
  },[quotaIdentity,accessToken,quotaRefresh,step]);
  const names = (group:DiscoveryGroup) => translateTuple(locale, groupNames[group]);
  const dayName = (day:number) => copy(`${day}. gün`,`Day ${day}`,`Dita ${day}`);
  const label = (place:JourneyPlace) => translateTuple(locale, CATEGORY_LABELS[place.category]) || place.category;
  const withPhoto = useMemo(()=>(place:JourneyPlace):JourneyPlace=>{
    const image=!place.imageUrl && photos[journeyPhotoKey(place)];
    return image?{...place,...image}:place;
  },[photos]);
  const selectedStop = journey?.stops.find(stop=>stop.place.id===selectedId);
  const selectedRaw = selectedStop?.place || found.find(place=>place.id===selectedId);
  const selectedPlace = selectedRaw ? withPhoto(selectedRaw) : undefined;
  const displayed = useMemo(()=>found.filter(place=>!kind || place.category===kind).map(withPhoto),[found,kind,withPhoto]);
  const mapStops = useMemo(()=>journey?.stops
    .filter(stop=>!useOpenMap || !stop.place.id.startsWith('apple/'))
    .map(stop=>({...withPhoto(stop.place),day:stop.day,order:stop.order+1})) ?? [],[journey,useOpenMap,withPhoto]);
  // Keep the batch stable when moving between stops on the same day.
  const dayPhotos = useMemo(()=>{
    const places=uniquePlaces(journey?.stops.filter(stop=>stop.day===(activeDay || 1)).map(stop=>stop.place) ?? []);
    return {places,key:photoBatchKey(places)};
  },[journey,activeDay]);
  const photoRequestKey = selectedRaw && !selectedRaw.imageUrl && !dayPhotos.places.some(place=>place.id===selectedId)
    ? photoBatchKey([...dayPhotos.places,selectedRaw]) : dayPhotos.key;
  useEffect(()=>{
    if(step!=='map'||photoRequestKey==='[]')return;
    let current=true;const controller=new AbortController();
    void loadJourneyPhotos(JSON.parse(photoRequestKey),locale,controller.signal).then(result=>{
      if(current&&result.size)setPhotos(previous=>{
        if([...result].every(([key,value])=>previous[key]===value))return previous;
        return {...previous,...Object.fromEntries(result)};
      });
    }).catch(()=>{/* Photos cannot block the editor. */});
    return()=>{current=false;controller.abort();};
  },[step,photoRequestKey,locale]);
  const daysArray = useMemo(()=>Array.from({length:journey?.dayCount || 1},(_,i)=>i+1),[journey?.dayCount]);
  const routeKey = useMemo(()=>journey ? JSON.stringify(daysArray.map(day=>journeyDayStops(journey,day)
    .map(stop=>[stop.id,stop.place.latitude,stop.place.longitude]))) : '',[daysArray,journey]);
  const routeSnapshot = useRef(journey);
  const routePriority = useRef(activeDay);
  // The open walking provider receives just one user-selected day. The
  // overview may reuse cached paths but must never fan out a multi-day plan.
  const requestedOpenDay = useOpenMap ? activeDay : undefined;
  useEffect(()=>{routeSnapshot.current=journey;},[journey]);
  useEffect(()=>{routePriority.current=activeDay;},[activeDay]);
  useEffect(()=>{
    const current=routeSnapshot.current;if(step!=='map'||!current)return;
    const controller=new AbortController();let active=true;
    const result:Record<number,DayRoute>={};let failed=false;
    const pending:{day:number;stops:JourneyStop[];key:string}[]=[];
    for(let day=1;day<=current.dayCount;day++) {
      const stops=journeyDayStops(current,day);if(stops.length<2)continue;
      if(useOpenMap && stops.some(s=>s.place.id.startsWith('apple/'))){failed=true;continue;}
      if(stops.length>20){failed=true;continue;}
      const key=walkingKey(stops);
      const cached=routeCache.current.get(key);
      const age=cached?Date.now()-Date.parse(cached.fetchedAt):Infinity;
      if(cached&&age>=0&&age<15*60_000)result[day]={...cached,stopSignature:stopSignature(stops)};
      else if(!useOpenMap || day===requestedOpenDay)pending.push({day,stops,key});
    }
    // Restore every unchanged day before starting requests, including cached days
    // behind a slow day. Switching tabs only reprioritizes the remaining queue.
    setRoutes({...result});setRouteStatus(pending.length?'loading':failed?'unavailable':'ready');
    const work=async()=>{
      while(active&&pending.length) {
        const priority=pending.findIndex(item=>item.day===routePriority.current);
        const {day,stops,key}=pending.splice(priority<0?0:priority,1)[0];
        try {
          const route = await loadWalkingRoute(stops.map(s=>s.place),controller.signal);
          if(!active)return;
          if(route.profile!=='foot-walking'||route.legs.length!==stops.length-1)throw new Error('invalid');
          if(routeCache.current.size>=30)routeCache.current.delete(routeCache.current.keys().next().value!);
          routeCache.current.set(key,route);result[day]={...route,stopSignature:stopSignature(stops)};
          rememberWalk(ownerId,current,stops,route);
          setRoutes({...result});
        }catch{if(!active)return;failed=true;}
      }
    };
    void Promise.all(Array.from({length:Math.min(2,pending.length)},()=>work())).then(()=>{
      if(active)setRouteStatus(failed?'unavailable':'ready');
    });
    return()=>{active=false;controller.abort();};
  },[routeKey,routeRetry,step,requestedOpenDay,ownerId]);
  const legs:JourneyLeg[]=useMemo(()=>journey?Object.entries(routes).flatMap(([day,route])=>
    walkingLegs(journeyDayStops(journey,Number(day)),route)) : [],[journey,routes]);
  const matchingRoutes = useMemo(()=>Object.entries(routes).filter(([day,route])=>journey
    && (!useOpenMap || route.sourceUrl!=='https://maps.apple.com/')
    && route.stopSignature===stopSignature(journeyDayStops(journey,Number(day)))),[routes,journey,useOpenMap]);
  const mapRoutes:JourneyMapRoute[]=useMemo(()=>matchingRoutes.flatMap(([day,route])=>{
    const paths=route.geometry.type==='MultiLineString'?route.geometry.coordinates:[route.geometry.coordinates];
    return paths.map((path,index)=>({id:`${day}:${index}`,day:Number(day),coordinates:path.map(([lon,lat]):[number,number]=>[lat,lon])}));
  }),[matchingRoutes]);
  const visibleRoutes=matchingRoutes.filter(([day])=>activeDay===null||Number(day)===activeDay);
  const visibleDays=activeDay?[activeDay]:daysArray;
  const showSchedule=step==='map' && (showTour || (!selectedRaw && tab==='plan'));
  const schedules=useMemo(()=>{
    if(!showSchedule || !journey)return new Map<number,ReturnType<typeof scheduleJourneyDay>>();
    return new Map((activeDay?[activeDay]:daysArray).map(day=>[day,scheduleJourneyDay(journey,day,legs)]));
  },[showSchedule,journey,activeDay,daysArray,legs]);
  const eligibleDays=journey?visibleDays.filter(day=>journeyDayStops(journey,day).length>=2):[];
  const walkingMeters=visibleRoutes.reduce((sum,[,route])=>sum+route.distanceMeters,0);
  const walkingSeconds=visibleRoutes.reduce((sum,[,route])=>sum+route.durationSeconds,0);
  const walkingDistance=(walkingMeters/1000).toLocaleString(DATE_LOCALES[locale],{maximumFractionDigits:1,minimumFractionDigits:1});
  const walkingSource=[...new Set(visibleRoutes.map(([,route])=>route.attribution))].join(' · ');
  const walkingChange=undo&&showSchedule ? walkDifference(previousWalks,visibleRoutes,activeDay,locale) : null;
  const suggestion = proposal?.original === journey && proposal?.day === activeDay ? proposal : null;
  const before = suggestion && activeDay ? beforeReorder(journey, suggestion.suggested, routes) : [];
  const difference = suggestion?.measured && activeDay ?
    walkDifference(before, [[String(activeDay), suggestion.measured]], activeDay, locale) : null;
  const orderText = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  useEffect(() => {
    setProposal(null);
    return () => { proposalRequest.current?.abort(); proposalRequest.current = null; };
  }, [journey, activeDay, selectedId, tab, step, showTour, confirmClose]);

  function dismissProposal() {
    proposalRequest.current?.abort();
    proposalRequest.current = null;
    setProposal(null);
  }
  function previewOrder() {
    if (!journey) return;
    try {
      const suggested = optimizeJourney(journey, activeDay || undefined, legs);
      const changes = visibleDays.flatMap(day => {
        const before = journeyDayStops(journey, day), after = journeyDayStops(suggested, day);
        return before.some((stop,i)=>stop.id!==after[i].id) ? [{ day, before, after }] : [];
      });
      setProposal({original:journey, suggested, day:activeDay, changes});
    } catch {
      setError(orderText("Sıra önerisi oluşturulamadı.", "Could not suggest an order.", "Nuk u propozua dot rendi.", "Nu s-a putut propune o ordine."));
    }
  }
  // Request a single day's proposed walk only after the traveller asks for it.
  // Keep preview geometry away from the actual map until the edit is accepted.
  async function measureProposal() {
    if (!suggestion || !activeDay || !before.length || proposalRequest.current) return;
    const stops = suggestion.changes[0].after;
    if (stops.length > 20 || (useOpenMap && stops.some(s=>s.place.id.startsWith('apple/')))) return;
    const key = walkingKey(stops);
    const controller = new AbortController();
    proposalRequest.current = controller;
    setProposal({...suggestion, checking:true});
    try {
      const cached = routeCache.current.get(key);
      const age = cached ? Date.now() - Date.parse(cached.fetchedAt) : Infinity;
      const result = cached && age>=0 && age<15*60_000 ? cached :
        await loadWalkingRoute(stops.map(s=>s.place), controller.signal);
      if (controller.signal.aborted) return;
      const measured = {...result, stopSignature:stopSignature(stops)};
      if (result.profile!=='foot-walking' || result.legs.length !== stops.length-1 ||
          !walkDifference(before, [[String(activeDay), measured]], activeDay, locale)) throw new Error();
      const old = schedules.get(activeDay);
      const next = scheduleJourneyDay(suggestion.suggested, activeDay, walkingLegs(stops, measured));
      const conflict = next.stops.some(stop=>stop.issues.some(issue=>
        ['reservation-conflict','closed','outside-day'].includes(issue) &&
        !old?.stops.find(previous=>previous.stopId===stop.stopId)?.issues.includes(issue)));
      if (routeCache.current.size>=30) routeCache.current.delete(routeCache.current.keys().next().value!);
      routeCache.current.set(key,result);
      setProposal({...suggestion, measured, conflict});
    } catch {
      if (!controller.signal.aborted) setProposal({...suggestion, measured:null});
    } finally {
      if (proposalRequest.current === controller) proposalRequest.current = null;
    }
  }

  function openJourney(next:MapJourney,saved=false) {
    operation.current++;request.current?.abort();setBusy(false);
    returnToList.current=previousTab.current=restorePanel.current=null;
    setRoutes({});setRouteStatus('idle');
    viewport.current=next.center;
    setJourney(next);setUndo(null);setStep('map');setMapCenter(next.center);setActiveDay(saved?resumeJourneyDay(ownerId,next):1);setPresentation(saved?'ready':'preview');
    setSelectedId(null);setFound([]);setSearchMeta('');setKind('');setTab('plan');
    setNotice('');setError('');setSaveStatus('');setPanelHeight(0);
    if(saved){baselineRef.current=next;setBaseline(next);}
  }

  function guard(action:()=>void) {
    if(!dirty){action();return;}
    promptToSave(action);
  }
  // External destinations use the same save/discard decision as the back button.
  // Publish only committed state, including the latest in-progress edits.
  useLayoutEffect(() => {
    if (!linkGuardRef) return;
    linkGuardRef.current = { journeyId: journey?.id, leave: guard };
    return () => { linkGuardRef.current = null; };
  });
  function finishClose(discard=false) {
    promptOpener.current=null;
    if(discard){
      if(!onUpdateTrip){if(baselineRef.current)drafts.set(draftOwner,baselineRef.current);else drafts.delete(draftOwner);}
      setJourney(baselineRef.current);setUndo(null);
    }
    const action=pendingAction.current;pendingAction.current=null;setConfirmClose(false);action?.();
  }

  function begin() {request.current?.abort();const controller=new AbortController();request.current=controller;const id=++operation.current;setBusy(true);setError('');return {controller,id};}
  function current(id:number) {return alive.current&&operation.current===id;}
  function change(next:MapJourney) {
    if(next===journey)return;
    setPreviousWalks(beforeReorder(journey,next,routes));
    setUndo(journey);setJourney(next);setSaveStatus('');setNotice('');
  }
  function safeChange(action:()=>MapJourney) {try{change(action());}catch{setError(copy('Değişiklik uygulanamadı. Gün, süre ve saat alanlarını kontrol et.','Change could not be applied. Check the day, duration and time.','Ndryshimi nuk u zbatua. Kontrollo ditën, kohëzgjatjen dhe orën.'));}}
  function cancelGeneration() {
    generation.current++;generationController.current?.abort();generationController.current=null;setGenerating(false);
  }
  async function generate(values:JourneySurveyValues,requestLocale=locale) {
    if(generationController.current)return;
    setSurveyValues(values);setGenerationError('');setGenerating(true);
    const controller=new AbortController();generationController.current=controller;const id=++generation.current;
    try {
      if(!ownerId||!accessToken)throw Object.assign(Error('plan_sign_in'),{code:'plan_sign_in'});
      const input={destination:values.area,dayCount:values.dayCount,startDate:values.startDate,firstDayStartTime:values.firstDayStartTime,
        party:values.party,budget:values.budget,pace:values.pace,walking:values.walking,interests:values.interests,notes:values.notes,locale:requestLocale};
      if((!quota||quota.remaining===0)&&!await hasJourneyPlanRecovery(input,ownerId))throw Object.assign(Error('allowance'),{code:quota?'plan_limit':'plan_quota_unavailable'});
      if(!alive.current||generation.current!==id||controller.signal.aborted)return;
      rememberJourneyRecoveryScope(ownerId,surveyScope,surveyDraft(values),requestLocale);
      clearJourneySignInClaim(ownerId);
      const result=await generateJourneyPlan(input,accessToken,controller.signal,ownerId);
      if (!alive.current||generation.current!==id)return;
      let prepared=journeyFromAiPlan(result);
      if(onUpdateTrip && initialJourney && surveyScope===initialJourney.id) prepared={...prepared,id:initialJourney.id,createdAt:initialJourney.createdAt};
      openJourney(prepared);
    } catch(failure) {
      if(!alive.current||generation.current!==id)return;
      const code=failure&&typeof failure==='object'&&'code' in failure?String(failure.code):'';
      if(['unauthorized','plan_sign_in'].includes(code))setQuotaState({identity:quotaIdentity,state:'sign-in'});
      setGenerationError(code==='plan_limit'?copy('Bugünkü yeni AI rota hakkın şu anda kullanılamıyor. Yukarıdan yenilenme zamanını görebilirsin. Kayıtlı planlarını ücretsiz düzenleyebilir ve kaydedebilirsin.','Today’s new AI itinerary allowance is currently unavailable. See the reset time above. You can edit and save existing plans for free.','E drejta e sotme për një itinerar të ri me AI nuk është e disponueshme tani. Shiko më sipër kohën e rinovimit. Planet ekzistuese mund t’i ndryshosh dhe ruash falas.')
        :code==='plan_quota_unavailable'?copy('Günlük hakkın doğrulanamadı. Yanıtların korundu; hakkını kontrol edip tekrar dene.','Your daily allowance could not be checked. Your answers are kept; refresh the allowance and retry.','E drejta ditore nuk u verifikua. Përgjigjet ruhen; rifresko të drejtën dhe provo sërish.')
        :code==='plan_pending'?copy('Önceki isteğin hâlâ işleniyor. Aynı seçimlerle tekrar kontrol edebilirsin; ek hak kullanılmaz.','Your previous request is still processing. Check again with the same choices; no additional allowance is used.','Kërkesa e mëparshme po përpunohet. Kontrollo sërish me të njëjtat zgjedhje; nuk përdoret e drejtë shtesë.')
        :code==='plan_request_too_large'?copy('Bu plan mevcut ücretsiz işlem kapasitesini aşıyor. Gün sayısını veya notlarını kısaltıp tekrar dene. Tercihlerin ve önceki planın korundu; günlük hakkın kullanılmadı.','This plan exceeds the current free processing capacity. Shorten the trip or your notes and retry. Your preferences and previous plan are kept; your daily allowance was not used.','Ky plan tejkalon kapacitetin aktual falas. Shkurto udhëtimin ose shënimet dhe provo sërish. Preferencat dhe plani i mëparshëm ruhen; e drejta ditore nuk u përdor.')
        :['plan_places_unavailable','plan_insufficient_places','plan_destination_unavailable'].includes(code)?copy('Bu yer ve süre için yeterli mekân doğrulanamadı. Şehri veya gün sayısını değiştir ya da tekrar dene. Seçimlerin korundu.','Not enough places could be verified for this destination and duration. Change the city or number of days, or try again. Your choices are kept.','Nuk u verifikuan mjaft vende për këtë destinacion dhe kohëzgjatje. Ndrysho qytetin ose ditët, ose provo sërish. Zgjedhjet ruhen.')
        :code==='plan_daily_capacity'?copy('AI rota servisi günlük kapasite sınırı nedeniyle şu anda yeni plan oluşturamıyor. Tercihlerin ve önceki planın korundu.','The AI planning service cannot create new plans because its daily capacity limit has been reached. Your preferences and previous plan are kept.','Shërbimi AI nuk mund të krijojë plane të reja për shkak të kufirit të kapacitetit ditor. Preferencat dhe plani i mëparshëm ruhen.')
        :code==='plan_busy'?copy('AI planlama servisi şu anda yeni istek kabul edemiyor. Tercihlerin korundu; biraz sonra tekrar dene.','The AI planning service cannot accept another request right now. Your preferences are kept; please retry later.','Shërbimi AI nuk mund të pranojë një kërkesë tjetër tani. Preferencat ruhen; provo më vonë.')
        :code==='plan_unavailable'?copy('AI planlama servisine şu anda ulaşılamıyor. Tercihlerin korundu; biraz sonra tekrar dene.','The AI planning service is currently unavailable. Your preferences are kept; please retry later.','Shërbimi AI nuk është i disponueshëm tani. Preferencat ruhen; provo më vonë.')
        :code==='plan_timeout'?copy('Rotanın hazırlanması beklenenden uzun sürdü. Tercihlerin korundu; tekrar deneyebilirsin.','Your itinerary took longer than expected. Your preferences are kept; you can retry.','Përgatitja zgjati më shumë se pritej. Preferencat ruhen; mund të provosh sërish.')
        :['unauthorized','plan_sign_in'].includes(code)?copy('Hesabına giriş yapıp tekrar dene. Tercihlerin korundu.','Sign in and retry. Your preferences are kept.','Hyr në llogari dhe provo sërish. Preferencat ruhen.')
        :copy('Rotan şu anda hazırlanamadı. Tercihlerin ve önceki planın korundu; tekrar deneyebilirsin.','Your itinerary could not be prepared right now. Your preferences and previous plan are kept; you can retry.','Itinerari nuk u përgatit tani. Preferencat dhe plani i mëparshëm ruhen; mund të provosh sërish.'));
    } finally {
      if(generation.current===id){generationController.current=null;setGenerating(false);setQuotaRefresh(value=>value+1);}
    }
  }
  async function discover(mode:'area'|'nearby'|'route',newCategory=category) {
    if(!journey)return;const {controller,id}=begin();setTab('discover');setSelectedId(null);setKind('');setCategory(newCategory);setFound([]);setSearchMeta('');setNotice('');
    try {
      let center=viewport.current;
      if(mode==='nearby'){center=await locateForTravel();if(!current(id))return;viewport.current=center;setMapCenter(center);}
      const coverage=mode==='route'?discoveryCentersForRoute(journey.stops.filter(stop=>activeDay===null||stop.day===activeDay).map(stop=>stop.place),journey.center):null;
      const centers=coverage?.centers||[center];const results:DiscoveryResponse[]=[];let partial=false,lastFailure:unknown;
      for(const point of centers){
        try{const result=await discoverJourneyPlaces(point,newCategory,controller.signal);if(!current(id))return;results.push(result);}
        catch(error){if(!current(id))return;partial=true;lastFailure=error;}
      }
      if(!results.length)throw lastFailure;
      const places=uniquePlaces(results.flatMap(result=>result.places));const stale=results.some(result=>result.stale),limited=results.some(result=>result.limited);
      const scope=coverage&&coverage.totalStopCount?copy(`${results.length} bölgede durak çevresi · 3 km`,`${results.length} stop areas · 3 km each`,`${results.length} zona ndalesash · 3 km secila`):'3 km';
      setFound(places);setSearchMeta(`${scope} · ${[...new Set(results.map(result=>result.attribution))].join(' · ')}${stale?copy(' · Eski kayıt',' · Saved snapshot',' · Të dhëna të ruajtura'):''}${limited?copy(' · Sonuç sınırı',' · Limited results',' · Rezultate të kufizuara'):''}`);setPanelHeight(49);
      if(partial||coverage&&!coverage.complete)setNotice(copy('Durakların çevresindeki bazı bölgeler tarandı. Uzak bölgeler için haritayı taşıyıp Bu bölgede ara seçeneğini kullan.','Only some stop areas were searched. Move the map and use Search this area for other areas.','U kërkuan vetëm disa zona ndalesash. Lëviz hartën dhe përdor Kërko në këtë zonë për zonat e tjera.'));
      else if(!places.length)setNotice(copy('Bu bölgede sonuç yok. Haritayı taşıyıp başka bir bölgede ara.','No results in this area. Move the map and search elsewhere.','Nuk ka rezultate në këtë zonë. Lëviz hartën dhe kërko tjetërkund.'));
    }catch{if(current(id))setError(mode==='nearby'?copy('Konum alınamadı veya mekân servisine ulaşılamadı. Haritayı taşıyıp Bu bölgede ara ile devam edebilirsin.','Location or places are unavailable. Move the map and use Search this area.','Vendndodhja ose vendet nuk janë të disponueshme. Lëviz hartën dhe kërko në këtë zonë.'):copy('Mekân servisine ulaşılamadı. Planın korundu; tekrar deneyebilirsin.','Places service unavailable. Your plan is safe; try again.','Shërbimi i vendeve nuk është i disponueshëm. Plani u ruajt; provo përsëri.'));}
    finally{if(current(id))setBusy(false);}
  }
  async function save(asCopy=false,startingTour=false,original=journey):Promise<boolean> {
    if(!original||saving.current)return false;saving.current=true;setSaveBusy(true);setError('');setSaveStatus('');setCloseError('');
    const snapshot=asCopy?{...original,id:`journey-${createId()}`,createdAt:new Date().toISOString()}:original;
    try {
      if(onUpdateTrip && initialJourney?.id===original.id && !asCopy){
        await onUpdateTrip(snapshot);
        if(!asCopy){baselineRef.current=snapshot;setBaseline(snapshot);}
        if(alive.current && savedCurrent.current===original){const message=copy('Seyahatin güncellendi.','Your trip was updated.','Udhëtimi u përditësua.');setSaveStatus(message);onNotice(message);}
        return true;
      }
      const result=saveMapJourney(snapshot,ownerId,locale);setSavedJourneys(readMapJourneys(ownerId));
      if(!asCopy){baselineRef.current=result.journey;setBaseline(result.journey);}
      if(!asCopy&&result.journey.id!==snapshot.id){setJourney(result.journey);savedCurrent.current=result.journey;setUndo(previous=>previous?{...previous,id:result.journey.id}:null);}
      let message=ownerId?copy('Cihazda kayıtlı; hesaba eşitleme bekliyor.','Saved on this device; waiting to sync.','Ruajtur në pajisje; në pritje të sinkronizimit.'):copy('Kaydedildi. Planlar → Rotalar bölümünden yeniden açabilirsin.','Saved. Reopen under Plans → Routes.','U ruajt. Hape sërish te Planet → Itineraret.');
      if(ownerId&&accessToken&&startingTour){
        // The verified local snapshot and existing outbox are sufficient to walk offline.
        void syncSavedRoutes(ownerId,accessToken,()=>alive.current).catch(()=>{});
      }else if(ownerId&&accessToken){try{await syncSavedRoutes(ownerId,accessToken,()=>alive.current);message=copy('Plan hesabına kaydedildi.','Plan saved to your account.','Plani u ruajt në llogarinë tënde.');}catch{/* The durable existing outbox retries. */}}
      if(!startingTour&&alive.current&&(savedCurrent.current===original||savedCurrent.current===result.journey)){setSaveStatus(message);onNotice(message,onOpenSaved ? {label:copy('Planlar’da aç','Open in Plans','Hap te Planet'),onClick:()=>onOpenSaved(result.journey.id)} : undefined);}
      return true;
    }catch(failure){if(alive.current){const message=onUpdateTrip&&!asCopy&&failure instanceof Error?failure.message:copy('Plan kaydedilemedi. Mevcut planın açık; cihaz depolamasını kontrol et ve tekrar dene.','Plan could not save. It remains open; check device storage and retry.','Plani nuk u ruajt. Mbetet i hapur; kontrollo hapësirën dhe provo përsëri.');setError(message);setCloseError(message);}return false;}
    finally{saving.current=false;if(alive.current)setSaveBusy(false);}
  }
  const prepareGuideStart=async()=>{
    if(!journey)return false;
    const original=journey;
    const isStored=()=>{
      const durable=readMapJourneys(ownerId);
      return !durable.error&&durable.items.some(item=>item.id===original.id&&guideSnapshot(item)===guideSnapshot(original));
    };
    // Resuming an unchanged plan should not enqueue a second sync operation.
    if(!dirty&&(showTour||!onUpdateTrip)&&((onUpdateTrip&&initialJourney?.id===original.id)||isStored()))return true;
    const saved=await save(false,showTour);
    if(!saved||!alive.current)return false;
    if(savedCurrent.current?.id!==original.id){setNotice(copy('Plan yeni kayıt olarak kaydedildi. Geziyi başlatmak için yeniden dokun.','The plan was saved as a new item. Tap Start again for this saved plan.','Plani u ruajt si regjistrim i ri. Prek Nis përsëri për këtë plan.'));return false;}
    if(savedCurrent.current!==original)return false;
    if(onUpdateTrip && initialJourney?.id===original.id)return true;
    return isStored();
  };
  const editOnOpen=useRef(false);
  // The panel body is keyed by the current list or place. Restore its
  // position before paint, never in a frame that might belong to a new tab.
  useLayoutEffect(()=>{
    const list=restorePanel.current;
    restorePanel.current=null;
    const root=panelScroll.current;
    if(!root || selectedId || !list || list.tab!==tab || showTour)return;
    if(list.day===activeDay)root.scrollTop=list.top;
    if(!list.place)return;
    const row=Array.from(root.querySelectorAll<HTMLButtonElement>('[data-journey-place]'))
      .find(button=>button.dataset.journeyPlace===list.place);
    const edit=list.edit && row?.closest('.mj-stop')?.querySelector<HTMLButtonElement>('.mj-stop-actions [data-guide="journey-edit"]');
    const target=edit || row;
    if(target && list.offset!==undefined && (list.original!==journey || list.day!==activeDay)){
      // Re-anchor after an edit or move. In an unchanged list keep the
      // saved scroll position while translations regain their final size.
      root.scrollTop+=target.getBoundingClientRect().top-root.getBoundingClientRect().top-list.offset;
    }
    target?.focus({preventScroll:true});
    root.setAttribute?.('data-place-return','');
  },[activeDay,selectedId,showTour,tab,journey]);

  useLayoutEffect(()=>{
    if(!selectedId || !panelScroll.current)return;
    const scroll=panelScroll.current;
    scroll.scrollTop=0;
    const editor=editOnOpen.current ? scroll.querySelector<HTMLDetailsElement>('.mj-place-options') : null;
    editOnOpen.current=false;
    if(editor){
      editor.open=true;
      editor.querySelector('summary')?.focus({preventScroll:true});
      scroll.scrollTop=editor.getBoundingClientRect().top-scroll.getBoundingClientRect().top;
    }else{
      scroll.querySelector<HTMLElement>('.mj-place-heading h3')?.focus({preventScroll:true});
    }
  },[selectedId]);
  // A mobile keyboard may resize the panel several frames after focus.
  // Native focus scrolling has already run against the old viewport.
  useEffect(()=>{
    const scroll=panelScroll.current;
    if(!selectedId || !scroll || typeof ResizeObserver==='undefined')return;
    const keepFieldVisible=()=>{
      const field=document.activeElement;
      if(!field || !scroll.contains(field) || !field.matches('.mj-stop-editor input,.mj-stop-editor select'))return;
      const bounds=scroll.getBoundingClientRect(), box=field.getBoundingClientRect();
      if(box.top<bounds.top+6 || box.bottom>bounds.bottom-6){
        scroll.scrollTop+=box.top-bounds.top-(bounds.height-box.height)/2;
      }
    };
    const observer=new ResizeObserver(keepFieldVisible);
    observer.observe(scroll);
    return ()=>observer.disconnect();
  },[selectedId]);
  function selectPlace(id:string,day?:number,edit=false,opener?:HTMLButtonElement){
    editOnOpen.current=edit;
    const scroll=panelScroll.current;
    if(!selectedId)returnToList.current={
      top:scroll?.scrollTop??0,place:id,day:activeDay,tab,edit,original:journey??undefined,
      offset:opener && scroll ? opener.getBoundingClientRect().top-scroll.getBoundingClientRect().top : undefined,
    };
    setNotice('');
    if(day)setActiveDay(day);
    setSelectedId(id);
    changePanelHeight(58);
  }
  const issueLabel=(issue:ScheduleIssue)=>({
    'travel-unknown':copy('Yol süresi bilinmiyor; saat yaklaşık.','Travel time unknown; time is provisional.','Koha e udhëtimit nuk dihet; ora është e përafërt.'),
    'hours-unknown':copy('Ziyaret saatini işletmeden kontrol et.','Check visiting hours with the venue.','Kontrollo orarin me vendin.'),
    closed:copy('Bu saatte kapalı olabilir.','May be closed at this time.','Mund të jetë i mbyllur në këtë orë.'),
    'reservation-conflict':copy('Sabit saat önceki durakla çakışıyor.','The fixed time conflicts with the previous stop.','Ora fikse përplaset me ndalesën e mëparshme.'),
    'outside-day':copy('Bu durak günün süresini aşıyor.','This stop exceeds the day’s time budget.','Kjo ndalesë tejkalon kohën e ditës.'),
  }[issue]);

  const closePrompt=confirmClose&&<div className="mj-close-confirm" role="alertdialog" aria-modal="true" aria-labelledby="mj-close-title" aria-describedby="mj-close-description" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setConfirmClose(false);pendingAction.current=null;}if(event.key==='Tab'){const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));const first=buttons[0],last=buttons.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}><section>
    <h3 id="mj-close-title">{copy('Değişikliklerini kaydedelim mi?','Save your changes?','T’i ruajmë ndryshimet?')}</h3>
    <p id="mj-close-description">{copy('Rotandaki son değişiklikler henüz kaydedilmedi.','Your latest itinerary changes have not been saved.','Ndryshimet e fundit të itinerarit nuk janë ruajtur.')}</p>
    {closeError&&<p className="mj-error" role="alert">{closeError}</p>}
    <button className="mj-primary" disabled={saveBusy} onClick={()=>{void save().then(saved=>{if(saved&&alive.current&&savedCurrent.current&&JSON.stringify(savedCurrent.current)===JSON.stringify(baselineRef.current))finishClose();});}}>{saveBusy?copy('Kaydediliyor…','Saving…','Duke ruajtur…'):copy('Kaydet ve devam et','Save and continue','Ruaj dhe vazhdo')}</button>
    <button ref={stayButton} disabled={saveBusy} onClick={()=>{setConfirmClose(false);pendingAction.current=null;}}>{copy('Düzenlemeye devam et','Keep editing','Vazhdo ndryshimin')}</button>
    <button disabled={saveBusy} className="mj-discard" onClick={()=>finishClose(true)}>{copy('Değişiklikleri kaydetmeden devam et','Continue without saving','Vazhdo pa ruajtur')}</button>
  </section></div>;

  const resetLabel=step==='setup'&&quota?formatAppDate(new Date(quota.resetAt),DATE_LOCALES[locale],{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}):'';
  const quotaLoading=quotaState.identity!==quotaIdentity||quotaState.state==='loading';
  const quotaPanel=step==='setup'&&<RouteAllowance attention={needsSignIn || !quota || quota.pending || quota.remaining === 0 || recoveryAvailable || pendingRecovery} summary={needsSignIn?copy('Her hesap için günde 3 yeni AI rota','3 new AI itineraries per account each day','3 itinerare të reja me AI në ditë për çdo llogari')
      :quota?quota.pending?copy('Önceki rota isteğin kontrol ediliyor','Your previous itinerary request is pending','Kërkesa e mëparshme është në pritje')
      :quota.remaining?routeAllowanceLabel(quota.remaining, locale)
      :copy('Bugünkü AI rota haklarını kullandın (0 kaldı)','Today’s AI itinerary allowance is used (0 remaining)','E drejta e sotme për itinerar me AI është përdorur (0 të mbetura)')
      :quotaLoading?copy('Günlük hakkın kontrol ediliyor…','Checking your daily allowance…','Po kontrollohet e drejta ditore…')
      :copy('Günlük hakkın doğrulanamadı','Could not check your daily allowance','E drejta ditore nuk u verifikua')}>
    {quota&&<p>{copy('Yeni hak: ','Next allowance: ','E drejta e radhës: ')}<time dateTime={quota.resetAt}>{resetLabel}</time></p>}
    <p>{needsSignIn?copy('Rotanı oluşturmak için giriş yap. Yanıtların korunur.','Sign in to create your itinerary. Your answers are kept.','Hyr për të krijuar itinerarin. Përgjigjet ruhen.')
      :copy('Yalnızca başarıyla hazırlanan yeni rota günlük hakkını kullanır. Plan açma, elle düzenleme ve kaydetme ücretsizdir.','Only a successfully created new itinerary uses your daily allowance. Opening, manually editing and saving plans is free.','Vetëm një itinerar i ri i krijuar me sukses përdor të drejtën ditore. Hapja, ndryshimi manual dhe ruajtja e planeve janë falas.')}</p>
    {!needsSignIn&&recoveryAvailable&&<p>{copy('Önceki denemenin sonucunu aynı yanıtlarla kontrol edebilirsin; ikinci bir hak kullanılmaz.','Check your previous attempt using the same answers; no second allowance is used.','Kontrollo provën e mëparshme me të njëjtat përgjigje; nuk përdoret një e drejtë e dytë.')}</p>}
    {!needsSignIn&&pendingRecovery&&readJourneyRecoveryDraft(ownerId)&&<button type="button" className="jsv-text-button" disabled={generating} onClick={()=>{const previous=readJourneyRecoveryDraft(ownerId);if(previous){setRecoverySurvey(previous);setSurveyScope(previous.scope);setSurveyValues(undefined);setGenerationError('');}}}>{copy('Önceki seçimlerimi geri getir','Restore previous choices','Rikthe zgjedhjet e mëparshme')}</button>}
    {!needsSignIn&&!quotaLoading&&<button type="button" className="jsv-text-button" disabled={generating} onClick={()=>setQuotaRefresh(value=>value+1)}>{copy('Hakkımı kontrol et','Refresh allowance','Rifresko të drejtën')}</button>}
  </RouteAllowance>;
  function signInForPlan(values:JourneySurveyValues) {
    setSurveyValues(values);
    if(!ownerId)prepareJourneySurveySignIn(surveyDraft(values));
    onOpenAccount?.();
  }
  if(step!=='map')return <div ref={editorRoot} className="mj-survey-shell">
    {savedJourneys.error&&<p className="mj-error" role="alert">{copy('Kayıtlı planlar okunamadı. Mevcut kayıtların değiştirilmedi.','Saved plans could not be read. Existing records were preserved.','Planet e ruajtura nuk u lexuan. Të dhënat ekzistuese u ruajtën.')}</p>}
    {journey&&<button className="mj-resume" disabled={generating} onClick={()=>{setStep('map');setGenerationError('');}}>{copy('Açık planıma dön','Return to my open plan','Kthehu te plani i hapur')} · {journey.city}</button>}
    <JourneySetupSurvey ownerId={ownerId || null} draftScope={surveyScope} cityRequestId={cityRequestId} cityNames={cityNames} initialCity={initialCity || activeTrip?.city} initialArea={initialArea} initialTrip={activeTrip || undefined} initialValues={surveyValues} busy={generating} error={generationError}
      initialDraft={signInSurvey?.scope===surveyScope?signInSurvey.draft:recoverySurvey?.scope===surveyScope?recoverySurvey.draft:undefined} allowance={quotaPanel}
      generationDisabled={!needsSignIn&&!recoveryAvailable&&(!quota||quota.remaining===0)}
      generationLabel={needsSignIn?copy('Giriş yap ve devam et','Sign in to continue','Hyr dhe vazhdo'):recoveryAvailable&&(!quota||quota.remaining===0)?copy('Önceki rotayı / sonucu aç','Open previous itinerary / result','Hap itinerarin / rezultatin e mëparshëm'):undefined}
      onSignIn={needsSignIn?signInForPlan:undefined}
      savedPlans={savedJourneys.items.map(item=>({id:item.id,city:item.city,dayCount:item.dayCount}))}
      onOpenSaved={id=>{const saved=savedJourneys.items.find(item=>item.id===id);if(saved)guard(()=>{cancelGeneration();openJourney(saved,true);});}}
      onGenerate={values=>void generate(values,recoverySurvey?.scope===surveyScope?recoverySurvey.locale:locale)} onCancel={cancelGeneration}/>
    {closePrompt}
  </div>;

  if(!journey)return null;
  const showAreaSearch=!selectedPlace && (tab==='discover' || !journey.planning || !panelHeight);
  const mapProps:JourneyMapProps={
    ownerId,contentInsets:mapInsets,center:mapCenter,activeDay,routes:mapRoutes,selectedPlaceId:selectedId,
    stops:mapStops,
    onViewportChange:value=>{viewport.current=value.center;},
    onSelectPlace:point=>selectPlace(point.id,journey.stops.find(stop=>stop.place.id===point.id)?.day),
    labels:{map:copy('Program ve çevredeki mekânlar haritası','Itinerary and nearby places map','Harta e programit dhe vendeve përreth'),zoomIn:copy('Yakınlaş','Zoom in','Zmadho'),zoomOut:copy('Uzaklaş','Zoom out','Zvogëlo'),tilesUnavailable:copy('Harita yüklenemedi. Aşağıdaki listeyi kullanabilirsin.','Map unavailable. Use the list below.','Harta nuk u ngarkua. Përdor listën më poshtë.'),retryTiles:copy('Haritayı tekrar yükle','Retry map','Provo hartën sërish'),stop:(order,day,name)=>`${dayName(day)}, ${order}: ${name}`,place:name=>name,cluster:count=>copy(`${count} mekânı göster`,`Show ${count} places`,`Shfaq ${count} vende`)},
  };
  function returnToTour(){
    rememberPanelFocus();
    request.current?.abort();operation.current++;setBusy(false);setError('');setNotice('');
    setSelectedId(null);setTab('plan');setActiveDay(activeDay??1);setPresentation('ready');
  }
  if(showTour && activeDay){
    const stops=journeyDayStops(journey,activeDay);
    function applyPlan(candidate:MapJourney){
      if(!journey||saving.current||candidate.id!==journey.id||!validateMapJourney(candidate))return;
      change(candidate);
      savedCurrent.current=candidate;
      void save(false,true,candidate);
    }
    const schedule=schedules.get(activeDay)!.stops;
    const minutes=schedule.length ? Math.max(...schedule.map(s=>s.endMinutes))-Math.min(...schedule.map(s=>s.startMinutes)) : 0;
    return <div className="mj-workspace" ref={workspace}>
      <JourneyLiveGuide key={journey.id} journey={journey} day={activeDay} ownerId={ownerId} tripId={tripId} beforeStart={prepareGuideStart}
        tour={{view:JourneyTour,props:{
          tripId,accessToken,onApply:applyPlan,onUndo:undo?()=>applyPlan(undo):undefined,walkingLegs:visibleRoutes[0]?.[1].legs,scheduleLegs:legs,
          journey,day:activeDay,map:mapProps,autoPlay:presentation==='preview',suspended:confirmClose,
          loading:routeStatus==='loading'||routeStatus==='idle',unavailable:routeStatus==='unavailable'&&!visibleRoutes.length,
          restricted:useOpenMap&&stops.some(s=>s.place.id.startsWith('apple/')),meters:walkingMeters,minutes,source:walkingSource,saving:saveBusy,saved:!dirty,
          message:error||notice,withPhoto,onExit:onClose?()=>guard(onClose):undefined,onSave:()=>void save(),onRetry:()=>setRouteRetry(v=>v+1),
          onDay:day=>{setActiveDay(day);setPresentation('ready');setSelectedId(null);},
          onEdit:placeId=>{
            if(!placeId)rememberPanelFocus();
            setPresentation('editor');setTab('plan');setPanelHeight(58);
            if(placeId)selectPlace(placeId,activeDay);
          },
        }}}/>
      {closePrompt}
    </div>;
  }
  const mapBack=journey.planning ? returnToTour : onClose ? ()=>guard(onClose):undefined;
  return <div className="mj-workspace" ref={workspace} style={{'--mj-panel-height':!panelHeight?'88px':`${panelHeight}%`} as CSSProperties}>
    <div className="mj-topbar" inert={confirmClose || undefined}>{(journey.planning||onClose)&&<button className="mj-exit" data-autofocus aria-label={journey.planning?(locale==='ro'?'Înapoi la traseu':copy('Rotaya dön','Back to route','Kthehu te rruga')):copy('Haritayı kapat','Close map','Mbyll hartën')} onClick={mapBack}><Icon name="back" size={21}/></button>}<div className="mj-title"><small>{journey.dayCount} {copy('gün','days','ditë')} · {journey.stops.length} {copy('durak','stops','ndalesa')}</small><strong title={journey.city}>{journey.city}</strong>{dirty&&<span className="mj-unsaved">{copy('Kaydedilmemiş değişiklikler','Unsaved changes','Ndryshime të paruajtura')}</span>}</div><button className="mj-undo" disabled={!undo} title={copy('Son değişikliği geri al','Undo last change','Zhbëj ndryshimin e fundit')} aria-label={copy('Son değişikliği geri al','Undo last change','Zhbëj ndryshimin e fundit')} onClick={()=>{if(undo){setJourney(undo);setUndo(null);setSaveStatus('');setSelectedId(null);}}}><Icon name="back" size={18}/></button><button data-guide="journey-save" className="mj-save" disabled={saveBusy} onClick={()=>void save()}>{saveBusy?copy('Kaydediliyor…','Saving…','Duke ruajtur…'):onUpdateTrip&&initialJourney?.id===journey.id?copy('Bu seyahati güncelle','Update this trip','Përditëso këtë udhëtim'):copy('Kaydet','Save','Ruaj')}</button></div>
    <div className="mj-day-tabs" inert={confirmClose || undefined} data-guide="journey-days" aria-label={copy('Plan günleri','Plan days','Ditët e planit')}><div className="mj-day-scroll" ref={dayStrip}><button aria-pressed={activeDay===null} onClick={()=>{setActiveDay(null);setSelectedId(null);}}>{copy('Genel','Overview','Përmbledhje')}</button>{daysArray.map(day=><button key={day} aria-pressed={activeDay===day} onClick={()=>{setActiveDay(day);setSelectedId(null);}}><i style={{background:dayColors[(day-1)%dayColors.length]}}/>{dayName(day)}</button>)}</div><label className="mj-day-picker"><span>{copy('Gün seç','Choose day','Zgjidh ditën')}</span><select aria-label={copy('Gün seç','Choose day','Zgjidh ditën')} value={activeDay??'all'} onChange={event=>{setActiveDay(event.target.value==='all'?null:Number(event.target.value));setSelectedId(null);}}><option value="all">{copy('Tüm günler','All days','Të gjitha ditët')}</option>{daysArray.map(day=><option key={day} value={day}>{dayName(day)} / {journey.dayCount}</option>)}</select></label></div>
    <div className="mj-map-stage" inert={confirmClose || undefined}><JourneyMap {...mapProps} onSearchArea={()=>void discover('area')} searchEnabled={showAreaSearch&&!busy}
      searchAreaLabel={copy('Bu bölgede ara','Search this area','Kërko në këtë zonë')} discoveredPlaces={displayed}/>
      {showAreaSearch&&<button className="mj-area-search" disabled={busy} onClick={()=>void discover('area')}>{busy?copy('Aranıyor…','Searching…','Duke kërkuar…'):copy('Bu bölgede ara','Search this area','Kërko në këtë zonë')}</button>}
      <section className={`mj-panel ${!panelHeight?'is-collapsed':''}`} style={{height:!panelHeight?'auto':`${panelHeight}%`}} aria-label={copy('Günlük program paneli','Daily itinerary panel','Paneli i programit ditor')}>
        <div className="mj-drag" {...gripHandlers}>
          <span/>
          <button type="button" onPointerDown={event=>event.stopPropagation()} aria-expanded={!!panelHeight}
            aria-label={copy('Program panelini büyüt veya küçült','Expand or collapse itinerary panel','Zgjero ose zvogëlo panelin')}
            onClick={()=>changePanelHeight(panelHeight?0:62)}><Icon name="chevron" size={18}/></button>
        </div>
        {selectedPlace ? <div className="mj-back-row" {...dragHandlers}>
          <button type="button" aria-label={copy('Mekân ayrıntısını kapat','Close place details','Mbyll hollësitë')} onClick={closePlace}>
            <Icon name="back" size={17}/>{tab==='plan'?copy('Programım','My itinerary','Programi im'):copy('Mekânları keşfet','Discover places','Zbulo vende')}
          </button>
          {selectedStop&&<span>{dayName(selectedStop.day)} · {selectedStop.order+1}. {copy('durak','stop','ndalesë')}</span>}
        </div> : <div className="mj-panel-tabs" {...dragHandlers}><button aria-pressed={tab==='plan'} onClick={()=>selectPanelTab('plan')}>{copy('Programım','My itinerary','Programi im')}</button><button data-guide="journey-discover" aria-pressed={tab==='discover'} onClick={()=>selectPanelTab('discover')}>{copy('Mekânları keşfet','Discover places','Zbulo vende')}</button></div>}
        <div key={selectedPlace?.id??tab+'-'+activeDay} ref={panelScroll} className="mj-panel-scroll">
          {error&&<p className="mj-error" role="alert">{error}</p>}{notice&&<p className="mj-notice" role="status">{notice}</p>}{saveStatus&&<p data-guide="journey-saved" className="mj-saved-status" role="status">{saveStatus}</p>}
          {selectedPlace?<article className="mj-place-detail">
            <div className="mj-place-overview">
              <JourneyPlacePhoto key={journeyPhotoKey(selectedPlace)} place={selectedPlace} compact/>
              <div className="mj-place-heading">
                <small>{label(selectedPlace)}{selectedStop&&` · ${selectedStop.durationMinutes} ${copy('dk','min','min')}`}</small>
                <h3 tabIndex={-1}>{selectedPlace.name||label(selectedPlace)}</h3>
                {selectedPlace.address&&<p>{selectedPlace.address}</p>}
              </div>
            </div>
            <div className="mj-action-row mj-place-quick">
              <button className="mj-go" onClick={()=>void openExternal(directionsUrl(`${selectedPlace.latitude},${selectedPlace.longitude}`))}>
                <Icon name="route" size={18}/>{copy('Yol tarifi','Directions','Udhëzime')}
              </button>
              <button aria-pressed={bookmarks.items.some(item=>item.place.id===selectedPlace.id)} onClick={()=>{try{saveTravelPlace(selectedRaw!,ownerId);setBookmarks(readSavedPlaces(ownerId));setNotice(copy('Mekân Kaydedilenler’e eklendi.','Place added to Saved.','Vendi u shtua te Të ruajturat.'));}catch{setError(copy('Mekân kaydedilemedi.','Place could not be saved.','Vendi nuk u ruajt.'));}}}><Icon name="bookmark" size={17}/>{bookmarks.items.some(item=>item.place.id===selectedPlace.id)?copy('Kaydedildi','Saved','Ruajtur'):copy('Kaydet','Save','Ruaj')}</button>
            </div>
            {/* Keep the editor and its focused control mounted when applying this stop’s own changes. */}
            {selectedStop?<details className="mj-place-options" name={'mj-place-'+journey.id}>
              <summary><Icon name="calendar" size={18}/>{copy('Durağı düzenle','Edit stop','Ndrysho ndalesën')}<Icon name="chevron" size={16}/></summary>
              <StopEditor key={selectedStop.id} stop={selectedStop} dayCount={journey.dayCount} onChange={(patch)=>safeChange(()=>updateJourneyStop(journey,selectedStop.id,patch))} onMove={day=>{safeChange(()=>moveJourneyStop(journey,selectedStop.id,day));setActiveDay(day);}} onRemove={()=>{safeChange(()=>removeJourneyStop(journey,selectedStop.id));setSelectedId(null);}}/>
            </details>:<AddPlace key={selectedPlace.id} dayCount={journey.dayCount} initialDay={activeDay||1} onAdd={(day,duration,note)=>{safeChange(()=>addJourneyStop(journey,selectedRaw!,day,{durationMinutes:duration,note}));setActiveDay(day);setTab('plan');}}/>}
            <details className="mj-place-options" name={'mj-place-'+journey.id}>
              <summary><Icon name="info" size={18}/>{copy('Saatler ve kaynak','Hours and source','Orari dhe burimi')}<Icon name="chevron" size={16}/></summary>
              {selectedPlace.hours?<p>{copy('Kayıtlı çalışma saatleri','Listed opening hours','Orari i regjistruar')}: {selectedPlace.hours}</p>:<p>{copy('Çalışma saatleri paylaşılmamış.','Opening hours not provided.','Orari nuk është dhënë.')}</p>}<small>{`${selectedPlace.id.startsWith('apple/')?'Apple Maps':'OpenStreetMap'} · ${copy('Canlı açık/kapalı bilgisi değildir.','Not live open/closed status.','Jo gjendje hapur/mbyllur drejtpërdrejt.')}`}</small>
              <button className="mj-text-button" onClick={()=>void openExternal(selectedPlace.sourceUrl)}>{copy('Kaynak','Source','Burimi')} <Icon name="external" size={14}/></button>
            </details>
          </article>:tab==='discover'?<>
            <div className="mj-filters">{groups.map(group=><button key={group} aria-pressed={category===group} disabled={busy} onClick={()=>void discover('area',group)}>{groupIcons[group]} {names(group)}</button>)}</div>
            <div className="mj-action-row"><button disabled={busy} onClick={()=>void discover('nearby')}>{copy('Yakınımda','Near me','Pranë meje')}</button><button disabled={busy} onClick={()=>void discover('route')}>{copy('Rotamın çevresinde','Around my route','Rreth itinerarit')}</button></div>
            {!busy && <SocialPlaceImport key={JSON.stringify([ownerId,journey.id,locale])} locale={locale} center={journey.center} openMap={useOpenMap}
              localPlaces={()=>uniquePlaces([...readSavedPlaces(ownerId).items.map(item=>item.place),...found])}
              onPick={place=>{
                setKind('');setError('');setSearchMeta('');
                setFound(previous=>uniquePlaces([...previous,place]));
                setMapCenter({latitude:place.latitude,longitude:place.longitude});
                selectPlace(place.id,journey.stops.find(stop=>stop.place.id===place.id)?.day);
              }}/>}
            {found.length>0&&<label className="mj-subfilter">{copy('Tür','Type','Lloji')}<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">{copy('Tümü','All','Të gjitha')}</option>{[...new Set(found.map(p=>p.category))].map(key=><option key={key} value={key}>{translateTuple(locale, CATEGORY_LABELS[key])||key}</option>)}</select></label>}
            {searchMeta&&<p className="mj-meta">{searchMeta}</p>}{!busy&&!found.length&&<p className="mj-empty">{copy('Mağazalar, kafeler ve daha fazlası. Bir kategori seç veya haritayı taşıyıp bu bölgede ara.','Shops, cafés and more. Choose a category or move the map and search this area.','Dyqane, kafene dhe më shumë. Zgjidh kategori ose lëviz hartën dhe kërko.')}</p>}
            {displayed.map(place=><button className={`mj-place-row ${selectedId===place.id?'selected':''}`} key={place.id} data-journey-place={place.id} onClick={event=>selectPlace(place.id,undefined,false,event?.currentTarget)}><span className="mj-discovery-dot">{groupIcons[category]}</span><span><strong>{place.name||label(place)}</strong><small>{label(place)}{journey.stops.some(s=>s.place.id===place.id)?` · ${copy('Planında','In your plan','Në planin tënd')}`:''}</small></span><Icon name="chevron" size={16}/></button>)}
          </>:<>
            {journey.planning&&<details className="mj-ai-summary">
              <summary><Icon name="sparkles" size={17}/>{copy('Sana özel plan','Your personal itinerary','Itinerari yt personal')}<Icon name="chevron" size={16}/></summary>
              <strong>{activeDay&&!journey.planning.edited?<RouteTranslation text={journey.planning.days.find(day=>day.day===activeDay)?.theme||''} sourceLocale={journey.planning?.locale} accessToken={accessToken}/>:copy('Seyahatinin fikri','The idea behind your trip','Ideja e udhëtimit tënd')}</strong>
              <p><RouteTranslation text={(activeDay&&!journey.planning.edited?journey.planning.days.find(day=>day.day===activeDay)?.explanation:journey.planning.summary)||''} sourceLocale={journey.planning?.locale} accessToken={accessToken}/></p>
              {journey.planning.edited&&<small>{copy('Planı düzenledin. Bu açıklama ilk AI önerisine aittir.','You edited this plan. This explanation describes the original AI suggestion.','E ndryshove planin. Ky shpjegim i përket sugjerimit fillestar të AI.')}</small>}
              {journey.planning.limitations.length>0&&<details><summary>{copy('Gitmeden önce','Before you go','Para nisjes')}</summary>{journey.planning.limitations.map((item,index)=><p key={index}><RouteTranslation text={item} sourceLocale={journey.planning?.locale} accessToken={accessToken}/></p>)}</details>}
              <button onClick={()=>{setSurveyScope(journey.id);setSurveyValues({area:{...journey.center,name:journey.city},dayCount:journey.dayCount,startDate:journey.startDate,firstDayStartTime:journey.firstDayStartTime,...journey.planning!.preferences});setStep('setup');setGenerationError('');}}>{copy('Tercihlerimi değiştir','Change my preferences','Ndrysho preferencat')}</button>
            </details>}
            {activeDay&&!journey.planning&&<JourneyLiveGuide key={`${journey.id}:${activeDay}`} journey={journey} day={activeDay} ownerId={ownerId} tripId={tripId} beforeStart={prepareGuideStart}/>}
            <div className="mj-plan-actions">
              <strong role="status">{visibleRoutes.length>0
                ? <>{walkingDistance} km · {Math.ceil(walkingSeconds/60)} {copy('dk yürüme','min walk','min ecje')}</>
                : activeDay?dayName(activeDay):copy('Tüm günler','All days','Të gjitha ditët')}</strong>
              <button type="button" aria-expanded={!!suggestion} onClick={suggestion?dismissProposal:previewOrder}>
                {orderText('Rotayı iyileştir','Improve route','Përmirëso itinerarin','Optimizează traseul')}
              </button>
            </div>
            {suggestion && <section className="mj-order-preview">
              {!suggestion.changes.length ? <p role="status">{orderText("Mevcut sıra korunuyor.", "Keep the current order.", "Ruhet rendi aktual.", "Păstrează ordinea actuală.")}</p> : <>
                {suggestion.changes.map(({day,before,after})=><div key={day}>
                  <strong>{dayName(day)}</strong>
                  <p>{orderText("Şimdi", "Current", "Tani", "Acum")} · {before.map(stop=>stop.place.name).join(' → ')}</p>
                  <p>{orderText("Öneri", "Suggested", "Sugjerimi", "Propunere")} · {after.map(stop=>stop.place.name).join(' → ')}</p>
                </div>)}
                {difference ? <p role="status">{difference}</p> : before.length && suggestion.measured !== null ?
                  <button type="button" disabled={suggestion.checking} onClick={()=>void measureProposal()}>
                    {suggestion.checking ? orderText("Hesaplanıyor…", "Calculating…", "Po llogaritet…", "Se calculează…") :
                      orderText("Yürüyüş süresini karşılaştır", "Compare walking time", "Krahaso kohën e ecjes", "Compară timpul de mers")}
                  </button> :
                  <p role="status">{orderText("Yürüyüş süresi farkı bilinmiyor.", "Walking time difference unknown.", "Diferenca e kohës së ecjes nuk dihet.", "Diferența de timp nu este cunoscută.")}</p>}
                {suggestion.conflict ? <p role="alert">{orderText("Yeni sıra saat çakışması yaratıyor. Mevcut sırayı koru.", "The new order creates a time conflict. Keep the current order.", "Rendi i ri krijon konflikt orari. Ruaj rendin aktual.", "Noua ordine creează un conflict de orar. Păstrează ordinea actuală.")}</p> :
                  <button type="button" disabled={suggestion.checking||saveBusy} onClick={()=>{
                    if(savedCurrent.current===suggestion.original) change(suggestion.suggested);
                    dismissProposal();
                  }}>{orderText("Yeni sırayı uygula","Apply new order","Zbato rendin e ri","Aplică ordinea nouă")}</button>}
              </>}
              <button type="button" className="mj-text-button" onClick={dismissProposal}>
                {orderText("Kapat", "Close preview", "Mbyll", "Închide")}
              </button>
            </section>}
            {!suggestion && walkingChange && <p className="mj-walking-summary" role="status">{walkingChange}</p>}
            {journey.stops.length > 0 && <button type="button" className="mj-text-button mj-pdf" disabled={exporting}
              onClick={async () => {
                if (exporting) return;
                setExporting(true);
                try {
                  const {exportJourneyPdf} = await import('../lib/journeyPrint');
                  if (alive.current && savedCurrent.current === journey) await exportJourneyPdf(journey, locale, legs);
                } catch {
                  if (alive.current) setError(locale==='ro'?'Nu am putut pregăti PDF-ul. Încearcă din nou.':copy('PDF hazırlanamadı. Tekrar dene.','Could not prepare the PDF. Try again.','PDF nuk u përgatit. Provo sërish.'));
                } finally { if (alive.current) setExporting(false); }
              }}><Icon name="share" size={16}/>{exporting ? '…' : locale==='ro'?'Exportă programul complet în PDF':copy('Tüm programı PDF olarak çıkar','Export full itinerary as PDF','Eksporto itinerarin e plotë si PDF')}</button>}
            {visibleRoutes.length>0&&<small className="mj-walking-summary">
              {visibleRoutes.length<eligibleDays.length?copy('Hesaplanan günler · ','Calculated days · ','Ditët e llogaritura · '):''}{walkingSource}{' '}
              {walkingSource.includes('FOSSGIS')&&<button type="button" className="mj-text-button" onClick={()=>void openExternal('https://www.openstreetmap.org/fixthemap')}>{locale==='ro'?'Corectează harta':copy('Haritayı düzelt','Fix the map','Korrigjo hartën')}</button>}
            </small>}
            <p className="mj-route-status" role="status">{!eligibleDays.length?copy('Yürüyüş rotasını görmek için aynı güne en az iki mekân ekle.','Add at least two places to the same day to see a walking route.','Shto të paktën dy vende në të njëjtën ditë për të parë rrugën në këmbë.'):routeStatus==='loading'?copy('Yürüme yolları kontrol ediliyor…','Checking walking routes…','Duke kontrolluar rrugët në këmbë…'):routeStatus==='unavailable'&&visibleRoutes.length<eligibleDays.length?copy('Bazı yürüme güzergâhları hesaplanamadı. Eksik yollar ve süreleri gösterilmiyor; ilgili program saatleri yaklaşık.','Some walking routes are unavailable. Missing paths and travel times are omitted; affected itinerary times are provisional.','Disa rrugë në këmbë nuk u llogaritën. Rrugët dhe kohët që mungojnë nuk shfaqen; oraret përkatëse janë të përafërta.'):copy('Yürüme süresine ziyaretler ve molalar dahil değil.','Walking time excludes visits and breaks.','Koha e ecjes nuk përfshin vizitat dhe pushimet.')}</p>
            {routeStatus==='unavailable'&&visibleRoutes.length<eligibleDays.length&&<button className="mj-text-button" onClick={()=>setRouteRetry(value=>value+1)}>{copy('Yolu tekrar hesapla','Retry walking route','Provo rrugën sërish')}</button>}
            {(activeDay?[activeDay]:daysArray).map(day=>{const stops=journeyDayStops(journey,day);const schedule=schedules.get(day)!;return <div key={day} className="mj-day-list">{activeDay===null&&<h4 style={{color:dayColors[(day-1)%dayColors.length]}}>{dayName(day)}</h4>}{!stops.length&&<p className="mj-empty">{copy('Bu gün boş. Keşfettiğin bir mekânı ekle.','This day is empty. Add a place you discover.','Kjo ditë është bosh. Shto një vend të zbuluar.')}</p>}{stops.map((stop,index)=>{const timing=schedule.stops.find(s=>s.stopId===stop.id);return <article key={stop.id} className={`mj-stop ${selectedId===stop.place.id?'selected':''}`}><JourneyPlacePhoto place={withPhoto(stop.place)} compact/><button className="mj-stop-main" data-journey-place={stop.place.id} data-guide="journey-edit" onClick={event=>selectPlace(stop.place.id,day,false,event?.currentTarget)}><span className="mj-stop-number" style={{background:dayColors[(day-1)%dayColors.length]}}>{index+1}</span><span><small>{timing?`${timing.timing==='provisional'?'≈ ':''}${formatJourneyTime(timing.startMinutes)}`:''} · {stop.durationMinutes} {copy('dk','min','min')}{stop.fixedTime?` · ${copy('Sabit saat','Fixed time','Orë fikse')}`:''}</small><strong>{stop.place.name||label(stop.place)}</strong><small>{label(stop.place)}</small>{stop.note&&<small className="mj-stop-reason"><RouteTranslation text={stop.note} sourceLocale={journeyStopNoteLocale(journey, stop)} accessToken={accessToken}/></small>}</span><Icon name="chevron" size={16}/></button>{timing&&timing.travelMinutes!==null&&index>0&&<p className="mj-travel-time">↗ {Math.ceil(timing.travelMinutes)} {copy('dk yürüme','min walk','min ecje')} · {routes[day]?.sourceUrl==='https://maps.apple.com/'?'Apple Maps':routes[day]?.sourceUrl==='https://routing.openstreetmap.de/'?'OSRM · FOSSGIS':'OpenRouteService'}</p>}{timing?.issues.filter(issue=>issue!=='hours-unknown'&&issue!=='travel-unknown').map(issue=><p className="mj-warning" key={issue}>{issueLabel(issue)}</p>)}<div className="mj-stop-actions"><button aria-label={`${stop.place.name}: ${copy('Yukarı taşı','Move up','Lëviz lart')}`} disabled={index===0} onClick={()=>safeChange(()=>reorderJourneyStop(journey,stop.id,-1))}>↑</button><button aria-label={`${stop.place.name}: ${copy('Aşağı taşı','Move down','Lëviz poshtë')}`} disabled={index===stops.length-1} onClick={()=>safeChange(()=>reorderJourneyStop(journey,stop.id,1))}>↓</button><button data-guide="journey-edit" onClick={event=>selectPlace(stop.place.id,day,true,event?.currentTarget)}>{copy('Düzenle / başka güne taşı','Edit / move to another day','Ndrysho / lëviz në ditë tjetër')}</button></div>{schedule.breaks.filter(rest=>rest.afterStopId===stop.id).map((rest,i)=><p key={i} className="mj-break">☕ {rest.durationMinutes} {copy('dk','min','min')} · {rest.kind==='meal'?copy('Yemek molası','Meal break','Pushim për ushqim'):copy('Dinlenme','Rest','Pushim')}</p>)}</article>;})}</div>;})}
            <button className="mj-add-stop" onClick={()=>void discover('route')}>＋ {copy('Yeni mekân ekle','Add a place','Shto një vend')}</button>{onUpdateTrip&&initialJourney?.id===journey.id&&<button className="mj-text-button" disabled={saveBusy} onClick={()=>void save(true)}>{copy('Planlarıma kopya kaydet','Save a copy to my plans','Ruaj një kopje te planet')}</button>}<button className="mj-text-button" onClick={()=>{setStep('setup');setSurveyScope('new');setSurveyValues(undefined);setGenerationError('');setSavedJourneys(readMapJourneys(ownerId));}}>{copy('Başka bir plan oluştur veya aç','Create or open another plan','Krijo ose hap një plan tjetër')}</button>
            {journey.planning&&<button className="jt-open" onClick={returnToTour}><Icon name="route" size={18}/>{locale==='ro'?'Înapoi la traseu':copy('Rotaya dön','Back to route','Kthehu te rruga')}</button>}
          </>}
        </div>
      </section>
    </div>
    {closePrompt}
  </div>;
}

function AddPlace({dayCount,initialDay,onAdd}:{dayCount:number;initialDay:number;onAdd:(day:number,duration:number,note:string)=>void}) {
  const {copy}=useI18n();const [day,setDay]=useState(initialDay);const[duration,setDuration]=useState(45);const[note,setNote]=useState('');
  return <div className="mj-stop-editor"><div className="mj-fields"><label>{copy('Hangi gün?','Which day?','Cila ditë?')}<select value={day} onChange={e=>setDay(Number(e.target.value))}>{Array.from({length:dayCount},(_,i)=><option key={i} value={i+1}>{copy(`${i+1}. gün`,`Day ${i+1}`,`Dita ${i+1}`)}</option>)}</select></label><label>{copy('Ziyaret (dk)','Visit (min)','Vizita (min)')}<input type="number" min={5} max={480} step={5} value={duration} onChange={e=>setDuration(Number(e.target.value))}/></label></div><label>{copy('Not (isteğe bağlı)','Note (optional)','Shënim (opsional)')}<input value={note} maxLength={500} onChange={e=>setNote(e.target.value)}/></label><button className="mj-primary" disabled={duration<5||duration>480} onClick={()=>onAdd(day,duration,note)}>{copy('Planıma ekle','Add to my plan','Shto në planin tim')}</button></div>;
}
function StopEditor({stop,dayCount,onChange,onMove,onRemove}:{stop:JourneyStop;dayCount:number;onChange:(patch:Partial<Pick<JourneyStop,'durationMinutes'|'note'|'fixedTime'|'priority'>>)=>void;onMove:(day:number)=>void;onRemove:()=>void}) {
  const {copy}=useI18n();const[duration,setDuration]=useState(stop.durationMinutes);const[note,setNote]=useState(stop.note);const[time,setTime]=useState(stop.fixedTime||'');const[priority,setPriority]=useState(stop.priority);
  return <div className="mj-stop-editor"><label>{copy('Başka güne taşı','Move to another day','Lëviz në ditë tjetër')}<select value={stop.day} onChange={e=>onMove(Number(e.target.value))}>{Array.from({length:dayCount},(_,i)=><option key={i} value={i+1}>{copy(`${i+1}. gün`,`Day ${i+1}`,`Dita ${i+1}`)}</option>)}</select></label><div className="mj-fields"><label>{copy('Ziyaret (dk)','Visit (min)','Vizita (min)')}<input type="number" min={5} max={480} value={duration} onChange={e=>setDuration(Number(e.target.value))}/></label><label>{copy('Sabit rezervasyon saati','Fixed booking time','Ora fikse e rezervimit')}<input type="time" value={time} onChange={e=>setTime(e.target.value)}/></label></div><label>{copy('Not','Note','Shënim')}<input value={note} maxLength={500} onChange={e=>setNote(e.target.value)}/></label><label className="mj-check"><input type="checkbox" checked={priority==='high'} onChange={e=>setPriority(e.target.checked?'high':'normal')}/>{copy('Öncelikli durak; sırasını koru','Priority stop; keep its position','Ndalesë me përparësi; ruaj pozicionin')}</label><div className="mj-action-row"><button className="mj-primary" disabled={duration<5||duration>480} onClick={()=>onChange({durationMinutes:duration,note,fixedTime:time||null,priority})}>{copy('Değişiklikleri uygula','Apply changes','Zbato ndryshimet')}</button><button className="mj-remove" onClick={onRemove}>{copy('Plandan çıkar','Remove','Hiq nga plani')}</button></div></div>;
}
