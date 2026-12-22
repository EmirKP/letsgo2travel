import { plugin } from './capacitor';
import { readSharedPlace, suggestedPlaceName, type SharedPlace } from './socialPlaceImport';

// Same window as the native iOS and Android inboxes. Only the link expires.
export const LINK_LIFETIME = 30 * 86_400_000;

export type IncomingPlace = {
  id: string;
  platform: SharedPlace['platform'] | 'Web';
  createdAt: number;
  caption: string;
  suggestion: string;
};

// The extension owns the pending payload. Do not persist another copy in
// WebView storage, follow redirects or treat a shared URL as a deep link.
export function incomingPlace(value: unknown): IncomingPlace | null {
  if (!value || typeof value !== 'object') return null;
  const { id, url, text, createdAt } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)
    || typeof text !== 'string' || typeof createdAt !== 'number' || !Number.isFinite(createdAt)
    || createdAt < 1 || createdAt > 8.64e15 - LINK_LIFETIME || typeof url !== 'string'
    || url.length > 8192 || !/^https?:\/\/[^/\s\\]/i.test(url) || /[\s\\\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(url)) return null;
  let link: URL;
  try { link = new URL(url); } catch { return null; }
  if (!link.hostname || link.username || link.password) return null;
  const caption = text.replace(/https?:\/\/\S+/gi, '').trim().slice(0, 2048);
  const known = readSharedPlace(url);
  return {
    id, createdAt, caption,
    platform: known?.platform || 'Web',
    suggestion: suggestedPlaceName(caption) || known?.suggestion || '',
  };
}

// Serialize only the owner handshakes. An old resume must never assign the
// owner again when it returns late. Native reads and removals check owner too.
let binding: Promise<void> = Promise.resolve();
export async function readTravelShares(owner: string, active: () => boolean): Promise<IncomingPlace[]> {
  const bridge = plugin('TravelShare');
  if (!bridge) return [];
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

export async function removeTravelShare(owner: string, id: string) {
  const bridge = plugin('TravelShare');
  if (!bridge) throw new Error('share_unavailable');
  await bridge.remove({owner,id});
}

export async function clearTravelShares(owner:string) {
  const bridge = plugin('TravelShare');
  if (!bridge) return true;
  try {
    await binding;
    await bridge.clearInbox({owner});
    return true;
  } catch { return false; }
}
