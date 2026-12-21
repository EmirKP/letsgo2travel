import { explorerCountryAliases } from '../../../lib/leaderboard/countries';
import { communityRegionForCountry } from '../data/communityDiscovery';
import { alpha2FromAlpha3 } from '../data/countryIso';
import type { TravelVerification } from '../types';
import type { CityStamp } from './journeyStamps';
import type { VisitSeal } from './visitSeal';
import type { PastVisit } from './pastVisits';

const southAmerica = new Set('AR BO BR BV CL CO EC FK GF GS GY PE PY SR UY VE'.split(' '));

// Follow the same geographic assignments as the community catalogue. Its
// Turkey and Middle East filters are travel categories, not extra continents.
export function continent(code: string) {
  const iso = alpha2FromAlpha3(code);
  if (iso === 'AQ') return 'antarctica';
  const region = communityRegionForCountry(iso);
  if (region === 'turkey' || region === 'middle-east') return 'asia';
  if (region === 'americas') return southAmerica.has(iso) ? 'south-america' : 'north-america';
  return region;
}

function canonical(raw?: string) {
  const key = raw?.trim().toUpperCase();
  return key && Object.hasOwn(explorerCountryAliases, key) ? explorerCountryAliases[key] : '';
}

function calendarDay(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return '';
  const at = new Date(value + 'T12:00:00Z');
  return Number.isFinite(+at) && at.toISOString().slice(0, 10) === value ? value : '';
}

export type CardEntry = {
  code: string;
  source: 'manual' | 'document' | 'local' | 'server';
  date: string;
};

export function collectedCities(cityStamps:readonly CityStamp[], visits:readonly PastVisit[]) {
  const key=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').trim().replace(/\s+/g,' ');
  const earned=[...new Map(cityStamps.map(row=>[row.key,row])).values()];
  const names=new Set(earned.flatMap(row=>[key(row.key),key(row.city)]));
  const manual=new Map<string,PastVisit>();
  for(const row of visits) {
    const id=row.code+':'+key(row.city);
    if(!names.has(key(row.city)) && (manual.get(id)?.date||'')<row.date)manual.set(id,row);
  }
  return [
    ...earned.map(row=>({...row,manual:false as const,date:calendarDay(row.date)})),
    ...[...manual].map(([key,row])=>({...row,key:'manual:'+key,manual:true as const})),
  ].sort((a,b)=>b.date.localeCompare(a.date));
}

export function explorerCollection(
  manual: readonly string[],
  documents: readonly TravelVerification[],
  server: readonly VisitSeal[],
  local: readonly VisitSeal[],
  cityStamps: readonly CityStamp[],
  visits: readonly PastVisit[] = [],
) {
  const byCode = new Map<string, CardEntry>();
  function add(raw: string | undefined, source: CardEntry['source'], day = '') {
    const code = canonical(raw);
    if (!code) return;
    // List creation and document submission are not dates of travel. Only
    // a captured stamp can supply the calendar date shown on this card.
    const date = calendarDay(day) || byCode.get(code)?.date || '';
    byCode.set(code, { code, source, date });
  }
  manual.forEach(code => add(code, 'manual'));
  visits.forEach(row => add(row.code, 'manual'));
  local.forEach(seal => add(seal.code, 'local', seal.date));
  documents.forEach(row => {
    if (row.status === 'approved' && row.verification_method === 'document') add(row.country_code, 'document');
  });
  server.forEach(seal => add(seal.code, 'server', seal.date));
  const countries = [...byCode.values()].sort((a, b) => b.date.localeCompare(a.date));
  const codes = countries.map(row => row.code);
  const continents = [...new Set(codes.map(continent).filter(c => c !== null))];
  const cities = collectedCities(cityStamps, visits);
  const stamps = countries.filter(row => row.source !== 'manual').length + cities.filter(row=>!row.manual).length;
  return { countries, codes, continents, cities, stamps };
}

export type ExplorerCollection = ReturnType<typeof explorerCollection>;

export type CardTotals = {
  countries: number;
  cities: number;
  continents: number;
  stamps: number;
  routes: number;
  favourites: number;
  verified: number | null;
};

export function cardTotals(collection: ExplorerCollection, routes: number, favourites: number, verified: number | null): CardTotals {
  return {
    countries: collection.countries.length, cities: collection.cities.length,
    continents: collection.continents.length, stamps: collection.stamps,
    routes, favourites, verified,
  };
}

// Only a deliberately public handle is eligible. Never use the profile
// display-name fallback, which can be the local part of the user's email.
export function cardHandle(value?: string | null) {
  const handle = value?.trim().replace(/^@/, '');
  return handle && /^[\p{L}\p{N}_.-]{1,32}$/u.test(handle) ? '@' + handle : '';
}

export type CardPrivacy = { handle: boolean; countries: boolean; dates: boolean };
export const privateCard: CardPrivacy = { handle: false, countries: false, dates: false };

export function cardArtwork(
  totals: CardTotals, handle: string, countries: readonly CardEntry[], privacy: CardPrivacy,
) {
  return {
    totals,
    handle: privacy.handle ? cardHandle(handle) : '',
    highlights: privacy.countries ? countries.slice(0, 3).map(row => ({
      code: row.code, date: privacy.dates ? row.date : '', stamped: row.source !== 'manual',
    })) : [],
  };
}
export type CardArtwork = ReturnType<typeof cardArtwork>;
