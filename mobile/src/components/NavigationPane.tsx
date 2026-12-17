import { useLayoutEffect, useRef, type ReactNode } from "react";
import { isSlideSafe } from "../lib/edgeNavigation";
import "./navigation-swipe.css";

// Zero opens at the very top. A position saved offline can be negative
// while only part of the notice has scrolled under the header.
export type PagePosition = number | { contentTop: number };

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
export function NavigationPane({ children, restoreTop, direction, detail = false }: {
  children: ReactNode;
  restoreTop: PagePosition;
  direction: "initial" | "forward" | "back";
  detail?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = ref.current;
    if (!pane) return;
    const contentTop = typeof restoreTop === "number" ? restoreTop : restoreTop.contentTop;
    const banner = restoreTop === 0 ? null : document.querySelector(".offline-banner");
    const stop = restoreScroll(pane, Math.max(0, contentTop + (banner?.getBoundingClientRect().height ?? 0)));
    if (pane.dataset.direction === "initial" || !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches || !isSlideSafe(pane)) return stop;
    const screen = pane.querySelector<HTMLElement>(":scope > .screen");
    if (!screen) return stop;

    // The first paint can trail the React commit on a busy tab. Let the
    // actual slide finish, even if the screen took time to become visible.
    const finish = (event: AnimationEvent) => {
      if (event.target === screen && event.animationName === "screen-arrive") clear();
    };
    const clear = () => {
      window.clearTimeout(fallback);
      screen.removeEventListener("animationend", finish);
      screen.removeEventListener("animationcancel", finish);
      delete pane.dataset.sliding;
    };
    screen.addEventListener("animationend", finish);
    screen.addEventListener("animationcancel", finish);
    pane.dataset.sliding = "";
    // A renderer mounted before the first paint may suppress the animation entirely.
    const fallback = window.setTimeout(clear, 750);
    return () => { stop?.(); clear(); };
  }, []);

  return <div ref={ref} className="navigation-pane" data-direction={direction} data-page={detail ? "detail" : "tab"}>{children}</div>;
}
