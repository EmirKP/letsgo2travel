import { useEffect, useMemo, useState } from 'react';
import { cityNameIndex } from '../data/cityDestinations';
import { COUNTRY_LIST } from '../data/countries';
import { alpha2FromAlpha3 } from '../data/countryIso';
import { useI18n } from '../lib/i18n';
import { formatCalendarDate } from '../lib/localeFormatting';
import { journeyDayStops, type JourneyPlace, type MapJourney } from '../lib/mapJourney';
import { readMapJourneys } from '../lib/mapJourneyStorage';
import { listOpenMapPacks, subscribeOpenMapPacks, type OpenMapDownload } from '../lib/openMapOffline';
import { readOfflineItineraries } from '../lib/offlineTrips';
import { readSavedPlaces } from '../lib/savedPlaces';
import { routeCountry, type TravelPackRequest } from '../lib/travelPack';
import { CountryPicker } from './CountryPicker';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { TravelPackDownloads, type PackTool } from './TravelPackDownloads';
import './travel-pack.css';

export type { TravelPackRequest };
type PackEntry = {
  key: string; name: string; tripId?: string; country?: string; startDate?: string;
  plan?: MapJourney; daily?: string[];
};

function entryVersion(entry?: PackEntry) {
  return JSON.stringify([entry?.key, entry?.country, entry?.plan?.id, entry?.plan?.updatedAt]);
}

function useRegions() {
  const [regions, update] = useState<OpenMapDownload[] | null>();
  useEffect(() => {
    let revision = 0;
    const refresh = () => {
      const id = ++revision;
      update(undefined);
      // Unreadable records still occupy a download slot.
      void listOpenMapPacks(true).then(data => { if (id === revision) update(data); })
        .catch(() => { if (id === revision) update(null); });
    };
    const resume = () => { if (!document.hidden) refresh(); };
    const unsubscribe = subscribeOpenMapPacks(refresh);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    refresh();
    return () => {
      revision++;
      unsubscribe();
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  return regions;
}

function readEntries(owner: string | null) {
  const local = readMapJourneys(owner);
  const entries: PackEntry[] = readOfflineItineraries(owner).map(({trip, route}) => {
    return {
      key:'trip:' + trip.id, tripId:trip.id, name:trip.destinationCity || trip.destinationCountry,
      country:trip.destinationCode, startDate:trip.startDate, plan:route?.mapJourney, daily:route?.dailyPlan,
    };
  });
  for (const plan of local.items) {
    if (entries.some(entry => entry.plan?.id === plan.id && entry.plan.updatedAt === plan.updatedAt)) continue;
    entries.push({key:'plan:' + plan.id, name:plan.title, plan});
  }
  return {entries, error:local.error};
}

function Address({ place }: { place: JourneyPlace }) {
  return <><strong>{place.name}</strong>
    <span>{place.address?.trim() || place.latitude.toFixed(5) + ', ' + place.longitude.toFixed(5)}</span>
    {place.id.startsWith('apple/') && <small>Apple Maps</small>}
  </>;
}

export function TravelPack({ request, owner, onTool, onClose }: {
  request: TravelPackRequest; owner: string | null; onTool: PackTool; onClose: () => void;
}) {
  const {copy, countryName, locale} = useI18n();
  const [{entries, error}, updateEntries] = useState(() => readEntries(owner));
  const [places, updatePlaces] = useState(() => readSavedPlaces(owner));
  const regions = useRegions();
  const [selected, select] = useState(() => {
    if (request.tripId) return entries.find(entry => entry.tripId === request.tripId
      && (!request.journeyId || entry.plan?.id === request.journeyId))?.key;
    if (request.journeyId) {
      // A standalone route and the copy attached to a trip can diverge.
      // Prefer the standalone version unless a specific trip was requested.
      const matches = entries.filter(entry => entry.plan?.id === request.journeyId);
      return matches.find(entry => !entry.tripId)?.key ?? (matches.length === 1 ? matches[0].key : undefined);
    }
    return (entries.find(entry => entry.plan) ?? entries[0])?.key;
  });
  const current = entries.find(entry => entry.key === selected);
  const tripLabel = copy("Seyahat", "Trip", "Udhëtimi");
  const placeholder = copy("Seyahat seç", "Select a trip", "Zgjidh udhëtimin");
  const names = useMemo(() => new Map(entries.map(item => {
    const date = item.startDate && formatCalendarDate(item.startDate, locale);
    return [item.key, item.tripId ? item.name + ' · ' + (date || tripLabel) : item.name];
  })), [entries, locale, tripLabel]);
  const plan = current?.plan;
  const [day, setDay] = useState(() => Math.max(1, Math.min(request.day ?? 1, plan?.dayCount || current?.daily?.length || 1)));
  const [chosen, choose] = useState('');
  const country = useMemo(() => chosen || current?.country || (plan ? routeCountry(plan, [
    ...cityNameIndex(), {names:['İstanbul', 'Istanbul', 'Stamboll'], countryCode:'TR', center:{latitude:41.01,longitude:28.98}},
  ]) : ''), [chosen, current, plan]);
  const countries = useMemo(() => COUNTRY_LIST.map(row => ({
    code:alpha2FromAlpha3(row.alpha3), name:countryName(row.alpha3, row.name),
  })).filter(row => row.code).sort((a, b) => a.name.localeCompare(b.name, locale)), [countryName, locale]);
  const dayCount = plan?.dayCount || current?.daily?.length || 0;
  const stops = useMemo(() => plan ? journeyDayStops(plan, day) : [], [plan, day]);
  const [busy, setBusy] = useState(false);
  const version = entryVersion(current);
  useEffect(() => {
    const resume = () => {
      if (document.hidden) return;
      const latest = readEntries(owner);
      const next = latest.entries.find(entry => entry.key === selected);
      const changed = version !== entryVersion(next);
      const lastDay = next?.plan?.dayCount || next?.daily?.length || 1;
      updateEntries(latest);
      updatePlaces(readSavedPlaces(owner));
      // Never replace a removed route with a different trip sharing its ID.
      // Remount downloads only when their subject has actually changed.
      if (!next) select(undefined);
      if (changed) choose('');
      if (day > lastDay) setDay(lastDay);
      if (changed || day > lastDay) setBusy(false);
    };
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [owner, selected, version, day]);
  return <Sheet open size="large" className="travel-pack-sheet" title={copy("İnternetsiz seyahat", "Offline travel", "Udhëtim pa internet")} onClose={onClose}>
    <div className="travel-pack">
      {error && <p role="alert">{copy("Kayıtlı rotalar okunamadı.", "Could not read saved routes.", "Itineraret e ruajtura nuk u lexuan.")}</p>}
      {entries.length > 0 && <div className="travel-pack-selects">
        <label>{tripLabel}
          <span className="pack-trip-choice">
            <select disabled={busy} value={selected ?? ''} onChange={event => { select(event.target.value); choose(''); setDay(1); }}>
              {!selected && <option disabled value="">{placeholder}</option>}
              {entries.map(item => <option value={item.key} key={item.key}>{names.get(item.key)}</option>)}
            </select>
            <span aria-hidden="true">{selected ? names.get(selected) : placeholder}</span>
            <Icon name="chevron" size={16}/>
          </span>
        </label>
        {dayCount > 1 && <label>{copy("Gün", "Day", "Dita")}
          <span className="pack-trip-choice pack-day-choice">
            <select value={day} disabled={busy} onChange={event => setDay(Number(event.target.value))}>
              {Array.from({length:dayCount}, (_,i) => <option key={i} value={i+1}>{i+1} / {dayCount}</option>)}
            </select>
            <span aria-hidden="true">{day} / {dayCount}</span>
            <Icon name="chevron" size={16}/>
          </span>
        </label>}
      </div>}
      <CountryPicker disabled={busy} label={copy("Gidilecek ülke", "Destination country", "Vendi i destinacionit")}
        placeholder={copy("Ülke seç", "Choose country", "Zgjidh shtetin")} value={country} onChange={choose} options={countries}/>
      {(current || !entries.length) && !stops.length && (!current?.daily?.[day-1] || plan) && <div className="travel-pack-empty">
        <svg aria-hidden="true" width="112" height="72" viewBox="0 0 112 72" fill="none">
          <circle cx="92" cy="14" r="11" fill="#ffdb2b"/>
          <path d="M10 20 39 10V59L10 69Z" fill="#97ceff"/>
          <path d="M39 10 69 21V70L39 59Z" fill="#367bf0"/>
          <path d="M69 21 99 11V60L69 70Z" fill="#63b5ff"/>
          <path d="M20 53C36 15 52 57 61 49S69 31 83 37" stroke="#073677" strokeWidth="3" strokeLinecap="round" strokeDasharray="4 6"/>
          <circle cx="20" cy="53" r="5" fill="#ffdb2b" stroke="#073677" strokeWidth="2"/>
          <path d="M82 39C78 34 70 26 70 19a12 12 0 0 1 24 0c0 7-8 15-12 20Z" fill="#ffdb2b" stroke="#073677" strokeWidth="2"/>
          <circle cx="82" cy="19" r="4" fill="#073677"/>
        </svg>
        <p>{plan
          ? copy("Bu gün için kayıtlı durak yok.", "No saved stops for this day.", "Nuk ka ndalesa të ruajtura për këtë ditë.")
          : copy("İnternetsiz görmek istediğin rotayı önce cihazına kaydet.", "Save a route on this device to see it offline.", "Ruaj një itinerar në pajisje për ta parë pa internet.")}</p>
      </div>}
      <TravelPackDownloads key={JSON.stringify([version, day, country])} stops={stops} plan={plan} regions={regions}
        country={country} onTool={onTool} busy={busy} setBusy={setBusy}/>
      {(stops.length > 0 || (!plan && current?.daily?.[day-1])) && <details open>
        <summary>{copy("Günün programı", "Daily itinerary", "Programi i ditës")}<Icon name="chevron" size={16}/></summary>
        {stops.length ? <ol key={`${selected}-${day}`}>{stops.map(stop => <li key={stop.id}>
          {stop.fixedTime && <time>{stop.fixedTime}</time>}<Address place={stop.place}/>
          {stop.note.trim() && <small>{stop.note}</small>}
        </li>)}</ol> : <p key={`${selected}-${day}`}>{current?.daily?.[day-1]}</p>}
      </details>}
      {places.error ? <p role="alert">{copy("Kayıtlı yerler okunamadı.", "Could not read saved places.", "Vendet e ruajtura nuk u lexuan.")}</p>
        : places.items.length > 0 && <details>
          <summary>{copy("Kayıtlı yerler", "Saved places", "Vendet e ruajtura")} · {places.items.length}<Icon name="chevron" size={16}/></summary>
          <ul>{places.items.map(({place}) => <li key={place.id}><Address place={place}/></li>)}</ul>
        </details>}
    </div>
  </Sheet>;
}
