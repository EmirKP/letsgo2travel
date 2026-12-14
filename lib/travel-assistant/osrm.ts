import type { Coordinates } from './types';

export class TravelMapServiceError extends Error {
  constructor(readonly code: string, readonly status = 503, readonly retryAfter = 30) { super(code); }
}

// Shared with the map tool. FOSSGIS serves low-volume user-initiated routes
// only, at most one request/second. This queue is process-local; use a dedicated
// routing provider for multi-worker or high-volume deployments.
// https://routing.openstreetmap.de/about.html
export const ROUTING_ROOT = 'https://routing.openstreetmap.de';
const ROUTING_AGENT = 'LetsGo2Travel/1.4 (+https://www.letsgo2travel.com.tr)';
let routingTurn: Promise<void> = Promise.resolve();
let routingLastStart = 0;
let routingCooldown = 0;
let routingQueued = 0;

async function routingBudget() {
  if (routingQueued >= 8) throw new TravelMapServiceError('busy', 503, 10);
  routingQueued++;
  const turn = routingTurn.then(async () => {
    if (routingCooldown > Date.now()) throw new TravelMapServiceError('busy', 503, Math.max(1, Math.ceil((routingCooldown - Date.now()) / 1000)));
    const pause = Math.max(0, 1000 - (Date.now() - routingLastStart));
    if (pause) await new Promise(resolve => setTimeout(resolve, pause));
    if (routingCooldown > Date.now()) throw new TravelMapServiceError('busy', 503, Math.max(1, Math.ceil((routingCooldown - Date.now()) / 1000)));
    routingLastStart = Date.now();
  });
  routingTurn = turn.catch(() => {});
  try { await turn; } finally { routingQueued--; }
}

async function boundedProviderJson(response: Response) {
  if (!response.ok && response.status !== 400) {
    let retryAfter = 30;
    if (response.status === 429) {
      const header = response.headers.get('retry-after') || '';
      const retry = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
      retryAfter = Number.isFinite(retry) && retry > 0 ? Math.min(86400, Math.ceil(retry)) : 60;
      routingCooldown = Date.now() + retryAfter * 1000;
    } else if (response.status >= 400 && response.status < 500) routingCooldown = Date.now() + 60000;
    await response.body?.cancel().catch(() => {});
    throw new TravelMapServiceError(response.status === 429 ? 'busy' : 'route-unavailable', 503, retryAfter);
  }
  if (!response.body) throw new TravelMapServiceError('invalid-provider-response');
  const reader = response.body.getReader(), decoder = new TextDecoder(); let body = '', length = 0;
  try {
    while (true) { const part = await reader.read(); if (part.done) break; length += part.value.byteLength; if (length > 4000000) { await reader.cancel().catch(() => {}); throw new TravelMapServiceError('route-too-large'); } body += decoder.decode(part.value, { stream: true }); }
    body += decoder.decode();
  } finally { reader.releaseLock(); }
  try { return JSON.parse(body) as unknown; } catch { throw new TravelMapServiceError('invalid-provider-response'); }
}

/** The routed-foot dataset sets the profile, as in the existing map tool.
 * A selected itinerary day uses ONE request with ordered intermediate points. */
export async function requestOsrmRoute(stops: Coordinates[], mode: 'walking' | 'driving', steps: boolean) {
  if (stops.length < 2 || stops.length > 20) throw new TravelMapServiceError('invalid', 400);
  const points = stops.map(point => `${point.longitude.toFixed(5)},${point.latitude.toFixed(5)}`).join(';');
  const path = mode === 'walking' ? 'routed-foot' : 'routed-car';
  const snap = steps ? '' : `&radiuses=${stops.map(() => 100).join(';')}`;
  await routingBudget();
  const response = await fetch(`${ROUTING_ROOT}/${path}/route/v1/driving/${points}?overview=full&geometries=geojson&steps=${steps}&alternatives=false${snap}`, {
    headers: { 'User-Agent': ROUTING_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(12000), redirect: 'error', cache: 'no-store',
  });
  return boundedProviderJson(response);
}
