// Interactive back navigation only owns touches that started on the leading
// edge of a regular page. Renderers keep all their native gestures.
const nativeSurfaces = '.um-shell,.journey-map-shell,.ta-map,.ta-photo-preview,.passport-map.fullscreen,.budget-action-bar,.maplibregl-map,.leaflet-container,canvas,video,iframe';
const interactive = 'input,textarea,select,button,a,label,summary,form:not([role=search]),[contenteditable],[role=dialog],[role=slider],[role=tablist],[data-no-gesture],.chip-scroll,.passport-map';
// The first few pixels beside a card belong to the screen. Protect that
// gutter too while a trip editor is mounted, even after the keyboard closes.
const tripEditors = '.cockpit-trip-form,.cockpit-edit-form,.trip-create-form';

export function isSlideSafe(pane: HTMLElement) {
  return !pane.querySelector(nativeSurfaces + ',' + tripEditors);
}

function ownsDrag(target: Element, pane: HTMLElement) {
  if (target.closest(interactive) || !isSlideSafe(pane)) return false;
  for (let current: Element | null = target; current && current !== pane; current = current.parentElement) {
    if (current.scrollWidth > current.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(current).overflowX)) return false;
  }
  return true;
}

export function dragAxis(dx: number, dy: number) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return 'pending';
  return dx > Math.abs(dy) * 1.4 ? 'back' : 'native';
}

export function shouldGoBack(distance: number, width: number, velocity: number) {
  // A brisk flick still needs intentional movement. A flick back toward the
  // starting edge always cancels, even after the progress threshold.
  return width > 0 && velocity > -.35 && (distance >= Math.min(width * .34, 175)
    || (distance >= 48 && velocity >= .5));
}

export type BackDrag = {
  claimed: () => boolean;
  end: (event: TouchEvent) => boolean;
  dispose: () => void;
};

type StartTouch = Pick<Touch, 'clientX' | 'clientY' | 'identifier'>;
export function beginBackDrag(target: Element, touch: StartTouch, time: number, blocked: () => boolean): BackDrag | undefined {
  const pane = target.closest<HTMLElement>('.navigation-pane');
  const shell = pane?.closest<HTMLElement>('.app-shell');
  const rail = shell?.querySelector<HTMLElement>('.back-drag-rail');
  if (!pane || !shell || !rail || !ownsDrag(target, pane) || (window.visualViewport?.scale ?? 1) > 1) return;
  const width = window.innerWidth;
  const scrollTop = window.scrollY;
  // A WebView can deliver a native pan/zoom after its final touchmove,
  // including gestures that only produced start and end events.
  const viewportMoved = () => (window.visualViewport?.scale ?? 1) > 1 || Math.abs(window.scrollY - scrollTop) > 3;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = motion.matches;
  const origin = { x:touch.clientX, y:touch.clientY, id:touch.identifier };
  let claimed = false;
  let done = false;
  let frame = 0;
  let cleanup = 0;
  let offset = 0;
  let entryX = 0;
  let last = time;
  let velocity = 0;

  const draw = () => {
    frame = 0;
    // Entry movement is visual only. Decisions still use finger travel.
    const x = Math.min(width, entryX + offset);
    pane.style.transform = 'translate3d(' + x + 'px,0,0)';
    rail.style.transform = 'translate3d(' + (x - width) + 'px,0,0)';
  };
  const cancelDraw = () => {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
  };
  const clearVisuals = () => {
    if (!claimed || reduced) return;
    pane.removeEventListener('transitionend', finishReturn);
    pane.removeEventListener('transitioncancel', finishReturn);
    delete shell.dataset.edgeDrag;
    pane.style.removeProperty('transform');
    rail.style.removeProperty('transform');
  };
  const onMotionChange = () => {
    if (!motion.matches) return;
    // Keep measuring the swipe, but never restart the slide under the finger.
    cancelDraw();
    clearVisuals();
    reduced = true;
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') dispose();
  };
  const stopTracking = () => {
    document.removeEventListener('touchmove', move, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', dispose);
    window.removeEventListener('blur', dispose);
    window.removeEventListener('resize', dispose);
    motion.removeEventListener?.('change', onMotionChange);
    cancelDraw();
    done = true;
  };
  const dispose = () => {
    stopTracking();
    if (cleanup) window.clearTimeout(cleanup);
    clearVisuals();
  };
  function finishReturn(event: TransitionEvent) {
    if (event.target === pane && event.propertyName === 'transform') dispose();
  }
  const update = (x: number, at: number) => {
    const next = Math.max(0, Math.min(width, x - origin.x));
    const delta = at - last;
    if (delta > 100) velocity = 0;
    else if (next !== offset) velocity = (next - offset) / Math.max(delta, 8);
    if (next !== offset) last = at;
    offset = next;
  };
  function move(event: TouchEvent) {
    const point = event.touches[0];
    if (event.touches.length !== 1 || point.identifier !== origin.id || !event.cancelable
      || blocked() || viewportMoved()) return dispose();
    const interrupting = !claimed && !reduced && pane!.dataset.sliding !== undefined;
    if (!claimed) {
      const axis = dragAxis(point.clientX - origin.x, point.clientY - origin.y);
      if (axis === 'pending') return;
      if (axis === 'native') return dispose();
      claimed = true;
      if (!reduced) {
        // Sample the actual entry position once, before cancelling its CSS
        // animation. Transfer it to the drag in this same paint.
        if (interrupting) {
          const screen = pane!.querySelector(':scope > .screen');
          const transform = screen && getComputedStyle(screen).transform;
          if (transform && transform !== 'none') entryX = new DOMMatrixReadOnly(transform).m41;
          delete pane!.dataset.sliding;
        }
        shell!.dataset.edgeDrag = 'moving';
      }
    }
    event.preventDefault();
    update(point.clientX, event.timeStamp);
    if (interrupting) draw();
    else if (!reduced && !frame) frame = window.requestAnimationFrame(draw);
  }
  function end(event: TouchEvent) {
    if (done) return false;
    const point = event.changedTouches[0];
    if (!point || event.touches.length || point.identifier !== origin.id || blocked() || viewportMoved() || !isSlideSafe(pane!)) {
      dispose();
      return false;
    }
    // A short, fast swipe can produce only touchstart/touchend.
    const horizontal = claimed || dragAxis(point.clientX - origin.x, point.clientY - origin.y) === 'back';
    update(point.clientX, event.timeStamp);
    stopTracking();
    const accept = horizontal && shouldGoBack(offset, width, velocity);
    if (!claimed || reduced) return accept;
    if (accept) {
      // Hold the finger position until the history change mounts the new page.
      // A missing history entry must never leave the screen stuck off-center.
      draw();
      cleanup = window.setTimeout(dispose, 420);
    } else {
      pane!.addEventListener('transitionend', finishReturn);
      pane!.addEventListener('transitioncancel', finishReturn);
      shell!.dataset.edgeDrag = 'returning';
      entryX = 0;
      offset = 0;
      draw();
      // A delayed first paint must not truncate the return. The timer is
      // only for a transition suppressed before it starts.
      cleanup = window.setTimeout(dispose, 600);
    }
    return accept;
  }
  // No scroll-blocking move listener while idle or outside the left edge.
  document.addEventListener('touchmove', move, {capture:true, passive:false});
  // A suspended WebView can lose the final touch without a blur or cancel.
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', dispose);
  window.addEventListener('blur', dispose);
  window.addEventListener('resize', dispose);
  if (!reduced) motion.addEventListener?.('change', onMotionChange);
  return { claimed: () => claimed, dispose, end };
}
