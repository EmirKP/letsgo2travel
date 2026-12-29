import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { getTravelOffer, hideOffer, isOfferDismissed, type TravelOffer } from '../../../lib/travelOffers';
import type { AppLocale } from '../lib/locale';
import { openExternal } from '../lib/native';
import { Icon } from './Icon';
import { TravelToolArtwork } from './TravelToolArtwork';
import './travel-offer-card.css';

type Props = { placement: 'mobile-home' | 'mobile-city'; locale: AppLocale };
const failedMessage = {
  tr: 'Bağlantı açılamadı. Tekrar deneyebilirsin.',
  en: 'Could not open the link. You can try again.',
  sq: 'Lidhja nuk u hap. Mund të provosh sërish.',
  ro: 'Linkul nu s-a deschis. Încearcă din nou.',
};

const availabilityEvents = ['online', 'offline', 'storage', 'pageshow', 'focus'];
const localDismiss = 'l2t:offer-dismissed';

function available(placement: string) {
  return navigator.onLine !== false && !isOfferDismissed(placement);
}

function subscribeAvailability(refresh: () => void) {
  for (const name of availabilityEvents) window.addEventListener(name, refresh);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener(localDismiss, refresh);
  return () => {
    for (const name of availabilityEvents) window.removeEventListener(name, refresh);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener(localDismiss, refresh);
  };
}

function revealAfterLayout(target: HTMLElement, inserted?: HTMLElement) {
  window.requestAnimationFrame?.(() => {
    if (!target.isConnected || document.activeElement !== target) return;
    const rect = target.getBoundingClientRect();
    const bottom = document.querySelector('.bottom-nav')?.getBoundingClientRect().top ?? innerHeight;
    // Do not pull the reader back if they scrolled away before reconnecting.
    if (inserted && (rect.bottom <= bottom || rect.top - inserted.offsetHeight > bottom + 24)) return;
    const top = document.querySelector('.shared-topbar')?.getBoundingClientRect().bottom ?? 0;
    if (rect.top < top || rect.bottom > bottom) target.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
}

// The photo credits follow both placements, but some cities have none.
function returnFocus(button: HTMLButtonElement) {
  const card = button.closest('aside');
  const credits = card?.nextElementSibling?.querySelector('summary');
  const controls = card?.previousElementSibling?.querySelectorAll<HTMLButtonElement>('button:enabled');
  const target = credits ?? controls?.[controls.length - 1];
  if (!target) return;
  target.focus({ preventScroll: true });
  revealAfterLayout(target);
}

// Native connectivity can remove the whole component without a browser
// offline event. A stable ref sees both that removal and cross-tab updates.
function trackOfferFocus(card: HTMLElement | null) {
  if (!card) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches('summary') && card.nextElementSibling?.contains(active)) {
    revealAfterLayout(active, card);
  }
  return () => {
    const focused = document.activeElement;
    if (focused instanceof HTMLButtonElement && card.contains(focused) && focused.matches(':focus-visible')) {
      returnFocus(focused);
    }
  };
}

// Only the placement and the UI language enter the selection. Neither the
// current city nor any trip, device or account data is sent to the partner.
export function TravelOfferCard({ placement, locale }: Props) {
  const visible = useSyncExternalStore(subscribeAvailability, () => available(placement), () => false);
  const settings = typeof __L2T_CONFIG__ === 'undefined' ? undefined : __L2T_CONFIG__.travelOffers;
  const offer = visible ? getTravelOffer(placement, locale, settings) : null;
  return offer ? <OfferContent key={offer.id} offer={offer} locale={locale}/> : null;
}

function OfferContent({ offer, locale }: { offer: TravelOffer; locale: AppLocale }) {
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle');
  const opening = useRef(false);
  const noticeId = useId();

  async function open() {
    if (opening.current || !available(offer.id)) return;
    opening.current = true;
    setState('opening');
    try {
      const opened = await openExternal(offer.href);
      setState(opened ? 'idle' : 'failed');
    } catch {
      setState('failed');
    } finally {
      opening.current = false;
    }
  }

  return <aside ref={trackOfferFocus} className="travel-offer" aria-label={offer.label + ' · ' + offer.brand}>
    <div className="travel-offer-top">
      <button className="travel-offer-info" type="button" aria-label={offer.infoLabel}
        aria-expanded={expanded} aria-controls={noticeId} onClick={() => setExpanded(!expanded)}>
        <span>{offer.label}</span><Icon name="info" size={16}/>
      </button>
      <strong>{offer.brand}</strong>
      <button className="travel-offer-close" type="button" aria-label={offer.closeLabel}
        onClick={event => {
          if (event?.detail === 0) returnFocus(event.currentTarget);
          hideOffer(offer.id);
          // Storage events only reach other documents. Re-read here as well,
          // so the original screen can show the card after the seven days.
          window.dispatchEvent(new Event(localDismiss));
        }}>
        <Icon name="close" size={19}/>
      </button>
    </div>
    <p className="travel-offer-note" id={noticeId} hidden={!expanded}>{offer.disclosure}</p>
    <div className="travel-offer-body">
      <div className="travel-offer-art" aria-hidden="true">
        <TravelToolArtwork kind={offer.provider === 'airalo' ? 'globe' : 'guide'} size={58}/>
      </div>
      <div className="travel-offer-copy">
        <strong>{offer.headline}</strong>
        <p>{offer.description}</p>
      </div>
    </div>
    <button className="travel-offer-action" type="button" aria-busy={state === 'opening'}
      disabled={state === 'opening'} onClick={() => void open()}>
      <span>{offer.cta}</span><Icon name="external" size={16}/>
    </button>
    {state === 'failed' && <p className="travel-offer-note" role="alert">{failedMessage[locale]}</p>}
  </aside>;
}
