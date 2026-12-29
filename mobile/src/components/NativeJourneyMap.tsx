import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addPluginListener, isIOSNative, plugin } from '../lib/capacitor';
import { createId } from '../lib/id';
import { useJourneyVisible } from '../lib/journeyVisibility';
import { useI18n } from '../lib/i18n';
import { getThemeSnapshot, subscribeTheme } from '../lib/theme';
import type { JourneyMapPoint, JourneyMapProps, JourneyMapViewport } from './journeyMapTypes';
import { journeyMapCategory } from './journeyMapCategory';
import { nativeLandmarkPayload } from './journeyLandmarks';
import './journey-map.css';

// All mounted editors share one native surface. An earlier delayed show must
// finish and be hidden before a newer editor can show, including Strict Mode.
let nativeQueue: Promise<void> = Promise.resolve();
let foregroundSession: string | null = null;
let lastGeneration = 0;
function bridgeDeadline<T>(promise: Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Native map did not respond')), 8000);
    promise.then(value => { window.clearTimeout(timer); resolve(value); }, error => { window.clearTimeout(timer); reject(error); });
  });
}
function serialize(operation: () => Promise<void>) {
  const pending = nativeQueue.then(operation, operation);
  nativeQueue = pending.catch(() => {});
  return pending;
}

type Listener = { remove: () => Promise<void> };
type Rectangle = { x: number; y: number; width: number; height: number };
type Coordinate = JourneyMapProps['center'];
// The local catalogue extends 35 km around its origin. Keep a generous buffer
// while panning and handle short crossings of the date line as local movement.
function sameLandmarkArea(a: Coordinate, b: Coordinate) {
  const radians = Math.PI / 180;
  const dy = Math.sin((b.latitude - a.latitude) * radians / 2);
  const dx = Math.sin((b.longitude - a.longitude) * radians / 2);
  return dy * dy + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * dx * dx < Math.sin(15 / (2 * 6371)) ** 2;
}
function tourScenery({ latitude, longitude }: Coordinate, locale: string) {
  try { return nativeLandmarkPayload({ latitude, longitude }, locale); }
  catch { return { landmarks: [], landmarkModels: {} }; } // The route remains usable if a mesh cannot be encoded.
}
const inset = (value?: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1000, value)) : 0;
const numeric = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const coordinate = (value: unknown): value is { latitude: number; longitude: number } => {
  const point = value as Record<string, unknown> | null;
  return !!point && numeric(point.latitude) && numeric(point.longitude) && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
};
function viewportEvent(value: Record<string, unknown>): JourneyMapViewport | null {
  const bounds = value.bounds as Record<string, unknown> | null;
  if (!coordinate(value.center) || !bounds || !numeric(value.zoom) || value.zoom < 0 || value.zoom > 22
    || !numeric(bounds.north) || !numeric(bounds.south) || bounds.north < bounds.south || bounds.north > 90 || bounds.south < -90
    || !numeric(bounds.east) || !numeric(bounds.west) || Math.abs(bounds.east) > 180 || Math.abs(bounds.west) > 180) return null;
  return { center: { ...value.center }, bounds: { north: bounds.north, south: bounds.south, east: bounds.east, west: bounds.west }, zoom: value.zoom };
}

function panelShift(panel: HTMLElement) {
  return parseFloat(panel.style?.getPropertyValue('--mj-drag-y')) || 0;
}

function measuredLayout(canvas: HTMLElement, props: JourneyMapProps) {
  const viewport = window.visualViewport;
  const offsetX = viewport?.offsetLeft ?? 0, offsetY = viewport?.offsetTop ?? 0;
  const measure = (element: Element): Rectangle => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left - offsetX, y: rect.top - offsetY, width: rect.width, height: rect.height };
  };
  const frame = measure(canvas);
  const workspace = canvas.closest('.mj-workspace');
  const panel = workspace?.querySelector<HTMLElement>('.mj-panel');
  const dragging = !props.tour && !!panel?.classList?.contains('is-dragging');
  const panelRect = panel ? measure(panel) : null;
  const intersects = (a: Rectangle, b: Rectangle) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  const shortened = !!panelRect && panelRect.width > frame.width * 0.7 && intersects(frame, panelRect);
  if (shortened && panelRect) frame.height = Math.max(0, Math.min(frame.height, panelRect.y - frame.y));
  // Only opaque controls become holes. Cutting out the transparent toolbar as
  // one rectangle exposes the WebView's pale placeholder between its buttons.
  const confirmation = workspace?.querySelector('.mj-close-confirm');
  const elements = confirmation ? [confirmation] : workspace ? Array.from(workspace.querySelectorAll('.mj-topbar > *,.mj-day-tabs,.mj-area-search,.mj-tour-control')) : [];
  // The guide is portalled alongside .sheet-body, not inside the workspace.
  // Mask only this editor sheet's visible card, never a nested/other sheet's tip.
  const sheet = canvas.closest('.sheet[role="dialog"]');
  const guides = confirmation ? [] : Array.from(sheet?.querySelectorAll(':scope > .app-guide-card') || []).filter(element => {
    const style = window.getComputedStyle(element);
    return !element.closest('[inert], [aria-hidden="true"]') && style.display !== 'none' && style.visibility !== 'hidden';
  });
  elements.unshift(...guides);
  if (panel && !shortened) elements.push(panel);
  const areaSearch = workspace?.querySelector('.mj-area-search');
  let visibleSearch = false;
  const occlusions = elements.flatMap(element => {
    const rect = measure(element);
    if (dragging && element === panel) rect.height -= panelShift(panel);
    if (!intersects(frame, rect) || rect.width <= 0 || rect.height <= 0) return [];
    const style = window.getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none') return [];
    if (element === areaSearch) visibleSearch = true;
    const cssRadius = style.borderTopLeftRadius;
    const radius = (parseFloat(cssRadius) || 0) * (cssRadius.endsWith('%') ? Math.min(rect.width, rect.height) / 100 : 1);
    return [{ ...rect, radius: Math.max(0, Math.min(300, radius)) }];
  }).slice(0, 12);
  const parentBottom = inset(props.contentInsets?.bottom);
  return {
    frame: { ...frame, viewportWidth: viewport?.width || document.documentElement.clientWidth || window.innerWidth },
    occlusions,
    dragging,
    movingEdge: dragging && shortened && !confirmation && !guides.length ? panel : undefined,
    detailVisible: !props.tour && !panel?.classList?.contains('is-collapsed') && !!panel?.querySelector?.('.mj-place-detail'),
    // The mobile panel has already been removed from the native frame. Applying
    // its bottom padding again would push every route into the top toolbar.
    contentInsets: { top: inset(props.contentInsets?.top), right: inset(props.contentInsets?.right),
      // The panel is already removed from the native frame. Reserve just the
      // floating search button and Apple's attribution, not the whole panel.
      bottom: shortened ? (props.tour || !visibleSearch ? 24 : 84) : parentBottom, left: inset(props.contentInsets?.left) },
    observed: [canvas, ...(workspace ? [workspace] : []), ...elements, ...(panel ? [panel] : [])],
  };
}

function mapPin<T extends JourneyMapPoint>(point: T, label: string, locale: string) {
  const category = journeyMapCategory(point.category, locale);
  return { ...point, label: `${label}${point.category ? ` · ${category.label}` : ''}`, categorySymbol: category.symbol, categoryLabel: category.label };
}

function stopPins(props: JourneyMapProps, day: number | null, locale: string) {
  // A tour only shows numbered pins. Keep late editor photos and metadata
  // out of its comparison key so they cannot interrupt a playing preview.
  const raw = props.tour ? props.stops.filter(stop => day == null || stop.day === day)
    .map(({ id, name, latitude, longitude, day, order, category }) => ({ id, name, latitude, longitude, day, order, category }))
    : props.stops;
  const pins = raw.map(stop => mapPin(stop, props.labels.stop(stop.order, stop.day,
    stop.name || journeyMapCategory(stop.category, locale).label), locale));
  return { source: props.stops, label: props.labels.stop, tour: !!props.tour, day, locale, pins, key: JSON.stringify(pins) };
}

/** Real on-device MapKit; this component never starts discovery, routing or GPS. */
export function NativeJourneyMap(props: JourneyMapProps) {
  const { copy, locale } = useI18n();
  const language = useRef(locale);
  useLayoutEffect(() => { language.current = locale; });
  const canvas = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  useLayoutEffect(() => { current.current = props; });
  const schedule = useRef<(sample?:boolean) => void>(() => {});
  const [attempt, setAttempt] = useState(0);
  const retriedOwner = useRef<string | null>(null);
  const visible = useJourneyVisible();
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const owner = props.ownerId ? `user:${props.ownerId}` : 'guest';

  useEffect(() => {
    if (!visible) return;
    const bridge = plugin('AppleJourneyMap');
    if (!isIOSNative() || !bridge?.show || !bridge.update || !bridge.hide) { setStatus('failed'); current.current.onMapReady?.(false); return; }
    // Readiness belongs to this session. A previous map's tile pass does not
    // cover a new surface after returning from the background or retrying.
    current.current.onMapLoading?.();
    const sessionId = createId();
    const generation = Math.max(Date.now(), lastGeneration + 1);
    lastGeneration = generation;
    const identity = { sessionId, ownerId: owner, generation };
    foregroundSession = sessionId;
    let disposed = false, failed = false, listenersReady = false, nativeShown = false;
    let busy = false, dirty = false, revision = 0, animationFrame = 0, lastState = '';
    let supportsLayout = false, supportsSelection = false, lastLayout = '', lastSelection: string | null = null;
    let supportsWalkers = false, lastWalkers = '', supportsEdge = false;
    let previewLayout: ReturnType<typeof measuredLayout> | undefined;
    let previewInsets = '';
    let previewProps: JourneyMapProps | undefined;
    let dragLayout: { panel: HTMLElement; origin: number; props: JourneyMapProps; layout: ReturnType<typeof measuredLayout>; staticKey?: string; acknowledged?: number } | undefined;
    let sentEditor: { props: JourneyMapProps; locale: string; theme: string } | undefined;
    let previousRoutes: JourneyMapProps['routes'], routeKey = '', sentRouteKey = '', lastProgress = -1;
    let cachedPins: ReturnType<typeof stopPins> | undefined, sentPinKey = '';
    let previousDay: number | null = null, routes: NonNullable<JourneyMapProps['routes']> = [];
    let sentArea: { center: Coordinate; locale: string } | undefined;
    let renderedLandmarks = new Set<string>();
    let viewedCenter: Coordinate | undefined, anchorKey = '';
    const listeners: Listener[] = [];
    const observed = new Set<Element>();
    const active = () => !disposed && !failed && foregroundSession === sessionId
      && (current.current.ownerId ? `user:${current.current.ownerId}` : 'guest') === owner;
    const hide = async () => { await bridgeDeadline(bridge.hide(identity)); nativeShown = false; };
    const fail = () => {
      if (!active()) return;
      failed = true;
      setStatus('failed');
      current.current.onMapReady?.(false);
      void serialize(hide).catch(() => {});
    };
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => requestUpdate()) : null;
    // AppGuide can mount or move independently of this React subtree. Observe
    // its containing sheet so the native hit-test holes follow every lesson.
    const sheet = canvas.current?.closest('.sheet[role="dialog"]');
    const overlays = typeof MutationObserver !== 'undefined' ? new MutationObserver((changes = []) => {
      // The first pointer frame changes both class and transform. The cached
      // edge does not exist yet, but this batch is already a display sample.
      const first = changes[0]?.target as Element | undefined;
      if (!current.current.tour && changes.some(change => change.attributeName === 'class')
        && first?.classList?.contains('is-dragging') && changes.every(change => change.target === first &&
          (change.attributeName === 'class' || change.attributeName === 'style'))
        && first === canvas.current?.closest('.mj-workspace')?.querySelector('.mj-panel')) {
        dragLayout = undefined;
        refresh();
        return;
      }
      // The panel itself is observed for size. Animating a photo or changing a
      // button inside it cannot move the native hit-test edge. Keep child-list
      // and panel changes, including opening a place, drag and guide changes.
      if (changes.length && changes.every(change =>
        change.type === 'attributes' && change.target instanceof HTMLElement &&
        change.target.parentElement?.closest('.mj-panel') &&
        !change.target.closest('.mj-place-detail,.mj-guide,.mj-tour-control,.mj-area-search')
      )) return;
      // An editor drag has already sampled the pointer in this animation frame.
      // Send its edge now instead of scheduling a second frame behind the finger.
      if (dragLayout && changes.length && changes.every(change =>
        change.target === dragLayout?.panel && change.attributeName === 'style')) refresh();
      else requestUpdate();
    }) : null;
    if (sheet) overlays?.observe(sheet, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'aria-hidden', 'inert'] });
    const observe = (elements: Element[]) => {
      const next = new Set(elements);
      for (const element of observed) if (!next.has(element)) { resize?.unobserve(element); observed.delete(element); }
      for (const element of next) if (!observed.has(element)) { observed.add(element); resize?.observe(element); }
    };
    const refresh = () => {
      if (!active() || !listenersReady) return;
      dirty = true;
      if (busy) return;
      busy = true;
      void serialize(async () => {
        if (!active() || !canvas.current) return;
        dirty = false;
        const latest = current.current;
        const tour = latest.tour;
        const sample = tour?.clock?.read() ?? tour?.progress;
        const progress = tour?.mode === 'preview' && numeric(sample) ? Math.min(1, Math.max(0, sample)) : 1;
        // Only the clock advanced. A React commit, new session or any observed
        // layout change still takes the full path. Never bypass serialization or
        // the in-flight gate, even if the bridge is slower than the display.
        if (previewProps === latest && previewLayout && nativeShown && bridge.preview) {
          if (progress !== lastProgress) {
            await bridgeDeadline(bridge.preview({ ...identity, revision, progress }));
            lastProgress = progress;
          }
          return;
        }
        previewProps = tour?.mode === 'preview' ? latest : undefined;
        // Static playback controls rarely move. Resize, zoom, scroll and sheet
        // mutations invalidate these measurements, not each progress tick.
        const insets = latest.tour?.mode === 'preview' ? JSON.stringify(latest.contentInsets ?? {}) : '';
        // On phones the sheet clips the bottom of the map; moving it cannot
        // change toolbar holes. Any resize, guide, tab or viewport invalidates
        // the geometry. Side panels still use the full occlusion measurement.
        let measurement: ReturnType<typeof measuredLayout>;
        if (dragLayout?.props === latest) {
          const { panel, origin, layout } = dragLayout;
          measurement = { ...layout, frame: { ...layout.frame, height: Math.max(0, origin + panelShift(panel)) } };
        } else {
          measurement = insets && insets === previewInsets && previewLayout
            ? previewLayout : measuredLayout(canvas.current, latest);
          const panel = measurement.movingEdge;
          dragLayout = panel ? { panel, props: latest, layout: measurement, origin: measurement.frame.height - panelShift(panel) } : undefined;
        }
        previewLayout = insets ? measurement : undefined;
        previewInsets = insets;
        const { observed: elements, movingEdge: _edge, ...layout } = measurement;
        // Only height changes between samples of the same mobile drag.
        // Reuse the static part of the comparison key while the panel moves.
        if (!dragLayout?.staticKey) observe(elements);
        const layoutKey = dragLayout
          ? (dragLayout.staticKey ??= JSON.stringify({ ...layout, frame: { ...layout.frame, height: 0 } })) + ':' + layout.frame.height
          : JSON.stringify(layout);
        const locale = language.current, theme = getThemeSnapshot().resolved;
        const selectedPlaceId = latest.selectedPlaceId ?? null;
        const selectionChanged = selectedPlaceId !== lastSelection;
        const canPatch = nativeShown && supportsLayout && !latest.tour && (!selectionChanged || supportsSelection);
        const sameEditor = sentEditor?.props === latest && sentEditor.locale === locale && sentEditor.theme === theme;
        // Dragging and moving overlays change only the native clipping area.
        // Retain the polyline and stop arrays on both sides of the bridge.
        const syncEditor = async () => {
          if (selectionChanged || layoutKey !== lastLayout) {
            // Only continue a drag after native has confirmed this exact geometry.
            // A resize / new session / selection always sends a complete layout.
            const sample = dragLayout;
            let applied = false;
            if (supportsEdge && !selectionChanged && sample?.acknowledged === revision) {
              const result = await bridgeDeadline(bridge.updateLayout({
                ...identity, revision: ++revision, edgeHeight: layout.frame.height,
              })) as { applied?: boolean } | undefined;
              applied = result?.applied === true;
              if (!applied) supportsEdge = false;
              if (!active()) return false;
            }
            if (!applied) {
              const packet = { ...identity, revision: ++revision, ...layout };
              const result = await bridgeDeadline(selectionChanged
                ? bridge.updateSelection({ ...packet, selectedPlaceId })
                : bridge.updateLayout(packet)) as { applied?: boolean } | undefined;
              applied = result?.applied === true;
            }
            // A lost patch would otherwise leave MapKit intercepting taps on
            // the panel. Reconcile once through a full state update instead.
            if (!applied) return false;
            if (sample) sample.acknowledged = revision;
            lastLayout = layoutKey;
            lastSelection = selectedPlaceId;
          }
          sentEditor = { props: latest, locale, theme };
          return true;
        };
        if (canPatch && sameEditor && (await syncEditor() || !active())) return;
        const cluster = latest.labels.cluster(0).replace('0', '{count}');
        // The parent memoizes provider geometry. Keep this outside the per-frame
        // header so a long route is never re-encoded for each preview tick.
        const day = tour ? latest.activeDay ?? null : null;
        if (latest.routes !== previousRoutes || day !== previousDay) {
          previousRoutes = latest.routes;
          previousDay = day;
          routes = day == null ? latest.routes ?? [] : (latest.routes ?? []).filter(route => route.day === day);
          routeKey = JSON.stringify(routes);
        }
        // GPS and peer movement do not change the current day's pins. Cache
        // only this session's last immutable inputs, never the locations.
        if (tour?.mode !== 'active' || !cachedPins || cachedPins.source !== latest.stops || cachedPins.day !== day ||
          cachedPins.locale !== locale || cachedPins.label !== latest.labels.stop || cachedPins.tour !== !!tour) {
          cachedPins = stopPins(latest, day, locale);
        }
        const { pins: stops, key: pinKey } = cachedPins;
        const anchor = stops[0] ?? latest.center;
        const nextAnchor = tour ? `${day}:${anchor.latitude}:${anchor.longitude}` : '';
        if (nextAnchor !== anchorKey) { anchorKey = nextAnchor; viewedCenter = undefined; }
        const area = viewedCenter ?? anchor;
        const refreshArea = tour && (!sentArea || sentArea.locale !== locale || !sameLandmarkArea(sentArea.center, area));
        const location = tour?.mode === 'active' && coordinate(tour.location) && Math.abs(tour.location.latitude) <= 85.051129
          ? { latitude: tour.location.latitude, longitude: tour.location.longitude } : undefined;
        const heading = location && numeric(tour?.heading) && tour.heading >= 0 && tour.heading < 360 ? tour.heading : undefined;
        const friends = tour?.mode === 'active' && tour.friends?.length
          ? tour.friends.slice(0,24).filter(peer => coordinate(peer) && Math.abs(peer.latitude) <= 85.051129
            && typeof peer.id === 'string' && !!peer.id.trim() && peer.id.length <= 128 && typeof peer.name === 'string' && !!peer.name.trim())
            .map(({id, name, latitude, longitude}) => ({id, name: Array.from(name.trim()).slice(0,32).join(''), latitude, longitude}))
          : undefined;
        const payload = {
          ...identity,
          center: latest.center,
          discoveredPlaces: (tour ? [] : latest.discoveredPlaces ?? []).map(point => mapPin(point, latest.labels.place(point.name || journeyMapCategory(point.category, locale).label), locale)),
          activeDay: latest.activeDay ?? null,
          tour: tour ? { mode: tour.mode, tilt: tour.tilt, completedIds: tour.completedIds, nextId: tour.nextId, focusKey: tour.focusKey, location,
            approaching: location && tour.approaching === true ? true : undefined,
            heading, friends, cinematic: tour.mode === 'preview' && tour.cinematic && tour.tilt ? true : undefined,
            landmarkSelection: latest.onSelectLandmark ? true : undefined } : undefined,
          theme, searchEnabled: !tour && latest.searchEnabled !== false, showSearchArea: false,
          labels: { map: latest.labels.map, zoomIn: latest.labels.zoomIn, zoomOut: latest.labels.zoomOut,
            searchArea: latest.searchAreaLabel || latest.labels.map, cluster },
        };
        // Reuse the route, meshes, toolbar and pin geometry for subsequent GPS
        // fixes. Starting/stopping GPS, tapping recenter or editing still goes
        // through the normal full update. Older native apps use that path too.
        const walking = !!location;
        const walkers = walking ? JSON.stringify([location,heading,friends]) : '';
        const key = JSON.stringify(walking ? { ...payload, tour: {
          ...payload.tour, location:true, heading:undefined, friends:undefined,
        }} : payload);
        const sameContent = !refreshArea && nativeShown && key === lastState && routeKey === sentRouteKey && pinKey === sentPinKey;
        if (sameContent && canPatch && !sameEditor && (await syncEditor() || !active())) return;
        if (sameContent && !selectionChanged && layoutKey === lastLayout) {
          if (walking && walkers !== lastWalkers) {
            if (supportsWalkers) {
              const result = await bridgeDeadline(bridge.updateWalkers({ ...identity, revision: ++revision, tour:payload.tour })) as {applied?:boolean};
              if (result?.applied) { lastWalkers = walkers; return; }
            }
            // A rejected patch must not leave the location marker stale.
          } else if (tour?.mode === 'preview' && progress !== lastProgress && bridge.preview) {
            await bridgeDeadline(bridge.preview({ ...identity, revision, progress }));
            lastProgress = progress;
            return;
          } else return;
        }
        const firstShow = !nativeShown;
        const operation = nativeShown ? bridge.update : bridge.show;
        // Keep meshes out of the state hash and all progress, GPS and UI updates.
        // MapKit retains them within this session until the area changes or the tour ends.
        const scenery = refreshArea ? tourScenery(area, locale) : undefined;
        const result = await bridgeDeadline(operation.call(bridge, { ...payload, ...layout, ...scenery, selectedPlaceId, stops, routes, progress, revision: ++revision }));
        if ((result as { applied?: boolean } | undefined)?.applied === false) { fail(); return; }
        if (firstShow) {
          const capabilities = result as { editorLayout?: boolean; editorSelection?: boolean; editorEdge?: boolean; walkers?:boolean } | undefined;
          supportsLayout = !!bridge.updateLayout && capabilities?.editorLayout === true;
          supportsEdge = supportsLayout && capabilities?.editorEdge === true;
          supportsSelection = !!bridge.updateSelection && capabilities?.editorSelection === true;
          supportsWalkers = !!bridge.updateWalkers && capabilities?.walkers === true;
        }
        nativeShown = true;
        if (!tour) { sentArea = undefined; renderedLandmarks.clear(); }
        else if (scenery) {
          sentArea = { center: area, locale };
          renderedLandmarks = new Set(scenery.landmarks.filter(place => place.model).map(place => place.id));
        }
        if (!active()) { await hide(); return; }
        lastState = key;
        lastWalkers = walkers;
        lastLayout = layoutKey;
        lastSelection = selectedPlaceId;
        sentEditor = tour ? undefined : { props: latest, locale, theme };
        sentRouteKey = routeKey;
        sentPinKey = pinKey;
        lastProgress = progress;
        setStatus('ready');
        // New MapKit builds signal their first complete tile pass. Keep older
        // iOS packages working when their bridge only acknowledges the view.
        if (firstShow && !(result as { waitForTiles?: boolean } | undefined)?.waitForTiles) current.current.onMapReady?.(true);
      }).catch(fail).finally(() => {
        busy = false;
        // Layout events already invalidated their measurements at the source.
        // A queued progress or drag sample doesn't need a fresh DOM scan.
        if (dirty && active()) requestProps();
      });
    };
    function requestUpdate() {
      previewLayout = undefined;
      dragLayout = undefined;
      requestProps();
    }
    function requestProps() {
      if (!active() || animationFrame) return;
      animationFrame = window.requestAnimationFrame(() => { animationFrame = 0; refresh(); });
    }
    // Clock samples already run on requestAnimationFrame. Let a queued layout
    // update win if a resize or sheet change is pending for the same frame.
    schedule.current = sample => sample && !animationFrame ? refresh() : requestProps();
    setStatus('loading');
    const event = (handler: (value: Record<string, unknown>) => void) => (value: Record<string, unknown>) => {
      if (active() && value.sessionId === sessionId) handler(value);
    };
    const registrations = [
      addPluginListener('AppleJourneyMap', 'placeSelected', event(value => {
        const latest = current.current;
        if (value.kind === 'landmark' && latest.tour && typeof value.id === 'string' && renderedLandmarks.has(value.id)) {
          latest.onSelectLandmark?.(value.id);
          return;
        }
        if (typeof value.id !== 'string' || !['stop', 'discovered'].includes(String(value.kind))) return;
        const points = value.kind === 'stop' ? latest.stops.filter(point => latest.activeDay == null || point.day === latest.activeDay) : latest.discoveredPlaces ?? [];
        const point = points.find(point => point.id === value.id);
        if (point) latest.onSelectPlace(point, value.kind as 'stop' | 'discovered');
      })),
      addPluginListener('AppleJourneyMap', 'viewportChanged', event(value => {
        const viewport = viewportEvent(value);
        if (!viewport) return;
        if (current.current.tour) {
          viewedCenter = viewport.center;
          if (!sentArea || !sameLandmarkArea(sentArea.center, viewedCenter)) requestUpdate();
        }
        current.current.onViewportChange?.(viewport);
      })),
      addPluginListener('AppleJourneyMap', 'searchArea', event(() => {
        if (!current.current.tour && current.current.searchEnabled !== false) current.current.onSearchArea?.();
      })),
      addPluginListener('AppleJourneyMap', 'mapError', event(value => {
        // Only a confirmed initial MapKit tile failure qualifies. A fresh
        // session replays the current day, even if it changed during loading.
        if (value.code === 'map_loading_failed' && value.retryable === true && retriedOwner.current !== owner) {
          retriedOwner.current = owner;
          failed = true;
          setAttempt(value => value + 1);
          return;
        }
        fail();
      })),
      addPluginListener('AppleJourneyMap', 'mapReady', event(() => {
        retriedOwner.current = null;
        current.current.onMapReady?.(true);
      })),
    ];
    for (const registration of registrations) void registration.then(listener => {
      if (!listener) return;
      if (disposed) void listener.remove().catch(() => {});
      else listeners.push(listener);
    });
    void Promise.all(registrations).then(values => {
      if (!active()) return;
      if (values.some(value => !value)) { fail(); return; }
      listenersReady = true;
      requestUpdate();
    }).catch(fail);
    const unsubscribeTheme = subscribeTheme(requestUpdate);
    // Scrolls inside the itinerary move neither the map nor its controls.
    const onScroll = (event: Event) => {
      const element = event?.target as Element | null;
      if (!element?.closest?.('.mj-panel-scroll') && !element?.closest?.('.jt-panel')) requestUpdate();
    };
    window.addEventListener('resize', requestUpdate);
    window.addEventListener('scroll', onScroll, true);
    window.visualViewport?.addEventListener('resize', requestUpdate);
    window.visualViewport?.addEventListener('scroll', requestUpdate);
    return () => {
      disposed = true;
      if (foregroundSession === sessionId) foregroundSession = null;
      schedule.current = () => {};
      window.cancelAnimationFrame(animationFrame);
      resize?.disconnect();
      overlays?.disconnect();
      unsubscribeTheme();
      window.removeEventListener('resize', requestUpdate);
      window.removeEventListener('scroll', onScroll, true);
      window.visualViewport?.removeEventListener('resize', requestUpdate);
      window.visualViewport?.removeEventListener('scroll', requestUpdate);
      for (const listener of listeners) void listener.remove().catch(() => {});
      // Always hide this exact scope, even when show has not resolved yet.
      void serialize(hide).catch(() => {});
    };
  }, [owner, attempt, visible]);

  useEffect(() => { schedule.current(); });
  const clock = props.tour?.mode === 'preview' ? props.tour.clock : undefined;
  useEffect(() => clock?.subscribe(() => schedule.current(true)), [clock]);

  return <div className="journey-map-shell journey-map-native">
    <div className="journey-map-canvas" ref={canvas} role="region" aria-label={props.labels.map} />
    {visible && status !== 'ready' && <div className="journey-map-tile-error" role="status"
      style={{ top: Math.max(12, inset(props.contentInsets?.top) + 12), right: 12 }}>
      <span>{status === 'failed' ? props.labels.tilesUnavailable : copy('Apple Haritalar açılıyor…', 'Opening Apple Maps…', 'Po hapet Apple Maps…')}</span>
      {status === 'failed' && <button type="button" onClick={() => {
        retriedOwner.current = null;
        setAttempt(value => value + 1);
      }}>{props.labels.retryTiles}</button>}
    </div>}
  </div>;
}
