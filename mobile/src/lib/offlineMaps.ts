import { validateOfflinePack } from "../../../lib/travel-assistant/offline-map";
import type { OfflineMapPack } from "../../../lib/travel-assistant/offline-map";
import { coarseLocation } from "../../../lib/travel-assistant/places";
import type { Coordinates } from "../../../lib/travel-assistant/types";
const KEY = "l2t:offline-street-maps:v1";
export function readOfflineMaps(): OfflineMapPack[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (!Array.isArray(v)) return [];
    const regions = new Map<string, OfflineMapPack>();
    for (const row of v.slice(0, 3)) {
      const pack = validateOfflinePack(row);
      if (!pack) continue;
      const kept = regions.get(pack.id);
      if (!kept || Date.parse(pack.downloadedAt) > Date.parse(kept.downloadedAt)) regions.set(pack.id, pack);
    }
    return [...regions.values()];
  } catch {
    return [];
  }
}
/** Reuse a complete, recent local package without contacting a map provider. */
export function reusableOfflineMap(center: Coordinates, packs: OfflineMapPack[], now = Date.now()): OfflineMapPack | null {
  const c = coarseLocation(center);
  const pack = packs.find(value => value.id === `${c.latitude}:${c.longitude}`);
  if (!pack || pack.stale || !validateOfflinePack(pack)) return null;
  const age = now - Date.parse(pack.downloadedAt);
  return age >= -60_000 && age <= 7 * 86400000 ? pack : null;
}
function writablePacks(): OfflineMapPack[] {
  const raw = localStorage.getItem(KEY);
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > 3 || parsed.some(p => !validateOfflinePack(p))
      || new Set(parsed.map(p => p.id)).size !== parsed.length) throw new Error('corrupt');
    return parsed;
  } catch { throw new Error('corrupt'); }
}
/** A preparation summary must distinguish no downloads from unreadable storage. */
export function readOfflineMapStatus(): { status: 'ready'; count: number } | { status: 'unavailable'; count: null } {
  try { return { status: 'ready', count: writablePacks().length }; }
  catch { return { status: 'unavailable', count: null }; }
}
export function hasUnreadableOfflineMaps(): boolean {
  try { writablePacks(); return false; }
  catch (error) { return error instanceof Error && error.message === 'corrupt'; }
}
/** Call only after the user explicitly confirms removal of all downloaded maps. */
export function resetOfflineMaps(requireDamaged = false): void {
  if (requireDamaged) {
    // The recovery prompt may still be open after another window fixed the data.
    let valid;
    try { valid = writablePacks(); }
    catch (error) {
      if (!(error instanceof Error && error.message === 'corrupt')) throw error;
    }
    if (valid) {
      if (valid.length === 0) return;
      throw new Error('pack_changed');
    }
  }
  localStorage.removeItem(KEY);
}
export function saveOfflineMap(pack: OfflineMapPack) {
  if (!validateOfflinePack(pack)) throw new Error("Invalid pack");
  const saved = writablePacks();
  const current = saved.find((p) => p.id === pack.id);
  // A stale server cache or a late download must not replace newer local data.
  if (current && Date.parse(current.downloadedAt) > Date.parse(pack.downloadedAt)) return saved;
  const existing = saved.filter((p) => p.id !== pack.id);
  if (existing.length >= 3) throw new Error("full");
  const next = [pack, ...existing];
  const value = JSON.stringify(next);
  if (new Blob([value]).size > 3_000_000) throw new Error("full");
  // setItem is atomic: quota errors leave previously downloaded packs untouched.
  localStorage.setItem(KEY, value);
  return next;
}
export function deleteOfflineMap(id: string, expectedDate?: string) {
  const saved = writablePacks();
  const current = saved.find(pack => pack.id === id);
  if (!current) return saved;
  if (expectedDate !== undefined && current.downloadedAt !== expectedDate) throw new Error('pack_changed');
  const next = saved.filter((p) => p.id !== id);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
