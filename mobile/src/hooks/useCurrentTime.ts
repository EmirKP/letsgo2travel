import { useEffect, useState } from 'react';
import { subscribeJourneyVisibility } from '../lib/journeyVisibility';

const subscribers = new Set<(now: number) => void>();
let timer: number | undefined;

function tick() {
  const now = Date.now();
  subscribers.forEach(update => update(now));
}

// Only foreground consumers share the minute timer. Hiding stops it without
// rendering the screens, and resuming immediately catches up after midnight.
export function useCurrentTime() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let paused = false;
    const detach = () => {
      subscribers.delete(setNow);
      if (!subscribers.size && timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const unsubscribe = subscribeJourneyVisibility(visible => {
      if (visible) {
        subscribers.add(setNow);
        timer ??= window.setInterval(tick, 60_000);
        if (paused) setNow(Date.now());
      } else {
        detach();
      }
      paused = !visible;
    });
    return () => {
      unsubscribe();
      detach();
    };
  }, []);
  return now;
}
