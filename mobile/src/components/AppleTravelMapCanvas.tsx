import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Coordinates, Place } from '../../../lib/travel-assistant/types';
import { getJourneyMapAuthorization, invalidateJourneyMapAuthorization } from '../lib/appleMapAuthorization';
import { invalidateAppleMapKit, loadAppleMapKit, subscribeAppleMapAuthorizationErrors } from '../lib/appleMapKit';
import type { AppleAnnotation, AppleCoordinate, AppleMap, AppleMapKit, AppleMapListener } from '../lib/appleMapKit';
import { useI18n } from '../lib/i18n';
import { getThemeSnapshot, subscribeTheme } from '../lib/theme';
import { journeyMapCategory } from './journeyMapCategory';
import type { TravelMapCanvasProps } from './travelMapCanvasTypes';

const PIN_LIMIT = 350;
const AREA_SPAN = 0.016;
const valid = (p: Coordinates) => Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90
  && Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
const animate = () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const point = (kit: AppleMapKit, p: Coordinates) => new kit.Coordinate(p.latitude, p.longitude);
const area = (kit: AppleMapKit, p: Coordinates) =>
  new kit.CoordinateRegion(point(kit, p), new kit.CoordinateSpan(AREA_SPAN, AREA_SPAN));
const scheme = (kit: AppleMapKit) => getThemeSnapshot().resolved === 'dark' ? kit.ColorScheme.Dark : kit.ColorScheme.Light;

// MapKit coordinates expose getters. Only pass plain, bounded values into application state.
function coordinates({ latitude, longitude }: AppleCoordinate): Coordinates {
  return { latitude, longitude: Math.abs(longitude) <= 180 ? longitude : ((longitude + 180) % 360 + 360) % 360 - 180 };
}

function placePin(kit: AppleMapKit, place: Place, label: string) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = place.id.startsWith('personal/') ? 'um-map-pin personal' : 'um-map-pin';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: '19', height: '19', fill: 'none',
    stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) {
    svg.setAttribute(name, value);
  }
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.appendChild(path);
  element.appendChild(svg);
  const annotation = new kit.Annotation(point(kit, place), () => element, {
    title: label, accessibilityLabel: label, enabled: true, animates: false, draggable: false,
    calloutEnabled: false, selected: false, clusteringIdentifier: null, displayPriority: 750,
  });
  return { annotation, element, path, place };
}

function locationPin(kit: AppleMapKit, location: Coordinates, label: string) {
  return new kit.Annotation(point(kit, location), () => {
    const dot = document.createElement('div');
    dot.className = 'um-user-location';
    return dot;
  }, {
    title: label, accessibilityLabel: label, enabled: false, animates: false, draggable: false,
    calloutEnabled: false, selected: false, clusteringIdentifier: null, displayPriority: 1000,
    anchorOffset: new DOMPoint(0, -9.5),
  });
}

function travelPins(kit: AppleMapKit, map: AppleMap, activate: (place: Place) => void) {
  const byId = new Map<string, ReturnType<typeof placePin>>();
  const ids = new WeakMap<AppleAnnotation, string>();
  let user: AppleAnnotation | undefined;
  return {
    find(annotation: AppleAnnotation) {
      const id = ids.get(annotation);
      return id ? byId.get(id)?.place : undefined;
    },
    update({ places, selectedId }: TravelMapCanvasProps, locale: string) {
      const visible = places.slice(0, PIN_LIMIT).filter(valid);
      if (selectedId && places.length > PIN_LIMIT && !visible.some(p => p.id === selectedId)) {
        const chosen = places.find(p => p.id === selectedId && valid(p));
        if (chosen) visible[Math.min(visible.length, PIN_LIMIT - 1)] = chosen;
      }
      const keep = new Set(visible.map(p => p.id));
      const removed: AppleAnnotation[] = [], added: AppleAnnotation[] = [];
      for (const [id, pin] of byId) if (!keep.has(id)) {
        pin.element.onkeydown = null;
        removed.push(pin.annotation);
        ids.delete(pin.annotation);
        byId.delete(id);
      }
      for (const place of visible) {
        const icon = journeyMapCategory(place.id.startsWith('personal/') ? null : place.category, locale);
        const label = place.name || icon.label;
        let pin = byId.get(place.id);
        if (!pin) {
          const created = placePin(kit, place, label);
          created.element.onkeydown = event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) activate(created.place);
          };
          pin = created;
          ids.set(pin.annotation, place.id);
          byId.set(place.id, pin);
          added.push(pin.annotation);
        }
        const { annotation, element, path } = pin;
        if (pin.place.latitude !== place.latitude || pin.place.longitude !== place.longitude) annotation.coordinate = point(kit, place);
        if (path.getAttribute('d') !== icon.path) path.setAttribute('d', icon.path);
        if (element.title !== label) {
          annotation.title = annotation.accessibilityLabel = element.title = label;
          element.setAttribute('aria-label', label);
        }
        const selected = place.id === selectedId;
        const priority = selected ? 1000 : 750;
        if (annotation.displayPriority !== priority) {
          annotation.displayPriority = priority;
          element.classList.toggle('selected', selected);
          if (selected) element.setAttribute('aria-current', 'true');
          else element.removeAttribute('aria-current');
        }
        pin.place = place;
      }
      if (removed.length) map.removeAnnotations(removed);
      if (added.length) map.addAnnotations(added);
    },
    locate(location: TravelMapCanvasProps['location'], locationLabel: string) {
      if (location && valid(location)) {
        if (!user) {
          user = locationPin(kit, location, locationLabel);
          map.addAnnotations([user]);
        } else {
          if (user.coordinate.latitude !== location.latitude || user.coordinate.longitude !== location.longitude) user.coordinate = point(kit, location);
          if (user.title !== locationLabel) user.title = user.accessibilityLabel = locationLabel;
        }
      } else if (user) {
        map.removeAnnotations([user]);
        user = undefined;
      }
    },
  };
}

function drawRoute(kit: AppleMapKit, map: AppleMap, route: TravelMapCanvasProps['route']) {
  if (!route || route.length < 2 || route.length > 50_000 ||
    !route.every(([longitude, latitude]) => valid({ latitude, longitude }))) {
    map.overlays = [];
    return;
  }
  // The directions API provides GeoJSON pairs in longitude, latitude order.
  let previous = route[0][0];
  const line = route.map(([longitude, latitude]) => {
    longitude += 360 * Math.round((previous - longitude) / 360);
    previous = longitude;
    return new kit.Coordinate(latitude, longitude);
  });
  const overlay = new kit.PolylineOverlay(line, {
    enabled: false, style: new kit.Style({ lineWidth: 6, strokeColor: '#0868f8', strokeOpacity: 0.9, lineCap: 'round', lineJoin: 'round' }),
  });
  map.overlays = [overlay];
  map.showItems([overlay], { animate: animate(), padding: new kit.Padding(45, 45, 45, 45) });
}

export function AppleTravelMapCanvas(props: TravelMapCanvasProps) {
  const { copy, locale } = useI18n();
  const locationLabel = copy('Konumun', 'Your location', 'Vendndodhja jote');
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef({ props, locale, locationLabel });
  const sync = useRef<(() => void) | null>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => { latest.current = { props, locale, locationLabel }; });

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let active = true;
    let map: AppleMap | undefined;
    const cleanups: (() => void)[] = [];
    const fail = () => {
      if (!active) return;
      active = false;
      latest.current.props.onUnavailable();
    };
    const authFailed = () => {
      if (!active) return;
      invalidateJourneyMapAuthorization();
      invalidateAppleMapKit(getJourneyMapAuthorization);
      fail();
    };
    const deadline = setTimeout(fail, 12_000);
    cleanups.push(subscribeAppleMapAuthorizationErrors(authFailed));
    void loadAppleMapKit(getJourneyMapAuthorization, latest.current.locale).then(kit => {
      if (!active) return;
      clearTimeout(deadline);
      const initial = latest.current.props;
      if (!valid(initial.center)) return fail();
      const view = new kit.Map(element, {
        region: area(kit, initial.center), mapType: kit.MapType.Standard, colorScheme: scheme(kit), tintColor: '#0868f8',
        showsMapTypeControl: false, showsZoomControl: true, showsCompass: kit.FeatureVisibility.Hidden,
        isRotationEnabled: false, showsUserLocation: false, tracksUserLocation: false, showsUserLocationControl: false,
      });
      map = view;
      const pins = travelPins(kit, view, activate);
      let lastPlaces: Place[] | undefined, lastSelection: string | undefined, lastLanguage: string | undefined;
      let focus = initial.focusRequest, center = initial.center;
      let route: TravelMapCanvasProps['route'];
      const report = () => {
        if (!active) return;
        const center = coordinates(view.center);
        if (valid(center)) latest.current.props.onMove(center);
      };
      function activate(place: Place) {
        if (!active) return;
        // The detail panel owns selection. Allow tapping the same annotation again after closing it.
        view.selectedAnnotation = null;
        if (latest.current.props.pinMode) latest.current.props.onPoint(coordinates(place), place.name || undefined);
        else latest.current.props.onSelect(place);
      }
      const tap: AppleMapListener = ({ pointOnPage }) => {
        if (!active || !pointOnPage || !latest.current.props.pinMode) return;
        const target = coordinates(view.convertPointOnPageToCoordinate(pointOnPage));
        if (valid(target)) latest.current.props.onPoint(target);
      };
      const listen = (name: string, handler: AppleMapListener) => {
        const listener: AppleMapListener = event => {
          try { handler(event); } catch { fail(); }
        };
        view.addEventListener(name, listener);
        cleanups.push(() => view.removeEventListener(name, listener));
      };
      listen('region-change-end', report);
      listen('select', ({ annotation }) => {
        const place = annotation && pins.find(annotation);
        if (place) activate(place);
      });
      listen('single-tap', tap);
      element.addEventListener('webglcontextlost', fail, true);
      kit.addEventListener('error', authFailed);
      cleanups.push(() => element.removeEventListener('webglcontextlost', fail, true),
        () => kit.removeEventListener('error', authFailed), subscribeTheme(() => {
          if (!active) return;
          try { view.colorScheme = scheme(kit); } catch { fail(); }
        }));

      sync.current = () => {
        if (!active) return;
        const { props: next, locale: language, locationLabel: label } = latest.current;
        try {
          if (kit.language !== language) kit.language = language;
          if (lastPlaces !== next.places || lastSelection !== next.selectedId || lastLanguage !== language) {
            pins.update(next, language);
            lastPlaces = next.places;
            lastSelection = next.selectedId;
            lastLanguage = language;
          }
          pins.locate(next.location, label);
          if (valid(next.center) && (next.focusRequest !== focus ||
            next.center.latitude !== center.latitude || next.center.longitude !== center.longitude)) {
            center = next.center;
            focus = next.focusRequest;
            if (view.region.span.longitudeDelta > AREA_SPAN) view.setRegionAnimated(area(kit, next.center), animate());
            else view.setCenterAnimated(point(kit, next.center), animate());
          }
          if (route !== next.route) {
            route = next.route;
            drawRoute(kit, view, route);
          }
        } catch { fail(); }
      };
      report();
      sync.current();
      if (active) setReady(true);
    }, authFailed).catch(fail);
    return () => {
      active = false;
      clearTimeout(deadline);
      sync.current = null;
      cleanups.forEach(remove => remove());
      map?.destroy();
    };
  }, []);
  useEffect(() => {
    sync.current?.();
  }, [props.center.latitude, props.center.longitude, props.focusRequest, props.places,
    props.selectedId, props.location, props.route, locale, locationLabel]);

  return <div className="um-canvas-wrap um-apple-map">
    <div ref={host} className={`um-canvas ${props.pinMode ? 'pin-mode' : ''}`} role="region"
      aria-label={copy('Gezi ve ihtiyaç haritası', 'Travel and essentials map', 'Harta e udhëtimit dhe nevojave')} />
    {!ready && <div className="um-map-loading" role="status"><span className="button-loader dark"/>{copy('Harita açılıyor…', 'Opening map…', 'Po hapet harta…')}</div>}
  </div>;
}
