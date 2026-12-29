import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../components/Icon';
import { DestinationPhoto } from '../components/DestinationPhoto';
import { CityHeartButton } from '../components/CityHeartButton';
import { CityPhotoCredits } from '../components/CityPhotoCredits';
import { TravelOfferCard } from '../components/TravelOfferCard';
import { CountryFlag } from '../components/CountryFlag';
import { Sheet } from '../components/Sheet';
import { cityHighlightDetails } from '../data/cityHighlightDetails';
import { cityEssentials } from '../data/cityEssentials';
import { cityEssentialPhoto } from '../data/cityEssentialPhotos';
import { cityEssentialDescription } from '../data/cityEssentialDescriptions';
import { openExternal } from '../lib/native';
import type { CityDestination } from '../data/cityDestinations';
import { useI18n } from '../lib/i18n';
import './city-destination.css';

type Props = {
  destination: CityDestination;
  online?: boolean;
  saved: boolean;
  onToggleSaved: () => void;
  onPlan: () => void;
  onBudget: () => void;
  onMap: (point?: CityDestination['highlights'][number]) => void;
  onSearchPlace?: (name: string) => void;
  onEvents: () => void;
  onBack: () => void;
  onOpenReadyRoute: () => void;
};

type Detail = { kind: 'place'; id: string } | { kind: 'route' };

// Native Tab scrolling ignores both fixed bars. Wait for the browser to
// choose the next control, without intercepting Tab or changing touch scroll.
function revealCityControl(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const page = event.currentTarget;
  window.requestAnimationFrame(() => {
    const control = document.activeElement;
    if (!(control instanceof HTMLElement) || !page.contains(control)) return;
    const top = (document.querySelector('.shared-topbar')?.getBoundingClientRect().bottom ?? 0) + 6;
    const bottom = (document.querySelector('.bottom-nav')?.getBoundingClientRect().top ?? window.innerHeight) - 6;
    const card = control.closest('.city-place-card');
    const target = card && card.getBoundingClientRect().height <= bottom - top ? card : control;
    const bounds = target.getBoundingClientRect();
    let start = bounds.top, end = bounds.bottom;
    if (card && target !== card) {
      // A landscape screen may only fit the name, description and map action.
      const label = card.querySelector('.city-destination-highlight-name')?.getBoundingClientRect();
      if (label && end - label.top <= bottom - top) start = label.top;
      else if (label && bounds.height > bottom - top) { start = label.top; end = label.bottom; }
    }
    if (start >= top && end <= bottom) return;
    window.scrollBy({ top: (start + end - top - bottom) / 2, behavior: 'instant' });
  });
}

function ItinerarySteps({ steps, compact = false }: { steps: readonly string[]; compact?: boolean }) {
  return <ol className={`city-route-steps${compact ? ' is-compact' : ''}`}>{steps.map((step, index) => {
    const separator = step.indexOf(':');
    const hasHeading = separator > 0 && separator < 40;
    return <li key={`${index}:${step}`}><span className="city-route-step-dot" aria-hidden="true"/><div>
      {hasHeading ? <><strong>{step.slice(0, separator + 1)}</strong><span>{step.slice(separator + 1)}</span></> : <span>{step}</span>}
    </div></li>;
  })}</ol>;
}

export function CityDestinationScreen({ destination, online, saved, onToggleSaved, onPlan, onBudget, onMap, onSearchPlace, onEvents, onBack, onOpenReadyRoute }: Props) {
  const { copy, locale } = useI18n();
  const label = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [panel, setPanel] = useState<{ city: string; detail: Detail | null }>(() => ({ city: destination.code, detail: null }));
  const [sourceFailure, setSourceFailure] = useState<{ city: string; source: string; locale: string; panel: typeof panel } | null>(null);
  const sourceRequest = useRef(0);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const sourceAlert = useRef<HTMLDivElement>(null);
  const pendingLaunch = useRef<'source' | 'retry' | null>(null);
  const [launching, setLaunching] = useState(false);
  const currentCity = panel.city === destination.code;
  // A new city must discard the old panel, including a quick return to it.
  if (!currentCity) setPanel({ city: destination.code, detail: null });
  const highlights = destination.highlights;
  const route = destination.route;
  const { essentials, essentialPhotos, cards } = useMemo(() => {
    const essentials = cityEssentials(destination.code, locale);
    const essentialPhotos = !highlights.length && essentials ? essentials.places.flatMap(place => {
      const image = cityEssentialPhoto(destination.code, place.id);
      return image ? [{ code: place.id, name: place.name, ...image }] : [];
    }) : [];
    // Keep the venue photo, attribution and map identity together across sheet renders.
    const cards = highlights.length ? highlights.map(point => {
      const details = cityHighlightDetails(point.id, locale);
      return { id: point.id, name: point.name, photo: point.photo, photoCredit: point.photoCredit,
        category: details?.category, summary: details?.summary, point, details, essential: undefined };
    }) : (essentials?.places || []).map(place => {
      const image = essentialPhotos.find(photo => photo.code === place.id);
      return { id: place.id, name: place.name, photo: image?.photo, photoCredit: image?.photoCredit,
        category: place.category, summary: cityEssentialDescription(place.id, locale), point: undefined, details: undefined, essential: place };
    });
    return { essentials, essentialPhotos, cards };
  }, [destination.code, highlights, locale]);
  const routeTitle = label(`${destination.name} rotası`, `${destination.name} route`, `Itinerar në ${destination.name}`, `Traseu în ${destination.name}`);
  const activeDetail = currentCity ? panel.detail : null;
  const selectedCard = activeDetail?.kind === 'place' ? cards.find(card => card.id === activeDetail.id) : undefined;
  const placeDetails = selectedCard?.details;
  const selectedSource = placeDetails?.source || selectedCard?.essential?.source;
  const selectedSourceKey = selectedCard?.point ? `highlight:${selectedCard.id}` : `essential:${selectedCard?.id}`;
  const selectedRoute = activeDetail?.kind === 'route' ? route : null;
  const openPlace = (id: string) => setPanel({ city: destination.code, detail: { kind: 'place', id } });
  const closeDetail = () => setPanel({ city: destination.code, detail: null });
  const openCardMap = (card: typeof cards[number]) => {
    if (card.point) onMap(card.point);
    else if (onSearchPlace) {
      // Only map searches need the reviewed international venue names.
      const names = locale === 'en' ? essentials : cityEssentials(destination.code, 'en');
      onSearchPlace(names?.places.find(point => point.id === card.id)?.name || card.name);
    } else onMap();
  };
  useEffect(() => {
    setSourceFailure(null);
    setLaunching(false);
    return () => {
      sourceRequest.current++;
      pendingLaunch.current = null;
    };
  }, [destination.code, panel, locale]);
  useEffect(() => {
    const alert = sourceAlert.current;
    const button = sourceButton.current;
    const body = alert?.closest('.sheet-body');
    if (!alert || !button || !body || document.activeElement !== button) return;
    const bounds = body.getBoundingClientRect();
    const origin = button.getBoundingClientRect();
    // A delayed reply must not pull the reader away from another part of the sheet.
    if (origin.bottom <= bounds.top || origin.top >= bounds.bottom) return;
    const gap = Math.ceil(alert.getBoundingClientRect().bottom - bounds.bottom + 12);
    if (gap > 0) body.scrollBy({ top: gap, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [sourceFailure]);
  const openSource = async (url: string, source: string, action: 'source' | 'retry' = 'source') => {
    // WebKit may blur on each tap, and the retry button disappears during launch.
    sourceButton.current?.focus({ preventScroll: true });
    if (pendingLaunch.current === action) return;
    pendingLaunch.current = action;
    const request = ++sourceRequest.current;
    setSourceFailure(null);
    setLaunching(true);
    let opened = false;
    try { opened = await openExternal(url); } catch { /* Failed native handoffs remain explicitly retryable. */ }
    if (request !== sourceRequest.current) return;
    pendingLaunch.current = null;
    setLaunching(false);
    if (!opened) setSourceFailure({ city: destination.code, source, locale, panel });
  };
  const sourceNotice = (source: string, url: string) => currentCity && sourceFailure?.city === destination.code
    && sourceFailure.panel === panel && sourceFailure.locale === locale && sourceFailure.source === source
    ? <div ref={sourceAlert} className="info-box" role="alert"><Icon name="info" size={19}/><div>
      <p>{copy('Resmî sayfa açılamadı. İnternet bağlantını kontrol et.', 'The official page could not open. Check your connection.', 'Faqja zyrtare nuk u hap. Kontrollo lidhjen.')}</p>
      <button className="city-detail-secondary" type="button" onClick={() => void openSource(url, source, 'retry')}>{copy('Tekrar dene', 'Try again', 'Provo sërish')}</button>
    </div></div> : null;

  return <section className="screen city-destination" onKeyDown={revealCityControl} aria-labelledby="city-destination-title">
    <div className="city-destination-hero">
      <DestinationPhoto src={destination.heroPhoto || destination.photo} code={destination.code} countryCode={destination.countryCode} label={destination.name}/>
      <div className="city-destination-hero-shade" aria-hidden="true"/>
      <div className="city-destination-hero-tools">
        <button className="city-destination-back" type="button" onClick={onBack} aria-label={label('Geri', 'Back', 'Prapa', 'Înapoi')}>
          <Icon name="back" size={21}/><span>{label('Geri', 'Back', 'Prapa', 'Înapoi')}</span>
        </button>
        <CityHeartButton className="city-destination-heart" onToggle={onToggleSaved} saved={saved} label={saved
          ? label(`${destination.name} kaydını kaldır`, `Unsave ${destination.name}`, `Hiq ${destination.name} nga të ruajturat`, `Elimină ${destination.name} din salvate`)
          : label(`${destination.name} şehrini kaydet`, `Save ${destination.name}`, `Ruaj ${destination.name}`, `Salvează ${destination.name}`)}/>
      </div>
    </div>

    <div className="city-destination-body">
      <div className="city-destination-intro">
        <div className="city-destination-identity">
          <h1 id="city-destination-title">{destination.name}</h1>
          <p><span aria-hidden="true"><CountryFlag code={destination.countryCode} label={destination.country}/></span>{destination.country}</p>
        </div>
        <button className="city-destination-plan" type="button" onClick={onPlan}><Icon name="route" size={20}/>{label('Rota oluştur', 'Create a route', 'Krijo itinerar', 'Creează un traseu')}</button>
      </div>
      {essentials && <p className="city-destination-summary">{essentials.summary}</p>}
      <div className="city-destination-actions" role="group" aria-label={label('Şehir araçları', 'City tools', 'Mjetet e qytetit', 'Instrumente pentru oraș')}>
        <button type="button" onClick={onBudget}><Icon name="wallet" size={21}/><span>{label('Bütçe', 'Budget', 'Buxheti', 'Buget')}</span></button>
        <button type="button" onClick={() => onMap()}><Icon name="map" size={21}/><span>{label('Harita', 'Map', 'Harta', 'Hartă')}</span></button>
        <button type="button" onClick={onEvents}><Icon name="calendar" size={21}/><span>{label('Etkinlikler', 'Events', 'Aktivitete', 'Evenimente')}</span></button>
      </div>

      {cards.length > 0 && <section className="city-destination-discover" aria-labelledby="city-destination-discover-title">
        <div className="city-destination-section-heading">
          <h2 id="city-destination-discover-title">{label('Şehirde keşfet', 'Explore the city', 'Eksploro qytetin', 'Explorează orașul')}</h2>
          <button className="city-destination-map-link" type="button" onClick={() => onMap()}>{label('Haritada gör', 'See on map', 'Shih në hartë', 'Vezi pe hartă')}<Icon name="chevron" size={16}/></button>
        </div>
        <div className="city-destination-highlights">
          {cards.map(card => {
            return <article key={card.id} className="city-place-card">
              <button className="city-place-open" type="button" aria-haspopup="dialog" onClick={() => openPlace(card.id)} aria-label={label(`${card.name} ayrıntılarını aç`, `Open ${card.name} details`, `Hap detajet për ${card.name}`, `Deschide detaliile pentru ${card.name}`)}>
                <DestinationPhoto src={card.photo} countryCode={destination.countryCode} label={card.name}/>
                <span className="city-place-card-copy">
                  {card.category && <small className="city-place-category">{card.category}</small>}
                  <span className="city-destination-highlight-name"><strong>{card.name}</strong><Icon name="chevron" size={16}/></span>
                  {card.summary && <span className="city-place-summary">{card.summary}</span>}
                </span>
              </button>
              <button className="city-place-map" type="button" onClick={() => openCardMap(card)} aria-label={label(`${card.name} konumunu haritada gör`, `See ${card.name} on the map`, `Shih ${card.name} në hartë`, `Vezi ${card.name} pe hartă`)}><Icon name="map" size={16}/>{label('Haritada gör', 'See on map', 'Shih në hartë', 'Vezi pe hartă')}</button>
            </article>;
          })}
        </div>
      </section>}

      {route && <section className="city-destination-ready-route" aria-labelledby="city-ready-route-title">
        <div className="city-ready-heading">
          <span className="city-destination-ready-icon" aria-hidden="true"><Icon name="route" size={24}/></span>
          <div><span className="city-ready-eyebrow">{label('Hazır şehir rotası', 'Ready-made city route', 'Itinerar i gatshëm në qytet', 'Traseu urban pregătit')}</span><h2 id="city-ready-route-title">{routeTitle}</h2></div>
        </div>
        {route.idealDuration && <p className="city-ready-duration"><Icon name="clock" size={16}/>{route.idealDuration}</p>}
        <ItinerarySteps steps={route.dailyPlan.slice(0, 2)} compact/>
        <div className="city-ready-actions">
          {route.dailyPlan.length > 0 && <button type="button" className="city-detail-secondary" aria-haspopup="dialog" onClick={() => setPanel({ city: destination.code, detail: { kind: 'route' } })}>{label('Tüm planı gör', 'View full plan', 'Shiko planin e plotë', 'Vezi planul complet')}</button>}
          <button type="button" className="city-detail-primary" onClick={onOpenReadyRoute}>{label('Rotayı aç', 'Open route', 'Hap itinerarin', 'Deschide traseul')}<Icon name="chevron" size={17}/></button>
        </div>
      </section>}
      {online !== false && <TravelOfferCard placement="mobile-city" locale={locale}/>}
      <CityPhotoCredits destinations={[
        ...(destination.heroPhotoCredit && essentialPhotos.some(item=>item.photoCredit?.source===destination.heroPhotoCredit?.source)
          ? [] : [{code:destination.code,name:destination.name,photoCredit:destination.heroPhotoCredit||destination.photoCredit}]),
        ...highlights.map(point => ({ code: point.id, name: point.name, photoCredit: point.photoCredit })), ...essentialPhotos]}/>
    </div>
    {(selectedCard || selectedRoute) && <Sheet open title={selectedCard?.name || routeTitle} onClose={closeDetail} size="large" className="city-detail-sheet">
      {selectedCard && <div className="city-place-detail">
        <DestinationPhoto src={selectedCard.photo} countryCode={destination.countryCode} label={selectedCard.name}/>
        {!placeDetails && <><span className="city-place-category">{selectedCard.category}</span><p className="city-place-description">{selectedCard.summary}</p></>}
        {placeDetails && <>
          <span className="city-place-category">{placeDetails.category}</span>
          <p className="city-place-description">{placeDetails.description}</p>
          <div className="city-place-tip"><Icon name="compass" size={21}/><div><h3>{label('Ziyaret notu', 'Visit note', 'Shënim për vizitën', 'Notă de vizitare')}</h3><p>{placeDetails.tip}</p></div></div>
        </>}
        <button type="button" className="city-detail-primary" onClick={() => { closeDetail(); openCardMap(selectedCard); }}><Icon name="map" size={19}/>{label('Haritada gör', 'See on map', 'Shih në hartë', 'Vezi pe hartă')}</button>
        {selectedSource && <><button ref={sourceButton} type="button" className="city-place-source" aria-busy={launching || undefined} onClick={() => void openSource(selectedSource.url, selectedSourceKey)}><span><small>{label('Resmî kaynak', 'Official source', 'Burimi zyrtar', 'Sursa oficială')}</small><strong>{selectedSource.title}</strong></span><Icon name="external" size={17}/></button>
          {sourceNotice(selectedSourceKey, selectedSource.url)}</>}
        <CityPhotoCredits compact destinations={[{ code: selectedCard.id, name: selectedCard.name, photoCredit: selectedCard.photoCredit }]}/>
      </div>}
      {selectedRoute && <div className="city-route-detail">
        {selectedRoute.idealDuration && <p className="city-ready-duration"><Icon name="clock" size={17}/>{selectedRoute.idealDuration}</p>}
        <p className="city-route-description">{selectedRoute.why}</p>
        <ItinerarySteps steps={selectedRoute.dailyPlan}/>
        <button type="button" className="city-detail-primary" onClick={() => { closeDetail(); onOpenReadyRoute(); }}>{label('Rotayı aç', 'Open route', 'Hap itinerarin', 'Deschide traseul')}<Icon name="chevron" size={18}/></button>
      </div>}
    </Sheet>}
  </section>;
}
