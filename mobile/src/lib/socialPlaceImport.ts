import { normalizeSearchText } from './searchText';
import type { JourneyPlace } from './mapJourney';
import type { MapAreaResult } from './travelMapClient';

export type SharedPlace = { platform: 'Instagram' | 'TikTok' | 'Apple Maps' | 'Google Maps'; suggestion: string };

// Only the reviewed place name may be sent to the existing map search.
// Exclude URLs, handles, phone numbers and IDs, even when typed into the name field.
export function placeSearchText(text: string): string {
  const value = text.normalize('NFKC').trim().replace(/ +/g, ' ');
  if (value.length < 2 || value.length > 80 || !/\p{L}/u.test(value) ||
      /[^\p{L}\p{M}0-9 ,&'’()-]/u.test(value) || value.replace(/\D/g, '').length > 4 ||
      /\b(?:https?|www|whatsapp|instagram|tiktok|email|tel|dm|sms|telegram)\b/i.test(value)) return '';
  return value;
}

function linkInfo(raw: string): SharedPlace | null {
  if (!/^https:\/\/[a-z.]+\//i.test(raw) || /[\\\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(raw)) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  const path = url.pathname;
  // Only use the visible place label. Never interpret a coordinate, tracking
  // parameter, route origin or redirect destination as a point to add.
  const hint = (key: string) => {
    const values = url.searchParams.getAll(key);
    return values.length === 1 ? placeSearchText(values[0]) : '';
  };
  if (url.hostname === 'maps.apple.com' && /^\/(?:place|maps)?\/?$/.test(path)) {
    return {platform:'Apple Maps', suggestion:hint(url.searchParams.has('name') ? 'name' : 'q')};
  }
  if (url.hostname === 'maps.app.goo.gl' && /^\/[\w-]+\/?$/.test(path))
    return {platform:'Google Maps', suggestion:''};
  if (['www.google.com','google.com','maps.google.com'].includes(url.hostname)) {
    if (/^\/maps(?:\/search)?\/?$/.test(path) || (url.hostname === 'maps.google.com' && path === '/'))
      return {platform:'Google Maps', suggestion:hint(url.searchParams.has('query') ? 'query' : 'q')};
    const venue = path.match(/^\/maps\/place\/([^/]+)/);
    if (venue) {
      try { return {platform:'Google Maps', suggestion:placeSearchText(decodeURIComponent(venue[1].replaceAll('+',' ')))}; }
      catch { return null; }
    }
  }
  if (['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(url.hostname)) {
    const location = path.match(/^\/explore\/locations\/\d+\/([^/]+)\/?$/i);
    if (location) {
      try {
        const slug = decodeURIComponent(location[1]).replaceAll('-', ' ');
        return { platform: 'Instagram', suggestion: placeSearchText(slug) };
      } catch { return null; }
    }
    if (/^\/(?:(?:[\w.]+\/)?(?:reels?|tv|p)|share(?:\/(?:reel|p))?)\/[\w-]+\/?$/i.test(path))
      return { platform: 'Instagram', suggestion: '' };
  }
  const short = ['vm.tiktok.com', 'vt.tiktok.com'].includes(url.hostname) && /^\/[\w-]+\/?$/.test(path);
  if (short || (['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'].includes(url.hostname) &&
      /^\/(?:@[\w.]+\/(?:video|photo)\/\d+|t\/[\w-]+)\/?$/.test(path)))
    return { platform: 'TikTok', suggestion: '' };
  return null;
}

function trimLink(raw: string) {
  let link = raw.replace(/[.,;!?]+$/, '');
  if (!link.endsWith(')')) return link;
  const unmatched = (link.match(/\)/g)?.length ?? 0) - (link.match(/\(/g)?.length ?? 0);
  if (unmatched > 0) link = link.slice(0, -Math.min(unmatched, link.match(/\)+$/)![0].length));
  return link;
}

// Never resolve a redirect or fetch a social post. Return no URL, raw caption or tracking data.
export function readSharedPlace(input: string, known: readonly JourneyPlace[] = []): SharedPlace | null {
  if (input.length > 4096) return null;
  const urls = input.match(/https?:\/\/[^\s<>"“”]+/gi);
  if (urls?.length !== 1) return null;
  const info = linkInfo(trimLink(urls[0]));
  if (!info || info.suggestion) return info;
  const caption = input.replace(urls[0], '').trim();
  return { ...info, suggestion: suggestedPlaceName(caption, known) };
}

function labelMatches(caption: string) {
  return [...caption.matchAll(/(?:📍\uFE0F?|(?:^|\s)(?:konum|mek[aâ]n|adres|location|place|address|vendi|vendndodhja|adresa|loca[țt]ie|locul)\s*[:：])[ \t]*([^\r\n📍#|;]+)/giu)];
}

function labelName(text: string) {
  return placeSearchText(text.replace(/\s+@.*/, '').trim().replace(/,+$/, ''));
}

// A post can mention several stops. These are choices, never search requests.
export function placeLabels(text: string): string[] {
  if (text.length > 4096) return [];
  const caption = text.replace(/https?:\/\/[^\s<>"“”]+/gi, raw => linkInfo(trimLink(raw)) ? '' : raw);
  const labels = new Map<string,string>();
  for (const match of labelMatches(caption)) {
    const name = labelName(match[1]);
    const key = normalizeSearchText(name);
    if (name && !labels.has(key)) labels.set(key, name);
  }
  return [...labels.values()];
}

/** A map link and the post's caption can point at different venues. */
export function placeChoices(text: string, suggestion: string): string[] {
  const labels = placeLabels(text);
  const hint = placeSearchText(suggestion);
  if (!hint) return labels;
  // A native share may have a checked plain venue name without a pin marker.
  if (!labels.length && text.length <= 80) {
    const name = suggestedPlaceName(text);
    if (name) labels.push(name);
  }
  const key = normalizeSearchText(hint);
  if (!labels.some(label => normalizeSearchText(label) === key)) labels.unshift(hint);
  return labels.length > 1 ? labels : [];
}

export function suggestedPlaceName(caption: string, known: readonly JourneyPlace[] = []): string {
  let suggestion = '';
  const labels = labelMatches(caption);
  if (labels.length === 1) return labelName(labels[0][1]);
  if (labels.length || !caption) return '';

  // Don't forward prose. Suggest a locally recognised name, or a short named venue.
  const words = ' ' + normalizeSearchText(caption).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
  const matches = new Set(known.filter(place => {
    const name = normalizeSearchText(place.name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return name.length >= 4 && words.includes(' ' + name + ' ');
  }).map(place => place.name));
  if (matches.size === 1) suggestion = placeSearchText([...matches][0]);
  else if (!matches.size && /\b(?:kulesi|meydani|cesmesi|muzesi|sarayi|camii|museum|tower|palace|cafe|park|restaurant|muzeu|kulla|sheshi|muzeul|turnul|piata)\b/.test(normalizeSearchText(caption))) {
    suggestion = placeSearchText(caption);
  }
  return suggestion;
}

export function mapPlaceForReview(result: MapAreaResult, fetchedAt: string): JourneyPlace | null {
  // A postal area or a city is not a provider point of interest.
  if (result.kind !== 'place') return null;
  const { id, name, address, latitude, longitude, category, sourceUrl } = result;
  return { id, name, address, latitude, longitude, category: category || 'attraction', sourceUrl, fetchedAt,
    description: null, hours: null, free: null, accessible: null, website: null, representedCountry: null };
}
