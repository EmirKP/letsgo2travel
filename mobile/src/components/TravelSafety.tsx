import { translateTuple } from "../lib/locale";
import { useEffect, useRef, useState } from 'react';
import { emergencyContacts, emergencyGuidance, dialUrl } from '../../../lib/travel-assistant/emergency';
import { embassiesFor, MISSION_DIRECTORIES } from '../../../lib/travel-assistant/guides';
import type { EmergencyCategory, Evidence } from '../../../lib/travel-assistant/types';
import { useI18n } from '../lib/i18n';
import { canOpenShareSheet, copySupportText as copyText, openExternal, shareContent, shareGestureExpired } from '../lib/native';
import { directionsUrl, locateForTravel } from '../lib/travelAssistant';
import { Icon } from './Icon';
import { evidenceStatus } from '../../../lib/travel-assistant/evidence';
import { useCurrentTime } from '../hooks/useCurrentTime';
import './travel-safety.css';

function EvidenceSource({item}: {item: Evidence}) {
  const {copy} = useI18n();
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle');
  const pending = useRef(false);
  useEffect(() => () => { pending.current = false; }, []);
  const open = async () => {
    if (pending.current) return;
    pending.current = true;
    setState('opening');
    let opened = false;
    try { opened = await openExternal(item.sourceUrl); } catch { /* Offer a retry on the original link. */ }
    if (!pending.current) return;
    pending.current = false;
    setState(opened ? 'idle' : 'failed');
  };
  return <>
    <small><a href={item.sourceUrl} target="_blank" rel="noopener noreferrer"
      aria-busy={state === 'opening'} aria-disabled={state === 'opening'}
      onClick={event => { event.preventDefault(); void open(); }}>
      {state === 'failed' ? copy('Resmî kaynağı tekrar aç', 'Retry official source', 'Rihap burimin zyrtar') : copy('Resmî kaynak', 'Official source')}
    </a> · {copy('Kontrol', 'Checked')}: {item.verifiedAt}</small>
    {state === 'failed' && <p className="ta-warning ta-source-error" role="alert">
      {copy('Resmî sayfa açılamadı. İnternet bağlantını kontrol et.', 'The official page could not open. Check your connection.', 'Faqja zyrtare nuk u hap. Kontrollo lidhjen.')}
    </p>}
  </>;
}

export function EvidenceLine({ item }: { item: Evidence }) {
  const { copy } = useI18n();
  const now = useCurrentTime();
  const status = evidenceStatus(item, new Date(now));
  return <div className="ta-evidence">
    {status !== 'checked' && <p className="ta-warning" role="status">{status === 'expired'
      ? copy('Bu kaydın geçerlilik süresi doldu. Güncel koşulları resmî kaynaktan kontrol et.', 'This record has expired. Check current conditions with the official source.')
      : status === 'review-due'
        ? copy('Bu bilgi için yeniden kontrol zamanı geldi. Kullanmadan önce resmî kaynağı doğrula.', 'This information is due for review. Verify the official source before use.')
        : copy('Bu kaydın kontrol tarihi doğrulanamıyor. Resmî kaynağa başvur.', 'The verification date cannot be confirmed. Consult the official source.')}</p>}
    <EvidenceSource item={item} key={item.sourceUrl}/>
  </div>;
}
const serviceLabels: Record<EmergencyCategory, [string,string,string]> = {
  general:['Genel acil','Emergency','Urgjenca'], police:['Polis','Police','Policia'], ambulance:['Ambulans','Ambulance','Ambulanca'], fire:['İtfaiye','Fire','Zjarrfikësit'],
  'tourist-police':['Turist polisi','Tourist police','Policia turistike'], coastguard:['Sahil güvenlik','Coastguard','Roja bregdetare'], gendarmerie:['Jandarma','Gendarmerie','Xhandarmëria'],
};
function LocationShare({onNotice}: {onNotice: (message: string) => void}) {
  const { copy } = useI18n();
  const [stage, setStage] = useState<'idle' | 'locating' | 'handoff'>('idle');
  const request = useRef<symbol | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const canShare = canOpenShareSheet();
  useEffect(() => {
    // Keyboard focus can still be scrolling past the fixed bottom tabs.
    if (stage === 'locating') button.current?.scrollIntoView({block: 'nearest', behavior: 'instant'});
  }, [stage]);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const cancel = () => {
      request.current = null;
      setStage('idle');
    };
    const onVisibility = () => { if (document.hidden) cancel(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', cancel);
    return () => {
      request.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', cancel);
    };
  }, []);

  async function share() {
    if (request.current) return;
    const id = Symbol();
    request.current = id;
    const active = () => request.current === id && button.current?.isConnected && !document.hidden
      && !button.current.closest('[inert], [hidden], [aria-hidden="true"]');
    setStage('locating');
    try {
      const location = await locateForTravel();
      if (!active()) return;
      // GPS or a permission prompt can take longer than the browser grants
      // for a gesture. A second press can reuse the short-lived coarse fix.
      if (shareGestureExpired()) {
        onNotice(copy('Konum hazır. Devam etmek için düğmeye tekrar dokun.', 'Location ready. Press the button again to continue.', 'Vendndodhja është gati. Shtyp përsëri butonin për të vazhduar.'));
        return;
      }
      setStage('handoff');
      const url = `https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`;
      // A late platform capability change must not turn sharing into a copy.
      if (canShare) {
        const ok = await shareContent({ title: copy('Yaklaşık konumum', 'My approximate location'),
          text: copy('Yaklaşık konumum (~1 km):', 'My approximate location (~1 km):'), url }, { clipboardFallback: false });
        if (active()) onNotice(ok
          ? copy('Paylaşım ekranı açıldı.', 'Share sheet opened.', 'U hap menyja e ndarjes.')
          : copy('Paylaşım tamamlanmadı.', 'Sharing was not completed.'));
      } else {
        const ok = await copyText(url);
        if (active()) onNotice(ok
          ? copy('Yaklaşık konum bağlantısı kopyalandı.', 'Approximate location link copied.', 'U kopjua lidhja e vendndodhjes së përafërt.')
          : copy('Bağlantı kopyalanamadı. Pano iznini kontrol et.', 'Could not copy the link. Check clipboard permission.', 'Lidhja nuk u kopjua. Kontrollo lejen për kujtesën e përkohshme.'));
      }
    } catch {
      if (active()) onNotice(copy('Konum alınamadı. İzni ve cihaz konum ayarını kontrol et.', 'Location unavailable. Check permission and device location settings.'));
    } finally {
      if (request.current === id) {
        request.current = null;
        setStage('idle');
      }
    }
  }
  return <div className="ta-location-share">
    <p className="ta-muted">{canShare
      ? copy('Paylaş dediğinde yaklaşık konum istenir. Konum geçmişi tutmayız; kime göndereceğini sen seçersin.', 'Sharing requests approximate location. We keep no location history; you choose the recipient.')
      : copy('Yaklaşık konum bağlantın panoya kopyalanır. Otomatik mesaj gönderilmez.', 'Your approximate location link is copied to the clipboard. No message is sent automatically.', 'Lidhja e vendndodhjes së përafërt kopjohet në kujtesën e përkohshme. Nuk dërgohet mesazh automatikisht.')}</p>
    <button ref={button} className="secondary-wide" type="button" aria-disabled={stage !== 'idle'} aria-busy={stage !== 'idle'} onClick={() => void share()}>
      <Icon name={canShare ? 'share' : 'map'} size={18}/>
      {stage === 'locating' ? copy('Konum alınıyor…','Getting location…') : canShare
        ? copy('Yaklaşık konumumu paylaş','Share my approximate location')
        : copy('Yaklaşık konum bağlantısını kopyala','Copy approximate location link','Kopjo lidhjen e vendndodhjes së përafërt')}
    </button>
    {stage === 'locating' && <button type="button" className="ta-share-cancel" onClick={() => {
      request.current = null;
      setStage('idle');
      button.current?.focus({ preventScroll: true });
    }}>{copy('Vazgeç', 'Cancel', 'Anulo')}</button>}
  </div>;
}

export function TravelSafety({ country, onOpen, onNotice }: {
  country: string; onOpen: (tool: 'needs'|'embassies'|'phrases') => void; onNotice: (message:string) => void;
}) {
  const { copy, locale } = useI18n();
  const contacts = emergencyContacts(country);
  const guidance = emergencyGuidance(country);
  const localizedNote = (note: {tr:string;en:string;sq?:string} | undefined) => note ? copy(note.tr, note.en, note.sq) : '';
  const profileNote = localizedNote(guidance?.note);
  return <section className="ta-panel ta-safety-panel">
    <div className="ta-emergency-heading"><Icon name="shield" size={28}/><div><h3>{copy('Acil Mod', 'Emergency mode')}</h3><p>{copy('Resmî acil servis değiliz. Hayati tehlikede yerel acil hattı ara.', 'We are not an emergency service. Call local emergency services in immediate danger.')}</p></div></div>
    {(profileNote || !contacts.length) && <p role="status" className={contacts.length ? 'ta-warning' : 'ta-empty'}>{profileNote || copy('Bu ülke için doğrulanmış numara henüz yok. Genel bir numara varsaymıyoruz; yerel resmî kaynağa başvur.', 'Verified numbers are not yet available for this country. No universal number is assumed; consult local official guidance.')}</p>}
    {locale === "sq" && ((guidance?.note && !guidance.note.sq) || contacts.some(contact => contact.note && !contact.note.sq)) && <p className="ta-muted" lang="sq">Shënimet nga burimi zyrtar janë në anglisht.</p>}
    <div className="ta-call-grid">{contacts.map(c => <article key={`${c.country}-${c.category}-${c.number}`} className={c.number.length > 4 ? 'ta-call-long' : undefined}>
      <a href={dialUrl(c.number) || undefined} aria-label={`${translateTuple(locale, serviceLabels[c.category])} ${c.number} · ${copy('Ara', 'Call')}`}><span>{translateTuple(locale, serviceLabels[c.category])}</span><strong dir="ltr">{c.number}</strong><small>{copy('Ara', 'Call')}</small></a>
      {localizedNote(c.note) && localizedNote(c.note) !== profileNote && <small>{localizedNote(c.note)}</small>}
    </article>)}</div>
    {contacts[0] && <EvidenceLine item={contacts[0]}/>}
    {!contacts.length && guidance?.sources.map(source=><EvidenceLine key={source.url} item={{sourceUrl:source.url,verifiedAt:source.checkedAt}}/>)}
    <p className="ta-muted">{copy('Numaralar internetsiz görüntülenir; arama için telefon hizmeti gerekir.', 'Numbers can be viewed offline; calls require telephone service.')}</p>
    <div className="ta-actions"><button type="button" onClick={() => onOpen('needs')}>{copy('Yakın hastane, eczane ve polis', 'Nearby hospital, pharmacy and police')}</button><button type="button" onClick={() => onOpen('embassies')}>{copy('Konsolosluğum', 'My consulate')}</button><button type="button" onClick={() => onOpen('phrases')}>{copy('Acil durum ifadeleri', 'Emergency phrases')}</button></div>
    <LocationShare key={country + locale} onNotice={onNotice}/>
  </section>;
}
export function EmbassyCards({ country, citizenship, onShowMap, onDirections }: {country:string; citizenship:string; onShowMap?:(address:string)=>void; onDirections?:(address:string)=>void}) {
  const { copy, locale } = useI18n();
  const rows = embassiesFor(citizenship, country);
  return <section className="ta-panel"><h3>{copy('Konsolosluk ve büyükelçilik', 'Consulates and embassies')}</h3>
    <p className="ta-muted">{copy('Kayıtlı kartlar çevrimdışı açılır. Bu liste tüm temsilcilikleri kapsamaz; konsolosluk işlemi için yetki alanını ve randevuyu doğrula.', 'Saved cards open offline. This list is not exhaustive; confirm jurisdiction and appointments for consular services.')}</p>
    {!rows.length && <p className="ta-empty" role="status">{copy('Seçtiğin vatandaşlık ve ülke için doğrulanmış çevrimdışı kart henüz yok.', 'No verified offline card for this citizenship and destination yet.')}</p>}
    {locale === "sq" && rows.length > 0 && <p className="ta-muted" lang="sq">Emrat dhe shënimet e përfaqësive nga burimi zyrtar janë në anglisht.</p>}
    {rows.map(e => <article className="ta-card" key={e.id}><h4>{e.name[locale === 'tr' ? 'tr' : 'en']}</h4>{e.note && <p className="ta-warning">{e.note[locale === 'tr' ? 'tr' : 'en']}</p>}<p>{e.address}</p><p>{e.hours?.[locale === 'tr' ? 'tr' : 'en'] || copy('Çalışma saatleri doğrulanmadı; resmî sayfaya bak.', 'Hours not verified; check the official page.')}</p>
      <div className="ta-actions"><a href={dialUrl(e.phone) || undefined}>{copy('Telefon','Phone')}: {e.phone}</a>{e.emergencyPhone && (e.emergencyChannel === 'whatsapp'
        ? <button type="button" onClick={() => void openExternal(`https://wa.me/${e.emergencyPhone!.replace(/^\+/, '')}`)}>{copy('Acil WhatsApp','Emergency WhatsApp')}: {e.emergencyPhone}</button>
        : <a href={dialUrl(e.emergencyPhone) || undefined}>{copy('Acil telefon','Emergency phone')}: {e.emergencyPhone}</a>)}
      <button type="button" onClick={() => onShowMap ? onShowMap(e.address) : void openExternal(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.address)}`)}>{copy('Haritada göster','Show on map','Shfaq në hartë')}</button>
      <button type="button" onClick={() => onDirections ? onDirections(e.address) : void openExternal(directionsUrl(e.address))}>{copy('Yol tarifi','Directions','Udhëzime')}</button></div>
      {!e.emergencyPhone && <small>{copy('Ayrı acil telefon doğrulanmadı.', 'Separate emergency phone not verified.')}</small>}<EvidenceLine item={e}/></article>)}
    {MISSION_DIRECTORIES[citizenship] && <button className="secondary-wide" type="button" onClick={() => void openExternal(MISSION_DIRECTORIES[citizenship])}>{copy('Resmî temsilcilik dizini','Official mission directory')}<Icon name="external" size={16}/></button>}
  </section>;
}
