import type { GeoJSONSource, Map as GLMap, StyleSpecification } from 'maplibre-gl';
import { dayColor, type visiblePaths } from './openJourneyGeometry';

const routeId = 'l2t-journey';
const buildingsId = 'l2t-journey-buildings';
const lineIds = [routeId + '-edge', routeId + '-line'];

/** Use only mapped heights from the existing vector source. Unknown buildings stay flat. */
export function addJourneyLayers(style: StyleSpecification) {
  const footprint = style.layers.find(layer => layer.type === 'fill' && layer['source-layer'] === 'building');
  if (footprint?.type === 'fill') {
    style.layers.splice(style.layers.indexOf(footprint) + 1, 0, {
      id: buildingsId, type: 'fill-extrusion', minzoom: 13.5, source: footprint.source, 'source-layer': 'building',
      // Omit the nine OpenFreeMap tower components rendered separately as a lattice.
      // Using their exact vector IDs leaves other tall buildings, including nearby ones, intact.
      filter: ['all', ['>', ['to-number', ['get','render_height'], 0], 0],
        ['!=',['get','hide_3d'],true],
        ['!', ['in',['id'],['literal',[690341270,3086891640,41148393,3081452390,3086877440,41148423,3086877450,3080213892,14625977622]]]]],
      layout: { visibility: 'none' },
      paint: {
        'fill-extrusion-height': ['to-number', ['get','render_height'], 0],
        'fill-extrusion-base': ['max',0,['to-number', ['get','render_min_height'], 0]],
        'fill-extrusion-color': '#e3ddd0', 'fill-extrusion-opacity': 0.86,
      },
    });
  }
  style.sources[routeId] = { type:'geojson', lineMetrics:true, data:{type:'FeatureCollection',features:[]} };
  lineIds.forEach((id,index) => style.layers.push({
    id, type: 'line', source: routeId, layout: {'line-join':'round', 'line-cap':'round'},
    paint: {'line-width':index ? 5.5 : 9, 'line-color':index ? ['get','color'] : '#ffffff'},
  }));
}

export function setBuildings(map: GLMap, enabled: boolean, dark: boolean) {
  if (!map.getLayer(buildingsId)) return;
  map.setPaintProperty(buildingsId,'fill-extrusion-color',dark ? '#425268' : '#e3ddd0');
  map.setLayoutProperty(buildingsId, 'visibility', enabled ? 'visible' : 'none');
}

export function updateRoute(map: GLMap, paths: ReturnType<typeof visiblePaths>) {
  const source = map.getSource<GeoJSONSource>(routeId);
  source?.setData({type:'FeatureCollection', features: paths.map(({ day, coordinates }) => ({
    type: 'Feature', properties: { color: dayColor(day) }, geometry: { type: 'LineString', coordinates },
  }))});
}

// Android receives one continuous walking line per day. Change only paint,
// never send the same coordinates to the tile worker for each preview tick.
export function revealRoute(map: GLMap, paths: ReturnType<typeof visiblePaths>, fraction: number) {
  const animate = paths.length === 1 && fraction < 1;
  lineIds.forEach((id,index) => {
    const color = index && animate ? dayColor(paths[0].day) : '#ffffff';
    map.setPaintProperty(id, 'line-gradient', animate ? ['step',['line-progress'],color,Math.max(0,fraction),'rgba(0,0,0,0)'] : undefined);
  });
}
