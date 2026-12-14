import { MercatorCoordinate } from 'maplibre-gl';

// Ground anchor: OpenFreeMap / OpenStreetMap tower footprint and antenna axis (OSM data,
// map credit shown in the attribution control). Within 12 m of the itinerary's entrance pin.
export const EIFFEL_AXIS: [number,number] = [2.2944957,48.8582635];

export function nearTower(point?: { latitude:number; longitude:number }) {
  return !!point && Math.abs(point.latitude-EIFFEL_AXIS[1])<.0012 && Math.abs(point.longitude-EIFFEL_AXIS[0])<.00185;
}

// The perspective brings the antenna closer than the ground. Leave room above
// the route pin without moving a deliberately recentered GPS fix off screen.
export function towerZoom(visibleHeight:number, width:number) {
  const metre=MercatorCoordinate.fromLngLat(EIFFEL_AXIS).meterInMercatorCoordinateUnits();
  const extent=Math.max(70,Math.min(visibleHeight*.5,width*.62));
  return Math.max(13.6,Math.min(16.1, Math.log2(extent/(512*330*metre))));
}
