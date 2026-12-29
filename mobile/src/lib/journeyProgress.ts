import { journeyDayStops, validateMapJourney, type MapJourney } from "./mapJourney";

export const JOURNEY_GUIDE_TTL_MS = 8 * 60 * 60 * 1000;
export type JourneyProgress = {
  version: 1; ownerId: string; journeyId: string; day: number;
  stopIds: string[]; completedStopIds: string[];
  /** Incomplete stops moved to the end of today’s queue, without rewriting the saved plan. */
  deferredStopIds?: string[];
  /** Explicit itinerary closure, distinct from pausing or finishing a single day. */
  tripFinishedAt?: string;
  startedAt: string | null; expiresAt: string | null; endedAt: string | null; updatedAt: string;
};
const eventName = "l2t:journey-progress";
const owner = (ownerId?: string | null) => ownerId || "guest";
const key = (ownerId?: string | null) => `l2t:journey-progress:v1:${encodeURIComponent(owner(ownerId))}`;
const iso = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const identifier = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9._:/-]{1,160}$/.test(value);

export function validJourneyProgress(value: unknown, ownerId?: string | null): value is JourneyProgress {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as JourneyProgress;
  if (p.version !== 1 || p.ownerId !== owner(ownerId) || !identifier(p.journeyId) || !Number.isInteger(p.day) || p.day < 1 || p.day > 14
    || !Array.isArray(p.stopIds) || p.stopIds.length > 120 || p.stopIds.some(id => !identifier(id)) || new Set(p.stopIds).size !== p.stopIds.length
    || !Array.isArray(p.completedStopIds) || p.completedStopIds.some(id => !p.stopIds.includes(id)) || new Set(p.completedStopIds).size !== p.completedStopIds.length
    || (p.deferredStopIds !== undefined && (!Array.isArray(p.deferredStopIds) || p.deferredStopIds.some(id => !p.stopIds.includes(id) || p.completedStopIds.includes(id)) || new Set(p.deferredStopIds).size !== p.deferredStopIds.length))
    || !iso(p.updatedAt) || !(p.endedAt === null || iso(p.endedAt))
    || (p.tripFinishedAt !== undefined && (!iso(p.tripFinishedAt) || !p.endedAt || Date.parse(p.tripFinishedAt)<Date.parse(p.endedAt)))) return false;
  if (p.startedAt === null || p.expiresAt === null) return p.startedAt === null && p.expiresAt === null && p.endedAt === null && !p.completedStopIds.length && !p.deferredStopIds?.length;
  return iso(p.startedAt) && iso(p.expiresAt) && Date.parse(p.expiresAt) - Date.parse(p.startedAt) === JOURNEY_GUIDE_TTL_MS
    && (p.endedAt === null || Date.parse(p.endedAt) >= Date.parse(p.startedAt));
}

function readAll(ownerId?: string | null): JourneyProgress[] {
  const raw = localStorage.getItem(key(ownerId));
  if (raw === null) return [];
  const data = JSON.parse(raw);
  if (data?.version !== 1 || data.ownerId !== owner(ownerId) || !Array.isArray(data.entries) || data.entries.length > 30
    || data.entries.some((item: unknown) => !validJourneyProgress(item, ownerId))
    || new Set(data.entries.map((item:JourneyProgress)=>`${item.journeyId}:${item.day}`)).size!==data.entries.length) throw new Error("invalid-progress-storage");
  return data.entries.map((item: JourneyProgress) => ({ version: 1, ownerId: item.ownerId, journeyId: item.journeyId, day: item.day,
    ...(item.tripFinishedAt ? {tripFinishedAt:item.tripFinishedAt} : {}),
    stopIds: [...item.stopIds], completedStopIds: [...item.completedStopIds], ...(item.deferredStopIds?.length ? {deferredStopIds:[...item.deferredStopIds]} : {}), startedAt: item.startedAt, expiresAt: item.expiresAt, endedAt: item.endedAt, updatedAt: item.updatedAt }));
}
/** A fresh, validated snapshot. Never persist reconciled data just to render a summary. */
export function readStoredJourneyProgress(ownerId?: string | null) { return readAll(ownerId); }
function writeAll(ownerId: string | null | undefined, entries: JourneyProgress[]) {
  localStorage.setItem(key(ownerId), JSON.stringify({ version: 1, ownerId: owner(ownerId), entries: entries.slice(0,30) }));
  window.dispatchEvent(new CustomEvent(eventName, { detail: { ownerId: owner(ownerId) } }));
}
function stopsFor(journey: MapJourney, day: number) {
  if (!validateMapJourney(journey) || !Number.isInteger(day) || day < 1 || day > journey.dayCount) throw new Error("invalid-journey-day");
  return journeyDayStops(journey,day).map(stop=>stop.id);
}
export function journeyProgressIsActive(progress: JourneyProgress, now = Date.now()) {
  return progress.startedAt !== null && progress.endedAt === null && progress.expiresAt !== null && Date.parse(progress.startedAt) <= now && now < Date.parse(progress.expiresAt);
}
export function reconcileJourneyProgress(progress: JourneyProgress, stopIds: readonly string[], now = Date.now()): JourneyProgress {
  const completedStopIds = progress.completedStopIds.filter(id=>stopIds.includes(id));
  const deferredStopIds = progress.deferredStopIds?.filter(id=>stopIds.includes(id) && !completedStopIds.includes(id));
  const expired = progress.expiresAt !== null && now >= Date.parse(progress.expiresAt);
  return { ...progress, stopIds: [...stopIds], completedStopIds, ...(deferredStopIds ? {deferredStopIds} : {}),
    endedAt: progress.endedAt || (expired ? progress.expiresAt : progress.startedAt && completedStopIds.length === stopIds.length ? new Date(now).toISOString() : null) };
}
export function readJourneyProgress(ownerId: string | null | undefined, journey: MapJourney, day: number, now = Date.now()): JourneyProgress {
  const stopIds=stopsFor(journey,day), stored=readAll(ownerId).find(item=>item.journeyId===journey.id&&item.day===day);
  return stored ? reconcileJourneyProgress(stored,stopIds,now) : { version:1,ownerId:owner(ownerId),journeyId:journey.id,day,stopIds,completedStopIds:[],startedAt:null,expiresAt:null,endedAt:null,updatedAt:new Date(now).toISOString() };
}
function storeProgress(ownerId: string | null | undefined, progress: JourneyProgress, endOther = false) {
  if (!validJourneyProgress(progress,ownerId)) throw new Error("invalid-journey-progress");
  const stored = readAll(ownerId);
  const previous = stored.find(item=>item.journeyId===progress.journeyId && item.day===progress.day);
  if (!endOther && previous && JSON.stringify(previous)===JSON.stringify(progress)) return progress;
  const entries=stored.filter(item=>item!==previous);
  const next = endOther ? entries.map(item=>{
    if(journeyProgressIsActive(item,Date.parse(progress.updatedAt))) return {...item,endedAt:progress.updatedAt,updatedAt:progress.updatedAt};
    return item.journeyId===progress.journeyId && item.tripFinishedAt ? {...item,tripFinishedAt:undefined} : item;
  }) : entries;
  writeAll(ownerId,[progress,...next]);return progress;
}
export function startJourneyProgress(ownerId: string | null | undefined, journey: MapJourney, day: number, now = Date.now()) {
  const previous=readJourneyProgress(ownerId,journey,day,now);
  if (!previous.stopIds.length) throw new Error("empty-journey-day");
  if (journeyProgressIsActive(previous,now)) return previous;
  const startedAt=new Date(now).toISOString();
  return storeProgress(ownerId,{...previous,tripFinishedAt:undefined,completedStopIds:previous.completedStopIds.length===previous.stopIds.length?[]:previous.completedStopIds,startedAt,expiresAt:new Date(now+JOURNEY_GUIDE_TTL_MS).toISOString(),endedAt:null,updatedAt:startedAt},true);
}
/** A last-day confirmation is stale if a different day has been restarted. */
export function anotherJourneyDayIsActive(ownerId:string|null|undefined, plan:MapJourney, now=Date.now()) {
  return readAll(ownerId).some(item=>item.journeyId===plan.id && item.day!==plan.dayCount && journeyProgressIsActive(item,now));
}

/** Keep the saved route and completed stops, including when the user starts another trip. */
export function finishJourney(ownerId:string|null|undefined,plan:MapJourney,expectedStart:string,now=Date.now()){
  const previous=readJourneyProgress(ownerId,plan,plan.dayCount,now);
  if(!previous.startedAt || previous.startedAt!==expectedStart || !previous.endedAt || now<Date.parse(previous.endedAt)
    || !previous.stopIds.length || previous.completedStopIds.length!==previous.stopIds.length)throw new Error('journey-not-complete');
  if(previous.tripFinishedAt)return previous;
  if(anotherJourneyDayIsActive(ownerId,plan,now))throw new Error('journey-day-changed');
  return storeProgress(ownerId,{...previous,tripFinishedAt:new Date(now).toISOString()});
}
export function completeJourneyStop(ownerId: string | null | undefined, journey: MapJourney, day: number, stopId: string, completed: boolean, now = Date.now()) {
  const previous=readJourneyProgress(ownerId,journey,day,now);
  if (!journeyProgressIsActive(previous,now) || !previous.stopIds.includes(stopId)) throw new Error("inactive-journey-stop");
  const selected=new Set(previous.completedStopIds);if(completed)selected.add(stopId);else selected.delete(stopId);
  const next=reconcileJourneyProgress({...previous,completedStopIds:previous.stopIds.filter(id=>selected.has(id)),updatedAt:new Date(now).toISOString()},previous.stopIds,now);
  return storeProgress(ownerId,next);
}
export function nextJourneyStopId(progress: JourneyProgress) {
  const waiting = progress.deferredStopIds ?? [];
  const remaining = progress.stopIds.filter(id=>!progress.completedStopIds.includes(id));
  return remaining.find(id=>!waiting.includes(id)) ?? waiting.find(id=>remaining.includes(id));
}
export function deferJourneyStop(ownerId: string | null | undefined, journey: MapJourney, day: number, stopId: string, now=Date.now()) {
  const previous = readJourneyProgress(ownerId,journey,day,now);
  if (!journeyProgressIsActive(previous,now) || nextJourneyStopId(previous)!==stopId
    || previous.stopIds.length - previous.completedStopIds.length < 2) throw new Error("invalid-deferred-stop");
  const deferredStopIds = [...(previous.deferredStopIds ?? []).filter(id=>id!==stopId),stopId];
  return storeProgress(ownerId,{...previous,deferredStopIds,updatedAt:new Date(now).toISOString()});
}

/** A deep link's explicit day takes precedence over this hint. */
export function resumeJourneyDay(ownerId: string | null | undefined, journey: MapJourney) {
  try {
    const now=Date.now();
    const entries=readAll(ownerId).filter(p=>p.journeyId===journey.id && p.day<=journey.dayCount && p.startedAt)
      .sort((a,b)=>Number(journeyProgressIsActive(b,now))-Number(journeyProgressIsActive(a,now)) || b.updatedAt.localeCompare(a.updatedAt));
    if(!entries.length)return 1;
    const completed=new Set<number>();
    let open:number|undefined;
    for(const entry of entries){
      const stops=journeyDayStops(journey,entry.day);
      if(!stops.length)continue;
      if(stops.some(stop=>!entry.completedStopIds.includes(stop.id))){
        open??=entry.day;
        continue;
      }
      if(entry.day===journey.dayCount && entry.tripFinishedAt && stops.length===entry.stopIds.length)return 1;
      completed.add(entry.day);
    }
    if(open)return open;
    // The guide's "next day" action and a later reopen should lead to the same
    // place. Skip blank days without starting a guide or granting visits.
    const last=entries[0].day;
    for(let i=0;i<journey.dayCount;i++){
      const day=(last+i)%journey.dayCount+1;
      if(!completed.has(day)&&journeyDayStops(journey,day).length)return day;
    }
    if(completed.has(journey.dayCount))return journey.dayCount;
  } catch { /* The guide itself reports unreadable storage without replacing it. */ }
  return 1;
}

export function endJourneyProgress(ownerId: string | null | undefined, journey: MapJourney, day: number, now=Date.now()) {
  const previous=readJourneyProgress(ownerId,journey,day,now);
  if (!previous.startedAt) return previous;
  return storeProgress(ownerId,{...previous,endedAt:previous.endedAt||new Date(now).toISOString(),updatedAt:new Date(now).toISOString()});
}
/** For an intentional edit only. Opening a copy must use readJourneyProgress. */
export function persistReconciledJourneyProgress(ownerId: string | null | undefined, journey: MapJourney, day: number, now=Date.now()) {
  const progress=readJourneyProgress(ownerId,journey,day,now);
  if(progress.startedAt)storeProgress(ownerId,progress);
  return progress;
}
export function clearJourneyProgressOwner(ownerId?: string | null) {
  try { localStorage.removeItem(key(ownerId)); window.dispatchEvent(new CustomEvent(eventName,{detail:{ownerId:owner(ownerId)}})); } catch { /* Native account cleanup still runs if device storage fails. */ }
}
export function subscribeJourneyProgress(ownerId: string | null | undefined, callback:()=>void) {
  const changed=(event:Event)=>{if((event as CustomEvent<{ownerId?:string}>).detail?.ownerId===owner(ownerId))callback();};
  const stored=(event:StorageEvent)=>{if(!event.key||event.key===key(ownerId))callback();};
  window.addEventListener(eventName,changed);window.addEventListener("storage",stored);
  return()=>{window.removeEventListener(eventName,changed);window.removeEventListener("storage",stored);};
}
