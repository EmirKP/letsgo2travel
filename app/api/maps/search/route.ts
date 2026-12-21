import { getMapPlaceSearch, MapSearchError, parseMapSearchInput } from '@/lib/maps/map-place-search';

export const runtime = 'nodejs';
export const maxDuration = 30;
const headers = { 'Cache-Control': 'private, no-store', Pragma: 'no-cache', 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Retry-After', 'X-Content-Type-Options': 'nosniff' };

/** Invoked only by an explicit search submission; never call this from autocomplete. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const input = parseMapSearchInput(params);
  const open = params.getAll('openMap');
  if (!input || open.length > 1 || (open.length && open[0] !== '1')) return Response.json({ code: 'invalid' }, { status: 400, headers });
  try { return Response.json({ data: await getMapPlaceSearch(input, open[0] === '1') }, { headers }); }
  catch (error) {
    const known = error instanceof MapSearchError ? error : new MapSearchError('search-unavailable');
    return Response.json({ code: known.code }, { status: known.status, headers: { ...headers, ...(known.retryAfter ? { 'Retry-After': String(known.retryAfter) } : {}) } });
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' } });
}
