import { useLayoutEffect, useRef, type ReactNode } from "react";
import { isSlideSafe } from "../lib/edgeNavigation";
import "./navigation-swipe.css";

/** An async screen may initially render a short skeleton. Retry only until its
 * content reaches the old position, and never override the user's next input. */
function restoreScroll(pane: HTMLElement, top: number) {
  const restore = () => window.scrollTo({ top, behavior: "instant" });
  restore();
  if (top <= 0 || window.scrollY >= top - 1 || typeof ResizeObserver === "undefined") return;
  const inputs = ["pointerdown", "touchstart", "wheel", "keydown"];
  const observer = new ResizeObserver(() => {
    restore();
    if (window.scrollY >= top - 1) stop();
  });
  const timer = window.setTimeout(stop, 2000);
  function stop() {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const input of inputs) window.removeEventListener(input, stop, true);
  }
  for (const input of inputs) window.addEventListener(input, stop, { capture: true, passive: true });
  observer.observe(pane);
  return stop;
}

/** Activity disconnects this effect when hidden, then restores the scroll on return. */
export function NavigationPane({ children, restoreTop, direction }: {
  children: ReactNode;
  restoreTop: number;
  direction: "forward" | "back";
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = ref.current;
    if (!pane) return;
    const stop = restoreScroll(pane, restoreTop);
    if (!window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches || !isSlideSafe(pane)) return stop;
    pane.dataset.sliding = "";
    const clear = () => { delete pane.dataset.sliding; };
    const timer = window.setTimeout(clear, 220);
    return () => { stop?.(); window.clearTimeout(timer); clear(); };
  }, []);

  return <div ref={ref} className="navigation-pane" data-direction={direction}>{children}</div>;
}
