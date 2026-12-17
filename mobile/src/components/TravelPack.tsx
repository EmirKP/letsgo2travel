import { useEffect, useMemo, useState } from 'react';
import { cityNameIndex } from '../data/cityDestinations';
import { COUNTRY_LIST } from '../data/countries';
import { alpha2FromAlpha3 } from '../data/countryIso';
import { useI18n } from '../lib/i18n';
import { journeyDayStops, type JourneyPlace, type MapJourney } from '../lib/mapJourney';
import { readMapJourneys } from '../lib/mapJourneyStorage';
import { listOpenMapPacks, subscribeOpenMapPacks, type OpenMapPackSummary } from '../lib/openMapOffline';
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
  key: string; name: string; tripId?: string; country?: string;
  plan?: MapJourney; daily?: string[];
};

function useRegions() {
  const [regions, update] = useState<OpenMapPackSummary[] | null>();
  useEffect(() => {
    let revision = 0;
    const refresh = () => {
      const id = ++revision;
      void listOpenMapPacks().then(data => { if (id === revision) update(data); })
        .catch(() => { if (id === revision) update(null); });
    };
    const unsubscribe = subscribeOpenMapPacks(refresh);
    refresh();
    return () => { revision++; unsubscribe(); };
  }, []);
  return regions;
}

function readEntries(owner: string | null) {
  const local = readMapJourneys(owner);
  const entries: PackEntry[] = readOfflineItineraries(owner).map(({trip, route}) => {
    return {
      key:'trip:' + trip.id, tripId:trip.id, name:trip.destinationCity || trip.destinationCountry,
      country:trip.destinationCode, plan:route?.mapJourney, daily:route?.dailyPlan,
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
  const [{entries, error}] = useState(() => readEntries(owner));
  const [places] = useState(() => readSavedPlaces(owner));
  const regions = useRegions();
  const [selected, select] = useState(() => {
    const match = request.tripId && entries.find(entry => entry.tripId === request.tripId
      && (!request.journeyId || entry.plan?.id === request.journeyId));
    if (match) return match.key;
    if (request.journeyId) return entries.find(entry => entry.plan?.id === request.journeyId)?.key;
    return request.tripId ? undefined : (entries.find(entry => entry.plan) ?? entries[0])?.key;
  });
  const current = entries.find(entry => entry.key === selected);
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
  return <Sheet open size="large" className="travel-pack-sheet" title={copy("İnternetsiz seyahat", "Offline travel", "Udhëtim pa internet")} onClose={onClose}>
    <div className="travel-pack">
      {error && <p role="alert">{copy("Kayıtlı rotalar okunamadı.", "Could not read saved routes.", "Itineraret e ruajtura nuk u lexuan.")}</p>}
      {entries.length > 0 && <div className="travel-pack-selects">
        <label>{copy("Seyahat", "Trip", "Udhëtimi")}
          <select disabled={busy} value={selected ?? ''} onChange={event => { select(event.target.value); choose(''); setDay(1); }}>
            {!selected && <option disabled value="">{copy("Seyahat seç", "Select a trip", "Zgjidh udhëtimin")}</option>}
            {entries.map(item => <option value={item.key} key={item.key}>{item.name}{item.tripId ? ' · ' + copy("Seyahat", "Trip", "Udhëtimi") : ''}</option>)}
          </select>
        </label>
        {dayCount > 1 && <label>{copy("Gün", "Day", "Dita")}
          <select value={day} disabled={busy} onChange={event => setDay(Number(event.target.value))}>
            {Array.from({length:dayCount}, (_,i) => <option key={i} value={i+1}>{i+1} / {dayCount}</option>)}
          </select>
        </label>}
      </div>}
      <CountryPicker disabled={busy} label={copy("Gidilecek ülke", "Destination country", "Vendi i destinacionit")}
        placeholder={copy("Ülke seç", "Choose country", "Zgjidh shtetin")} value={country} onChange={choose} options={countries}/>
      {!stops.length && (!current?.daily?.[day-1] || plan) && <div className="travel-pack-empty">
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
      <TravelPackDownloads key={JSON.stringify([selected, day, country])} stops={stops} plan={plan} regions={regions}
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
