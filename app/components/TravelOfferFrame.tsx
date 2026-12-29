"use client";

import { type ReactNode, useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { hideOffer, isOfferDismissed } from "@/lib/travelOffers";
import styles from "./travel-offer.module.css";

const availabilityEvents = ["storage", "pageshow", "focus", "online", "offline"];
const localDismiss = "l2t:offer-dismissed";

function unavailable(placement: string) {
  return navigator.onLine === false || isOfferDismissed(placement);
}

function isExposed(link: Element) {
  const { left, right, top, bottom } = link.getBoundingClientRect();
  return link.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
}

type Props = {
  placement: string;
  label: string;
  closeLabel: string;
  className: string;
  returnFocusId: string;
  children: ReactNode;
};

export default function TravelOfferFrame({ placement, label, closeLabel, className, returnFocusId, children }: Props) {
  const frame = useRef<HTMLElement>(null);
  const keepVisible = useRef<Element | null>(null);
  const focusGuide = useCallback(() => {
    const target = document.getElementById(returnFocusId);
    keepVisible.current = target;
    target?.focus({ preventScroll: true });
  }, [returnFocusId]);
  const subscribe = useCallback((refresh: () => void) => {
    function sync() {
      const active = document.activeElement;
      if (frame.current?.contains(active) && unavailable(placement)) {
        focusGuide();
      } else if (!frame.current && active?.id === returnFocusId && !unavailable(placement) && isExposed(active)) {
        // Restoring a card above the focused link can push it off screen.
        keepVisible.current = active;
      }
      refresh();
    }
    for (const event of availabilityEvents) window.addEventListener(event, sync);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener(localDismiss, refresh);
    return () => {
      for (const event of availabilityEvents) window.removeEventListener(event, sync);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener(localDismiss, refresh);
    };
  }, [placement, returnFocusId, focusGuide]);
  // Don't flash a previously hidden offer before local preferences are known.
  const hidden = useSyncExternalStore(subscribe, () => unavailable(placement), () => true);
  useLayoutEffect(() => {
    // Only adjust after the card has resized, including under a fixed notice.
    const target = keepVisible.current;
    keepVisible.current = null;
    if (target && target === document.activeElement && !isExposed(target)) {
      target.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [hidden]);
  if (hidden) return null;
  return (
    <aside ref={frame} className={className} aria-label={label}>
      <button className={styles.close} type="button" aria-label={closeLabel} title={closeLabel} onClick={event => {
        hideOffer(placement);
        if (event.detail === 0) focusGuide();
        // A storage event only reaches other documents.
        window.dispatchEvent(new Event(localDismiss));
      }}>
        <X size={20} aria-hidden />
      </button>
      {children}
    </aside>
  );
}
