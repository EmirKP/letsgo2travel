import { normalizeSearchText } from './searchText';
import type { JourneyPlace } from './mapJourney';
import type { MapAreaResult } from './travelMapClient';

export type SharedPlace = { platform: 'Instagram' | 'TikTok'; suggestion: string };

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

// Never resolve a redirect or fetch a social post. Return no URL, raw caption or tracking data.
export function readSharedPlace(input: string, known: readonly JourneyPlace[] = []): SharedPlace | null {
  if (input.length > 4096) return null;
  const urls = input.match(/https?:\/\/[^\s<>"“”]+/gi);
  if (urls?.length !== 1) return null;
  const info = linkInfo(urls[0].replace(/[).,;!?]+$/, ''));
  if (!info || info.suggestion) return info;
  const caption = input.replace(urls[0], '').trim();
  return { ...info, suggestion: suggestedPlaceName(caption, known) };
}

export function suggestedPlaceName(caption: string, known: readonly JourneyPlace[] = []): string {
  let suggestion = '';
  const labels = [...caption.matchAll(/(?:📍\uFE0F?|(?:^|\s)(?:konum|mek[aâ]n|adres|location|place|address|vendi|vendndodhja|adresa|loca[țt]ie|locul)\s*[:：])\s*([^\r\n📍#|;]+)/giu)];
  if (labels.length === 1) suggestion = placeSearchText(labels[0][1].replace(/\s+@.*/, ''));
  if (labels.length || !caption) return suggestion;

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
