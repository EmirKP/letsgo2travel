import { isNativePlatform, plugin } from './capacitor';
import { readSharedPlace, suggestedPlaceName, type SharedPlace } from './socialPlaceImport';

// Same window as the native iOS and Android inboxes. Only the link expires.
export const LINK_LIFETIME = 30 * 86_400_000;

export type IncomingPlace = {
  id: string;
  platform: SharedPlace['platform'] | 'Web';
  createdAt: number;
  caption: string;
  suggestion: string;
  linkSuggestion?: string;
};

// Native IDs derive from the URL. A later share of the same URL starts a
// new lifetime and must not inherit the earlier draft or pending deletion.
export const shareKey = (item: IncomingPlace) => item.id + ':' + item.createdAt;

// The extension owns the pending payload. Do not persist another copy in
// WebView storage, follow redirects or treat a shared URL as a deep link.
export function incomingPlace(value: unknown): IncomingPlace | null {
  if (!value || typeof value !== 'object') return null;
  const { id, url, text, createdAt } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)
    || typeof text !== 'string' || typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt)
    || createdAt < 1 || createdAt > 8.64e15 - LINK_LIFETIME || typeof url !== 'string'
    || url.length > 8192 || !/^https?:\/\/[^/\s\\]/i.test(url) || /[\s\\\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(url)) return null;
  let link: URL;
  try { link = new URL(url); } catch { return null; }
  if (!link.hostname || link.username || link.password) return null;
  const caption = text.replace(/https?:\/\/\S+/gi, '').trim().slice(0, 2048);
  const known = readSharedPlace(url);
  const suggestion = suggestedPlaceName(caption) || known?.suggestion || '';
  const mapName = known?.platform === 'Apple Maps' || known?.platform === 'Google Maps' ? known.suggestion : '';
  return {
    id, createdAt, caption,
    platform: known?.platform || 'Web',
    suggestion,
    // Keep the user's edit first while offering the checked map label as a
    // separate choice. Never pass its URL, tracking data or coordinates on.
    ...(mapName && mapName !== suggestion ? {linkSuggestion: mapName} : {}),
  };
}

// Serialize only the owner handshakes. An old resume must never assign the
// owner again when it returns late. Native reads and removals check owner too.
let binding: Promise<void> = Promise.resolve();
export async function readTravelShares(owner: string, active: () => boolean): Promise<IncomingPlace[]> {
  const bridge = plugin('TravelShare');
  if (!bridge) {
    if (active() && isNativePlatform()) throw new Error('share_unavailable');
    return [];
  }
  const bind = binding.then(async () => {
    if (active()) await bridge.setOwner({owner});
  });
  binding = bind.catch(() => {});
  await bind;
  if (!active()) return [];
  const result = await bridge.list({owner}) as { items: unknown[] };
  if (!active()) return [];
  if (!Array.isArray(result?.items)) throw new Error('share_read');
  const shares = result.items.flatMap(value => incomingPlace(value) ?? []);
  return shares.sort((a,b) => b.createdAt - a.createdAt);
}

export async function removeTravelShare(owner: string, id: string, createdAt?: number, active: () => boolean = () => true) {
  if (!active()) return;
  const bridge = plugin('TravelShare');
  if (!bridge) throw new Error('share_unavailable');
  if (createdAt !== undefined) {
    // Do not bind an account from a delayed confirmation. The native list
    // verifies the current owner, and remove verifies it once more.
    if (createdAt + LINK_LIFETIME <= Date.now()) return;
    const result = await bridge.list({owner}) as {items: unknown[]};
    if (!active() || createdAt + LINK_LIFETIME <= Date.now()) return;
    if (!Array.isArray(result?.items)) throw new Error('share_read');
    const entries = result.items.filter(row => row && typeof row === 'object' && 'id' in row && row.id === id);
    if (entries.length === 0) return;
    const current = entries.length === 1 && incomingPlace(entries[0]);
    if (!current) throw new Error('share_read');
    if (current.createdAt !== createdAt) throw new Error('share_changed');
  }
  // Older bridges accept only owner/id, so keep the read above. New ones
  // compare again at deletion in case the extension received a replacement.
  const result = await bridge.remove(createdAt === undefined ? {owner,id} : {owner,id,createdAt}) as {changed?: boolean} | undefined;
  if (result?.changed === true) throw new Error('share_changed');
}

export async function clearTravelShares(owner:string) {
  const bridge = plugin('TravelShare');
  if (!bridge) return !isNativePlatform();
  try {
    await binding;
    await bridge.clearInbox({owner});
    return true;
  } catch { return false; }
}
