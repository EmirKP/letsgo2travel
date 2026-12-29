import { lazy, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { onAccountResume } from '../lib/accountResume';
import { addPluginListener, isNativePlatform, nativePlatform } from '../lib/capacitor';
import { LINK_LIFETIME, readTravelShares, removeTravelShare, shareKey, type IncomingPlace } from '../lib/travelShare';
import { useI18n } from '../lib/i18n';
import type { NoticeAction } from '../lib/notices';
import { Icon } from './Icon';
import { LazyOverlay } from './LazyOverlay';

const TravelShareSheet = lazy(() => import('./TravelShareSheet'));

type Props = {
  ownerId: string | null;
  visible: boolean;
  onCreate: () => void;
  onOpenSaved: (id: string) => void;
  onOpenPlaces: () => void;
  onNotice: (message: string, action?: NoticeAction) => void;
};

// Keyed by the resolved auth identity in App. Initializing a user session can
// briefly look like a guest; never bind the extension until auth has settled.
export function TravelShareEntry({ ownerId, visible, onCreate, onOpenSaved, onOpenPlaces, onNotice }: Props) {
  const { locale } = useI18n();
  const owner = ownerId || 'guest';
  const [items, setItems] = useState<IncomingPlace[]>([]);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const request = useRef(0);
  const reloadInbox = useRef<(() => void) | null>(null);
  const removing = useRef(new Set<string>());
  const t = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  const title = t('Paylaşılan yerler', 'Shared places', 'Vendet e ndara', 'Locuri distribuite');
  useEffect(() => {
    if (!isNativePlatform()) return;
    let alive = true;
    let inbox: ReturnType<typeof addPluginListener> | undefined;
    function reload() {
      if (!alive) return;
      // Retain one listener for this session. A temporarily unavailable
      // Android bridge must let a later retry subscribe to foreground SENDs.
      if (!inbox && nativePlatform() === 'android') {
        inbox = addPluginListener('TravelShare', 'inboxChanged', reload);
        void inbox.then(listener => { if (!listener) inbox = undefined; });
      }
      const generation = ++request.current;
      const active = () => alive && generation === request.current;
      void readTravelShares(owner, active).then(next => {
        if (!active()) return;
        const now = Date.now();
        const live = next.filter(item => item.createdAt + LINK_LIFETIME > now && !removing.current.has(shareKey(item)));
        setItems(live);
        setFailed(false);
      }).catch(() => {
        if (!active()) return;
        // Returning from the background can fail the native account check.
        // Drop the stale preview without touching the device's pending links.
        setOpen(false);
        setItems([]);
        setFailed(true);
      });
    }
    reloadInbox.current = reload;
    reload();
    const stop = onAccountResume(reload);
    return () => {
      alive = false;
      reloadInbox.current = null;
      stop();
      void inbox?.then(listener => listener?.remove()).catch(() => undefined);
    };
  }, [owner]);

  // Native storage prunes on read. A sheet may stay open past the next
  // expiration, and the 30-day lifetime exceeds a signed 32-bit timer.
  useEffect(() => {
    if (!items.length) return;
    const expires = Math.min(...items.map(item => item.createdAt)) + LINK_LIFETIME;
    let timer: number;
    const schedule = () => {
      const now = Date.now();
      if (now < expires) {
        timer = window.setTimeout(schedule, Math.min(expires - now, 2_147_483_647));
        return;
      }
      // An expired draft must leave the DOM before the next queued input,
      // even if a backgrounded WebView resumes with several timers overdue.
      flushSync(() => setItems(current => current.filter(item => item.createdAt + LINK_LIFETIME > now)));
    };
    timer = window.setTimeout(schedule, Math.min(Math.max(0, expires - Date.now()), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [items]);

  // Leaving Home/Plans dismisses the review, including any confirmation.
  if (open && (!visible || !items.length)) setOpen(false);
  if (!visible || (!items.length && !failed)) return null;
  function finish(id: string, routeId?: string, bookmarked = false, keepLink = false) {
    const item = items.find(row => row.id === id);
    const reload = reloadInbox.current;
    if (!item || !reload) return;
    const key = shareKey(item);
    if (removing.current.has(key)) return;
    // The place is already saved locally when a route ID is supplied. Even
    // if cleanup fails, another attempt must not append the same stop twice.
    setOpen(false);
    const saved = bookmarked ? t('Mekân kaydedildi.', 'Place saved.', 'Vendi u ruajt.', 'Locul a fost salvat.')
      : routeId ? t('Durak bu cihazdaki rotana eklendi.', 'Stop saved to your route on this device.', 'Ndalesa u ruajt në itinerarin në këtë pajisje.', 'Oprirea a fost salvată pe acest dispozitiv.') : '';
    const action = bookmarked
      ? { label: t('Yerlerim’de aç', 'Open My places', 'Hap Vendet e mia', 'Deschide Locurile mele'), onClick: onOpenPlaces }
      : routeId ? { label: t('Planlar’da aç', 'Open in Plans', 'Hap te Planet', 'Deschide în Planuri'), onClick: () => onOpenSaved(routeId) } : undefined;
    if (saved) onNotice(saved, action);
    if (keepLink) return;
    removing.current.add(key);
    request.current++;
    setItems(previous => previous.filter(row => shareKey(row) !== key));
    const active = () => reloadInbox.current === reload;
    void removeTravelShare(owner, id, item.createdAt, active).catch(failure => {
      if (!active()) return;
      const changed = failure instanceof Error && failure.message === 'share_changed';
      if (!changed) setFailed(true);
      const warning = changed
        ? t('Paylaşım yenilendi. Yeni bağlantı korundu.', 'The shared item changed. The new link was kept.', 'Ndarja u përditësua. Lidhja e re u ruajt.', 'Distribuirea s-a actualizat. Noul link a fost păstrat.')
        : t('Paylaşım listeden kaldırılamadı. Yeniden dene.', 'Could not remove the shared link. Retry.', 'Lidhja nuk u hoq. Provo sërish.', 'Linkul nu a fost eliminat. Încearcă din nou.');
      onNotice(saved ? saved + ' ' + warning : warning, action);
    }).finally(() => {
      removing.current.delete(key);
      if (active()) reload();
    });
  }

  return <>
    <button type="button" className="travel-share-entry" aria-haspopup={failed ? undefined : 'dialog'}
      onClick={() => failed ? reloadInbox.current?.() : setOpen(true)}>
      <Icon name={failed ? 'refresh' : 'bookmark'} size={18}/>
      <span>{failed ? t('Paylaşılan yerleri tekrar yükle','Reload shared places','Ringarko vendet e ndara','Reîncarcă locurile distribuite') : title}</span>
      {!failed && <strong>{items.length}</strong>}
      <Icon name="chevron" size={17}/>
    </button>
    {open && items.length > 0 && <LazyOverlay title={title} loadingMessage={t('Açılıyor…','Opening…','Po hapet…','Se deschide…')} onClose={() => setOpen(false)}>
      <TravelShareSheet items={items} ownerId={ownerId} title={title} onClose={() => setOpen(false)}
        onCreate={() => { setOpen(false); onCreate(); }} onFinish={finish}/>
    </LazyOverlay>}
  </>;
}
