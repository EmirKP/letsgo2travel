import { useEffect, useRef, useState } from 'react';
import { COUNTRY_LIST } from '../data/countries';
import { useI18n } from '../lib/i18n';
import { cardArtwork } from '../lib/explorerCollection';
import { drawExplorerArtwork } from '../lib/explorerArtwork';
import { shareStory } from '../lib/travelStory';
import type { ExplorerHighlightsProps } from './ExplorerHighlights';
import { Icon } from './Icon';
import { CountryFlag } from './CountryFlag';

const names = new Map(COUNTRY_LIST.map(country => [country.alpha3, country.name]));

export default function ExplorerShare({ collection, totals, handle, level, singleStamp }: ExplorerHighlightsProps & { singleStamp?: boolean }) {
  const { copy, locale, countryName } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [consent, setConsent] = useState({ handle: '', countries: false, dates: '' });
  const [slots, setSlots] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sending = useRef(false);
  // Pin the explicitly reviewed countries. A background sync must not replace
  // a removed country with an unrelated stamp in an open sharing preview.
  const selected = slots.flatMap(code => collection.countries.find(row => row.code === code) ?? []);
  const countries = singleStamp ? collection.countries : selected;
  const dateKey = JSON.stringify(countries.map(row => [row.code, row.date]));
  // An open preview can receive a profile or stamp refresh. Permission applies
  // only to the exact data the traveller checked, even when the country stays.
  const privacy = {
    handle: !!handle && consent.handle === handle,
    countries: consent.countries,
    dates: consent.dates === dateKey,
  };
  if ((consent.handle && !privacy.handle) || (consent.dates && !privacy.dates)) {
    setConsent({ ...consent, handle: privacy.handle ? handle : '', dates: privacy.dates ? dateKey : '' });
  }
  const art = cardArtwork(totals, handle, countries, privacy);
  const rendering = JSON.stringify([art, level, locale]);
  const currentPreview = useRef('');
  const hasDates = countries.some(country => country.date);
  const summary = [
    level, art.handle,
    totals.countries===1 ? t('1 ülke','1 country','1 shtet','1 țară') :
      t(`${totals.countries} ülke`, `${totals.countries} countries`, `${totals.countries} shtete`, `${totals.countries} țări`),
    totals.cities===1 ? t('1 şehir','1 city','1 qytet','1 oraș') :
      t(`${totals.cities} şehir`, `${totals.cities} cities`, `${totals.cities} qytete`, `${totals.cities} orașe`),
    ...art.highlights.map(({ code, date }) => [code, date].filter(Boolean).join(' ')),
  ].filter(Boolean).join(' · ');

  useEffect(() => {
    if (!canvas.current || currentPreview.current === rendering) return;
    currentPreview.current = '';
    try {
      drawExplorerArtwork(canvas.current, art, locale, level);
      currentPreview.current = rendering;
      setPreviewError(false);
    } catch {
      canvas.current.width = 0;
      setPreviewError(true);
    }
  }, [art, level, locale, rendering]);

  async function send() {
    if (sending.current || !canvas.current || currentPreview.current !== rendering) return;
    sending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      // Encode only the preview the traveller actually saw, on explicit tap.
      await shareStory(canvas.current.toDataURL('image/png'));
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') setFailed(true);
    } finally {
      setBusy(false);
      sending.current = false;
    }
  }

  return <div className="ec-share">
    <figure className="ec-preview">
      <canvas ref={canvas} role="img" aria-label={summary}/>
      <figcaption>9:16 · 1080 × 1920 · PNG</figcaption>
    </figure>
    {(handle || totals.countries > 0) && <fieldset disabled={busy}>
      <legend>{t('Kartımda göster', 'Show on my card', 'Shfaq në kartën time', 'Arată pe cardul meu')}</legend>
      {handle && <label><input type="checkbox" checked={privacy.handle}
        onChange={e => setConsent({ ...consent, handle: e.target.checked ? handle : '' })}/>{handle}</label>}
      {collection.countries.length > 0 && <label><input type="checkbox" checked={privacy.countries}
        onChange={e => {
          setSlots(e.target.checked ? collection.countries.slice(0, 3).map(row => row.code) : []);
          setConsent({ ...consent, countries: e.target.checked, dates: '' });
        }}/>
        {singleStamp ? t('Bu damganın ülkesi', 'Country of this stamp', 'Shteti i kësaj vule', 'Țara acestei ștampile') :
          t('Pasaportumdan ülkeler', 'Countries from my passport', 'Shtete nga pasaporta ime', 'Țări din pașaportul meu')}
      </label>}
      {privacy.countries && !singleStamp && collection.countries.length > 1 &&
        <div className="ec-picks" role="group" aria-label={t('En fazla üç ülke','Up to three countries','Deri në tre shtete','Cel mult trei țări')}>
          {slots.map((code, index) => {
            const shown = selected.some(row => row.code === code) ? code : '';
            return <div className="ec-pick" key={index}>
              {shown ? <><CountryFlag code={shown}/><strong>{shown}</strong></> : <Icon name="plus" size={18}/>}
              <Icon name="chevron" size={13}/>
              <select value={shown} aria-label={t('Ülke','Country','Shtet','Țară')+' '+(index + 1)}
                onChange={event => {
                  const next = event.target.value;
                  setSlots(slots.map((current,i) => i === index ? next : current));
                  setConsent({ ...consent, dates: '' });
                }}>
                <option value="">{t('Gösterme','Hide','Fshih','Ascunde')}</option>
                {collection.countries.map(row => <option key={row.code} value={row.code} disabled={row.code !== shown && slots.includes(row.code)}>
                  {countryName(row.code,names.get(row.code) || row.code)} · {row.code}
                </option>)}
              </select>
            </div>;
          })}
        </div>}
      {privacy.countries && hasDates && <label><input type="checkbox" checked={privacy.dates}
        onChange={e => setConsent({ ...consent, dates: e.target.checked ? dateKey : '' })}/>
        {t('Damga tarihleri', 'Stamp dates', 'Datat e vulave', 'Datele ștampilelor')}
      </label>}
    </fieldset>}
    {previewError ? <p role="alert">{t('Kart hazırlanamadı.', 'Card unavailable.', 'Karta nuk është e disponueshme.', 'Card indisponibil.')}</p> : <>
      <p>{t('Yalnızca önizlemedeki bilgiler paylaşılır.', 'Only what you see in the preview is shared.', 'Ndahen vetëm të dhënat e pamjes paraprake.', 'Se distribuie doar informațiile din previzualizare.')}</p>
      <button type="button" className="primary-wide" onClick={() => void send()} disabled={busy}>
        <Icon name="share" size={18}/>{t('Paylaş veya kaydet', 'Share or save', 'Ndaj ose ruaj', 'Distribuie sau salvează')}
      </button>
    </>}
    {failed && <p role="alert">{t('Kart paylaşılamadı. Tekrar dene.', 'Could not share the card. Try again.', 'Karta nuk u nda. Provo përsëri.', 'Cardul nu a fost distribuit. Încearcă din nou.')}</p>}
  </div>;
}
