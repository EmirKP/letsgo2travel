import { lazy, useEffect, useRef, useState } from 'react';
import { onAccountResume } from '../lib/accountResume';
import { isIOSNative } from '../lib/capacitor';
import { readTravelShares, removeTravelShare, type IncomingPlace } from '../lib/travelShare';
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
  onNotice: (message: string, action?: NoticeAction) => void;
};

// Keyed by the resolved auth identity in App. Initializing a user session can
// briefly look like a guest; never bind the extension until auth has settled.
export function TravelShareEntry({ ownerId, visible, onCreate, onOpenSaved, onNotice }: Props) {
  const { locale } = useI18n();
  const owner = ownerId || 'guest';
  const [items, setItems] = useState<IncomingPlace[]>([]);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState(false);
  const request = useRef(0);
  const t = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  const title = t('Paylaşılan yerler', 'Shared places', 'Vendet e ndara', 'Locuri distribuite');
  useEffect(() => {
    if (!isIOSNative()) return;
    let alive = true;
    function reload() {
      const generation = ++request.current;
      const active = () => alive && generation === request.current;
      void readTravelShares(owner, active).then(next => {
        if (!active()) return;
        setItems(next);
        if (!next.length) setOpen(false);
        setFailed(false);
      }).catch(() => { if (active()) setFailed(true); });
    }
    reload();
    const stop = onAccountResume(reload);
    return () => { alive = false; stop(); };
  }, [owner, refresh]);

  if (!visible || (!items.length && !failed)) return null;
  function finish(id: string, routeId?: string) {
    // The place is already saved locally when a route ID is supplied. Even
    // if cleanup fails, another attempt must not append the same stop twice.
    request.current++;
    setOpen(false);
    setItems(previous => previous.filter(item => item.id !== id));
    if (routeId) onNotice(
      t('Durak bu cihazdaki rotana eklendi.', 'Stop saved to your route on this device.', 'Ndalesa u ruajt në itinerarin në këtë pajisje.', 'Oprirea a fost salvată pe acest dispozitiv.'),
      { label: t('Planlar’da aç', 'Open in Plans', 'Hap te Planet', 'Deschide în Planuri'), onClick: () => onOpenSaved(routeId) },
    );
    void removeTravelShare(owner, id).catch(() => {
      setFailed(true);
      onNotice(t('Paylaşım listeden kaldırılamadı. Yeniden dene.', 'Could not remove the shared link. Retry.', 'Lidhja nuk u hoq. Provo sërish.', 'Linkul nu a fost eliminat. Încearcă din nou.'));
    }).finally(() => setRefresh(value => value + 1));
  }

  return <>
    <button type="button" className="travel-share-entry" aria-haspopup={failed ? undefined : 'dialog'}
      onClick={() => failed ? setRefresh(value => value + 1) : setOpen(true)}>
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
