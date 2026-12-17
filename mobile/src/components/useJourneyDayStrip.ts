import { useLayoutEffect, useRef } from 'react';

// Both day bars scroll independently of the map and itinerary. Keep their
// offset parent local so a panel animation never affects this measurement.
export function useJourneyDayStrip(day: number | null, visible: boolean, locale: string) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = strip.current;
    if (!visible || !bar) return;
    const selected = bar.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!selected) return;

    const reveal = () => {
      const width = bar.clientWidth;
      if (!width) return;
      const left = selected.offsetLeft;
      const size = selected.offsetWidth;
      const start = bar.scrollLeft;
      if (left >= start && left + size <= start + width) return;
      // A picker change can jump many days. Move only this strip, without
      // scrolling the sheet or moving focus away from the picker.
      bar.scrollLeft = left + (size - width) / 2;
    };

    reveal();
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', reveal);
      return () => window.removeEventListener('resize', reveal);
    }
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    observer.observe(selected);
    return () => observer.disconnect();
  }, [day, visible, locale]);
  return strip;
}
