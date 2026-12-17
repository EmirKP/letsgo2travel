import { useLayoutEffect, useRef } from 'react';
import { addPluginListener, isIOSNative, plugin } from '../lib/capacitor';
import { createId } from '../lib/id';
import { useI18n } from '../lib/i18n';
import { getThemeSnapshot, subscribeTheme } from '../lib/theme';
import { journeyMapCategory } from './journeyMapCategory';
import type { TravelMapCanvasProps } from './travelMapCanvasTypes';

const pluginName = 'AppleTravelMap';
const pinLimit = 350;
let lastGeneration = 0;

function point(value: unknown) {
  const position = value as { latitude: number; longitude: number } | null;
  if (!position || !Number.isFinite(position.latitude) || !Number.isFinite(position.longitude)
    || Math.abs(position.latitude) > 85.051129 || Math.abs(position.longitude) > 180) return null;
  return { latitude: position.latitude, longitude: position.longitude };
}

function markers(props: TravelMapCanvasProps, locale: string) {
  const pins = props.places.slice(0, pinLimit);
  if (props.selectedId && props.places.length > pins.length && !pins.some(p => p.id === props.selectedId)) {
    const selected = props.places.find(p => p.id === props.selectedId);
    if (selected) pins[pins.length - 1] = selected;
  }
  return pins.flatMap(place => {
    const position = point(place);
    if (!position) return [];
    const category = journeyMapCategory(place.id.startsWith('personal/') ? null : place.category, locale);
    const name = (place.name || category.label).replace(/\s+/g, ' ').trim().slice(0, 300);
    return [{ ...position, id: place.id, name, categorySymbol: category.symbol }];
  });
}

// This map lives in a scrolling page. Keep the full camera frame separate from
// its visible clip so scrolling past the sticky bars never changes the zoom.
function measure(canvas: HTMLElement) {
  if (document.visibilityState === 'hidden' || !canvas.isConnected ||
    canvas.closest('[hidden],[inert],[aria-hidden="true"],[data-edge-drag]')) return null;
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
  const rect = canvas.getBoundingClientRect();
  const frame = { x: rect.left - left, y: rect.top - top, width: rect.width, height: rect.height,
    viewportWidth: viewport?.width || window.innerWidth };
  const header = document.querySelector('.shared-topbar')?.getBoundingClientRect();
  const footer = document.querySelector('.bottom-nav')?.getBoundingClientRect();
  const clipTop = Math.max(0, (header?.bottom || 0) - top);
  const clipBottom = Math.min(viewport?.height || window.innerHeight,
    footer?.height ? footer.top - top : Infinity);
  if (Math.min(frame.y + frame.height, clipBottom) - Math.max(frame.y, clipTop) < 48 ||
      Math.min(frame.x + frame.width, frame.viewportWidth) - Math.max(frame.x, 0) < 80) return null;
  const controls = [canvas.closest('.um-map-stage')?.querySelector('.um-locate'),
    ...Array.from(document.querySelectorAll('.toast,.app-guide-card,.offline-banner'))];
  const occlusions = controls.flatMap(element => {
    if (!element) return [];
    const box = element.getBoundingClientRect();
    if (!box.height || !box.width || box.right <= rect.left || box.left >= rect.right ||
        box.bottom <= rect.top || box.top >= rect.bottom) return [];
    const radius = parseFloat(window.getComputedStyle(element).borderTopLeftRadius) || 0;
    return [{ x: box.left - left, y: box.top - top, width: box.width, height: box.height,
      radius: Math.min(300, radius, box.width / 2, box.height / 2) }];
  });
  return { frame, clipTop, clipBottom, occlusions };
}

/** The page owns location permission, search, saved places and directions. */
export function NativeTravelMapCanvas(props: TravelMapCanvasProps) {
  const { copy, locale } = useI18n();
  const canvas = useRef<HTMLDivElement>(null);
  const current = useRef({ props, locale, copy });
  const update = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    current.current = { props, locale, copy };
    update.current();
  });

  useLayoutEffect(() => {
    const element = canvas.current;
    const bridge = plugin(pluginName);
    if (!element || !isIOSNative() || !bridge?.sync || !bridge.hide) {
      current.current.props.onUnavailable();
      return;
    }
    const generation = Math.max(Date.now(), lastGeneration + 1);
    lastGeneration = generation;
    const sessionId = createId();
    const identity = { sessionId, generation };
    let disposed = false, failed = false, active = false, pending = false, dirty = false;
    let revision = 0, frame = 0, lastLayout = '', lastModel = '', lastPins = '';
    let lastRoute: TravelMapCanvasProps['route'];
    let pinSource: { places: TravelMapCanvasProps['places']; selectedId?: string; locale: string } | undefined;
    let dataDirty = true;
    let listener: { remove(): Promise<void> } | null = null;
    const hide = () => { void bridge.hide(identity).catch(() => {}); };
    const fail = () => {
      if (disposed || failed) return;
      failed = true;
      hide();
      current.current.props.onUnavailable();
    };
    let deadline = window.setTimeout(fail, 8_000);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      frame = 0;
      if (disposed || failed || !listener) return;
      if (pending) { dirty = true; return; }
      dirty = false;
      const layout = measure(element);
      const layoutKey = JSON.stringify(layout);
      if (!layout && !revision) return;
      const change: Record<string, unknown> = {};
      if (layout && dataDirty) {
        dataDirty = false;
        const { props: next, locale, copy } = current.current;
        const model = {
          center: point(next.center), focus: next.focusRequest, location: point(next.location),
          selectedId: next.selectedId, pinMode: !!next.pinMode, dark: getThemeSnapshot().resolved === 'dark',
          reduceMotion: reduced.matches, zoomIn: copy('Yakınlaştır', 'Zoom in', 'Zmadho'),
          zoomOut: copy('Uzaklaştır', 'Zoom out', 'Zvogëlo'), locationLabel: copy('Konumun', 'Your location', 'Vendndodhja jote'),
        };
        const modelKey = JSON.stringify(model);
        if (lastModel !== modelKey) { change.model = model; lastModel = modelKey; }
        // GPS, query typing and theme changes don't alter visible pin data.
        if (!pinSource || next.places !== pinSource.places || locale !== pinSource.locale ||
            (next.places.length > pinLimit && next.selectedId !== pinSource.selectedId)) {
          pinSource = { places: next.places, selectedId: next.selectedId, locale };
          const pins = markers(next, locale);
          const pinsKey = JSON.stringify(pins);
          if (lastPins !== pinsKey) { change.pins = pins; lastPins = pinsKey; }
        }
        // GeoJSON is [longitude, latitude]. Only cross the bridge for a new line.
        if (next.route !== lastRoute) { change.route = next.route ?? []; lastRoute = next.route; }
      }
      if (lastLayout === layoutKey && !Object.keys(change).length) return;
      lastLayout = layoutKey;
      active = !!layout;
      pending = true;
      deadline = window.setTimeout(fail, 8_000);
      void bridge.sync({ ...identity, revision: ++revision, layout, ...change }).catch(fail).finally(() => {
        window.clearTimeout(deadline);
        pending = false;
        if (dirty) schedule();
      });
    };
    function schedule() {
      if (!frame && !disposed && !failed) frame = window.requestAnimationFrame(sync);
    }
    const refresh = () => { dataDirty = true; schedule(); };
    update.current = refresh;
    void addPluginListener(pluginName, 'travelEvent', event => {
      if (disposed || failed || !active || event.sessionId !== sessionId) return;
      const next = current.current.props;
      if (event.kind === 'error') fail();
      if (event.kind === 'select') {
        const place = next.places.find(p => p.id === event.id);
        if (!place) return;
        const position = point(place);
        if (next.pinMode && position) next.onPoint(position, place.name || undefined);
        else if (!next.pinMode) next.onSelect(place);
      }
      const position = point(event);
      if (position && event.kind === 'point' && next.pinMode) next.onPoint(position);
      if (position && event.kind === 'move') next.onMove(position);
    }).then(handle => {
      if (!handle) { fail(); return; }
      if (disposed || failed) { void handle.remove().catch(() => {}); return; }
      window.clearTimeout(deadline);
      listener = handle;
      current.current.props.onTilePlaces?.([]);
      schedule();
    }).catch(fail);

    const unsubscribe = subscribeTheme(refresh);
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    resize.observe(document.body);
    const overlays = new MutationObserver(schedule);
    overlays.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['inert', 'hidden', 'aria-hidden', 'data-edge-drag', 'class', 'style'] });
    reduced.addEventListener('change', refresh);
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    document.addEventListener('visibilitychange', schedule);
    document.addEventListener('transitionend', schedule);
    document.addEventListener('animationend', schedule);
    return () => {
      disposed = true;
      update.current = () => {};
      window.clearTimeout(deadline);
      window.cancelAnimationFrame(frame);
      unsubscribe();
      resize.disconnect();
      overlays.disconnect();
      reduced.removeEventListener('change', refresh);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      document.removeEventListener('visibilitychange', schedule);
      document.removeEventListener('transitionend', schedule);
      document.removeEventListener('animationend', schedule);
      void listener?.remove().catch(() => {});
      hide();
    };
  }, []);

  return <div className="um-canvas-wrap um-apple-map">
    <div ref={canvas} className={props.pinMode ? 'um-canvas pin-mode' : 'um-canvas'} role="region"
      aria-label={copy('Gezi ve ihtiyaç haritası', 'Travel and essentials map', 'Harta e udhëtimit dhe nevojave')} />
  </div>;
}
