import { useLayoutEffect, useMemo, useRef } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { alpha2FromAlpha3 } from '../data/countryIso';
import { useI18n } from '../lib/i18n';
import { CountryPicker } from './CountryPicker';
import { EmbassyCards } from './TravelSafety';
import { Icon } from './Icon';
import './travel-map-embassies.css';

export function TravelMapEmbassies({ country, citizenship, open, onOpenChange, onCountryChange, onCitizenshipChange, onShowMap, onDirections }: {
  country:string; citizenship:string; open:boolean;
  onOpenChange:(open:boolean)=>void; onCountryChange:(country:string)=>void; onCitizenshipChange:(country:string)=>void;
  onShowMap:(address:string)=>void; onDirections:(address:string)=>void;
}) {
  const { copy, countryName } = useI18n();
  const panel = useRef<HTMLDetailsElement>(null);
  const reveal = useRef<'choices' | 'results' | null>(null);
  // Map updates recreate the parent's callbacks. Keep the open picker and its
  // search index stable, but always send events to the latest committed map.
  const actions = useRef({ onCountryChange, onCitizenshipChange, onShowMap, onDirections });
  useLayoutEffect(() => {
    actions.current = { onCountryChange, onCitizenshipChange, onShowMap, onDirections };
  }, [onCountryChange, onCitizenshipChange, onShowMap, onDirections]);

  useLayoutEffect(() => {
    const root = panel.current;
    const pending = reveal.current;
    reveal.current = null;
    if (!pending || !open || !root) return;
    // Wait for the picker to unlock the page. Do not move the page on
    // unsolicited map updates or override a keyboard user's return focus.
    const frame = requestAnimationFrame(() => {
      if (!root.isConnected || !root.open || root.closest('[inert]')) return;
      const result = pending === 'results' ? root.querySelector('.ta-card h4, .ta-empty') : null;
      const target = result ?? root.querySelector('.ume-selectors');
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const top = (document.querySelector('.shared-topbar')?.getBoundingClientRect().bottom ?? 0) + 8;
      const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
      const bottom = (nav?.height ? Math.min(nav.top, window.innerHeight) : window.innerHeight) - 8;
      const focus = root.querySelector(':focus-visible');
      const limit = Math.min(rect.top, focus?.getBoundingClientRect().top ?? rect.top) - top;
      const shift = Math.min(limit, rect.bottom - bottom);
      if (shift > 1) window.scrollBy({ top: shift, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, country, citizenship]);

  const options = useMemo(() => open ? COUNTRY_LIST.flatMap(item => {
    const code = alpha2FromAlpha3(item.alpha3);
    return code ? [{code,name:countryName(item.alpha3,item.name)}] : [];
  }) : [], [open, countryName]);
  const content = useMemo(() => !open ? null : (
    <div className="ume-content">
      <div className="ume-selectors">
        <CountryPicker value={country} options={options} onChange={code => {
          reveal.current = code !== country ? 'results' : null;
          actions.current.onCountryChange(code);
        }} label={copy('Bulunduğun ülke','Destination country','Shteti ku ndodhesh')} placeholder={copy('Ülke seç','Choose country','Zgjidh shtetin')}/>
        <CountryPicker value={citizenship} options={options} onChange={code => {
          reveal.current = code !== citizenship ? 'results' : null;
          actions.current.onCitizenshipChange(code);
        }} label={copy('Vatandaşlığın','Your citizenship','Shtetësia jote')} placeholder={copy('Vatandaşlık seç','Choose citizenship','Zgjidh shtetësinë')}/>
      </div>
      {country&&citizenship ? <div className="ume-cards"><EmbassyCards country={country} citizenship={citizenship} onShowMap={address => actions.current.onShowMap(address)} onDirections={address => actions.current.onDirections(address)}/></div>
        : <p className="ume-choice-hint">{copy('İletişim bilgileri için ülke ve vatandaşlık seç.','Choose a country and citizenship to see contact details.','Zgjidh shtetin dhe shtetësinë për të parë kontaktet.')}</p>}
      <p className="ume-context">{copy('Resmî iletişim kartları çevrimdışı da açılır. Harita ve yol tarifi için adres sonucunu seçerek devam et.','Official contact cards also open offline. For the map or directions, select the matching address result.','Kartat zyrtare të kontaktit hapen edhe pa internet. Për hartën ose udhëzimet, zgjidh rezultatin që përputhet me adresën.')}</p>
    </div>
  ), [open, options, country, citizenship, copy]);

  return <details ref={panel} className="ume-panel" open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next === open) return;
    reveal.current = next ? 'choices' : null;
    onOpenChange(next);
  }}>
    <summary><Icon name="globe" size={18}/><span>{copy('Konsolosluk ve büyükelçilik','Consulates and embassies','Konsullatat dhe ambasadat')}</span></summary>
    {content}
  </details>;
}
