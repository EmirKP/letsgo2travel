import type { JourneyMapPoint, JourneyMapProps, JourneyMapRoute, JourneyMapStop } from './journeyMapTypes';

export type MapCoordinate = [longitude: number, latitude: number];
const DAY_COLORS = ['#175fe6', '#b6419b', '#008271', '#b86100', '#744ac2', '#b73d42', '#1276a1'];
export const dayColor = (day: number) => DAY_COLORS[(day - 1) % DAY_COLORS.length];
export function usablePoint(point?: JourneyMapProps['center']): point is JourneyMapProps['center'] {
  return !!point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}
export const lngLat = (p: JourneyMapProps['center']): MapCoordinate => [p.longitude, p.latitude];
const validDay = (day: number, active?: number | null) => Number.isSafeInteger(day) && day > 0 && (active == null || day === active);

// An imported Apple-only itinerary remains available in the list, never over an open basemap.
export function openMapPins(props: Pick<JourneyMapProps, 'stops' | 'activeDay' | 'discoveredPlaces' | 'tour'>) {
  const seen = new Set<string>();
  const unique = (point: JourneyMapPoint) => {
    if (!point.id || point.id.startsWith('apple/') || seen.has(point.id) || !usablePoint(point)) return false;
    seen.add(point.id);
    return true;
  };
  const stops = props.stops.filter(stop => validDay(stop.day, props.activeDay)
    && Number.isSafeInteger(stop.order) && stop.order > 0 && unique(stop)).sort((a,b) => a.day - b.day || a.order - b.order);
  for (const stop of props.stops) seen.add(stop.id);
  const places = props.tour ? [] : (props.discoveredPlaces ?? []).filter(unique);
  return { stops, places };
}

function unwrap(longitude: number, reference: number) {
  return longitude - 360 * Math.round((longitude - reference) / 360);
}

// MapLibre line-progress measures distance in Mercator space. Retain every provider
// vertex and use the same projection to time the reveal of intermediate markers.
const mercatorY = (latitude: number) =>
  Math.asinh(Math.tan(Math.max(-85.051129, Math.min(85.051129, latitude)) * Math.PI / 180)) * 180 / Math.PI;

export function visiblePaths(routes: JourneyMapRoute[] | undefined, activeDay?: number | null) {
  return (routes ?? []).filter(route => validDay(route.day, activeDay)
    && route.coordinates.length >= 2 && route.coordinates.length <= 20000
    && route.coordinates.every(pair => Array.isArray(pair) && pair.length === 2 && usablePoint({latitude:pair[0],longitude:pair[1]})))
    .map(route => {
      let previous = route.coordinates[0][1];
      const coordinates: MapCoordinate[] = route.coordinates.map(([lat,lon]) => {
        previous = unwrap(lon, previous);
        return [previous, lat];
      });
      return { day: route.day, coordinates };
    });
}

// Match the provider line's Mercator progress. Store the lengths once and
// seek in logarithmic time, even when a preview is replayed or interrupted.
export function walkingTrack(paths: ReturnType<typeof visiblePaths>) {
  // The Android renderer reveals a single continuous route at a time.
  // Never connect the ends of disconnected provider fragments.
  if (paths.length !== 1) return;
  const points=paths[0].coordinates;
  const ends=new Float64Array(points.length);
  let total=0;
  for(let i=1;i<points.length;i++){
    const [x,y]=points[i], [a,b]=points[i-1];
    total+=Math.hypot(x-a,mercatorY(y)-mercatorY(b));
    ends[i]=total;
  }
  if(!total || !Number.isFinite(total))return;
  const length=total*111320*Math.cos(points[0][1]*Math.PI/180);
  if(length<15 || length>35000)return;
  return {length, point(fraction:number):MapCoordinate{
    const target=Math.max(0,Math.min(1,fraction))*total;
    let lo=1,hi=points.length-1;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(ends[mid]<target)lo=mid+1;
      else hi=mid;
    }
    const t=(target-ends[lo-1])/(ends[lo]-ends[lo-1] || 1);
    const [a,b]=points[lo-1],[x,y]=points[lo];
    return [a+(x-a)*t,b+(y-b)*t];
  }};
}

export function stopProgress(stops: JourneyMapStop[], path?: MapCoordinate[]) {
  // No confirmed walking geometry: only reveal pins, never invent connecting lines.
  const fallback = stops.map((_, index) => index / Math.max(1, stops.length - 1));
  if (!path || path.length < 2 || stops.length < 3) return fallback;
  let total = 0;
  const projected = path.map(([x, latitude], index) => {
    const y = mercatorY(latitude);
    if (index) total += Math.hypot(x - path[index-1][0], y - mercatorY(path[index-1][1]));
    return {x, y, distance: total};
  });
  if (!total) return fallback;
  let cursor = 0;
  return stops.map((stop, index) => {
    if (index === 0 || index === stops.length - 1) return fallback[index];
    const x = unwrap(stop.longitude, path[0][0]), y = mercatorY(stop.latitude);
    let nearest = Infinity;
    for (let i = cursor; i < projected.length; i++) {
      const squared = (projected[i].x-x)**2 + (projected[i].y-y)**2;
      if (squared < nearest) { cursor = i; nearest = squared; }
    }
    return projected[cursor].distance / total;
  });
}

export function pathBounds(stops: JourneyMapStop[], paths: ReturnType<typeof visiblePaths>): [MapCoordinate, MapCoordinate] | undefined {
  const anchor = stops[0]?.longitude ?? paths[0]?.coordinates[0][0];
  if (anchor === undefined) return;
  let west = anchor, east = anchor, north = -90, south = 90;
  const extend = (lon: number, lat: number) => {
    const x = unwrap(lon, anchor);
    west = Math.min(west, x); east = Math.max(east, x);
    north = Math.max(north, lat); south = Math.min(south, lat);
  };
  for (const stop of stops) extend(stop.longitude, stop.latitude);
  for (const path of paths) for (const [x, y] of path.coordinates) extend(x,y);
  return [[west,south],[east,north]];
}

export function cameraPadding(insets: JourneyMapProps['contentInsets'], width: number, height: number, editing: boolean) {
  const clamp = (value = 0) => Number.isFinite(value) ? Math.max(value, 0) : 0;
  const left = clamp(insets?.left) + 24, right = clamp(insets?.right) + 24;
  // Account for the linked map credits, which wrap on small screens.
  const top = clamp(insets?.top) + 24, bottom = clamp(insets?.bottom) + (editing ? 76 : 62);
  const horizontal = Math.min(1, Math.max(0, width - 50) / (left + right));
  const vertical = Math.min(1, Math.max(0, height - 50) / (top + bottom));
  return { left: Math.floor(left*horizontal), right: Math.floor(right*horizontal),
    top: Math.floor(top*vertical), bottom: Math.floor(bottom*vertical) };
}
