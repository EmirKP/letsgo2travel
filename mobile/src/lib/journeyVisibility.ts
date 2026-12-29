import { useEffect, useState } from 'react';
import { addPluginListener } from './capacitor';

// MapKit, preview and the walking guide share one foreground decision. The
// WebView may still be visible when the app suspends, or restored before it.
const subscribers = new Set<(visible: boolean) => void>();
let appActive = true, pageShown = true;
let disconnect: (() => void) | undefined;
const visible = () => appActive && pageShown && document.visibilityState !== 'hidden';

function listen() {
  let live = true;
  const notify = () => {
    const value = visible();
    subscribers.forEach(update => update(value));
  };
  const hide = () => { pageShown = false; notify(); };
  const show = () => { pageShown = true; notify(); };
  document.addEventListener('visibilitychange', notify);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  const registration = addPluginListener('App', 'appStateChange', value => {
    if (!live || typeof value.isActive !== 'boolean') return;
    appActive = value.isActive;
    notify();
  });
  return () => {
    live = false;
    document.removeEventListener('visibilitychange', notify);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
    void registration.then(listener => listener?.remove()).catch(() => {});
    appActive = pageShown = true;
  };
}

export function useJourneyVisible() {
  const [foreground, setForeground] = useState(visible);
  useEffect(() => {
    subscribers.add(setForeground);
    disconnect ??= listen();
    setForeground(visible());
    return () => {
      subscribers.delete(setForeground);
      if (!subscribers.size) {
        disconnect?.();
        disconnect = undefined;
      }
    };
  }, []);
  return foreground;
}
