import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { cardArtwork, privateCard, type CardPrivacy } from '../lib/explorerCollection';
import { drawExplorerArtwork } from '../lib/explorerArtwork';
import { shareStory } from '../lib/travelStory';
import type { ExplorerHighlightsProps } from './ExplorerHighlights';
import { Icon } from './Icon';

export default function ExplorerShare({ collection, totals, handle, level, singleStamp }: ExplorerHighlightsProps & { singleStamp?: boolean }) {
  const { copy, locale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => locale === 'ro' ? ro : copy(tr, en, sq);
  const [privacy, setPrivacy] = useState<CardPrivacy>(privateCard);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sending = useRef(false);
  const art = cardArtwork(totals, handle, collection.countries, privacy);
  const rendering = JSON.stringify([art, level, locale]);
  const currentPreview = useRef('');
  const hasDates = collection.countries.slice(0, 3).some(country => country.date);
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
        onChange={e => setPrivacy({ ...privacy, handle: e.target.checked })}/>{handle}</label>}
      {totals.countries > 0 && <label><input type="checkbox" checked={privacy.countries}
        onChange={e => setPrivacy({ ...privacy, countries: e.target.checked, dates: false })}/>
        {singleStamp ? t('Bu damganın ülkesi', 'Country of this stamp', 'Shteti i kësaj vule', 'Țara acestei ștampile') :
          t('Pasaportumdan ülkeler', 'Countries from my passport', 'Shtete nga pasaporta ime', 'Țări din pașaportul meu')}
      </label>}
      {privacy.countries && hasDates && <label><input type="checkbox" checked={privacy.dates}
        onChange={e => setPrivacy({ ...privacy, dates: e.target.checked })}/>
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
