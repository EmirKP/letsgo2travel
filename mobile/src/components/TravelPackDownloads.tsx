import { useEffect, useMemo, useRef, useState } from 'react';
import { OPEN_MAP_MAX_BYTES, OPEN_MAP_MAX_PACKS } from '../../../lib/maps/open-map-resources';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import type { JourneyStop, MapJourney } from '../lib/mapJourney';
import { moneyCurrencyForCountry, readMoneyPair } from '../lib/moneyPreferences';
import { languagePair, prepareTranslation, translationLanguageOptions, translationStatus, type TranslationStatus } from '../lib/offlineTranslation';
import { downloadOpenMapRegion, listOpenMapPacks, type OpenMapPackSummary } from '../lib/openMapOffline';
import { loadQuote, storedQuote } from '../lib/travelAssistant';
import { travelArea, containsPoint, matchingPack } from '../lib/travelPack';
import { Icon } from './Icon';

export type PackTool = (tool: 'offline' | 'safety' | 'translate' | 'money', country?: string) => void;
type PackProps = {
  country: string; plan?: MapJourney; stops: JourneyStop[]; onTool: PackTool;
  regions: OpenMapPackSummary[] | null | undefined;
  busy: boolean; setBusy: (value: boolean) => void;
};

function useReferenceRate(country: string) {
  const {locale, dateLocale, copy} = useI18n();
  const base = moneyCurrencyForCountry(country);
  const preferred = readMoneyPair()?.quote;
  const quote = preferred && preferred !== base ? preferred : base === 'TRY' ? 'EUR' : 'TRY';
  const [rate, save] = useState(() => base ? storedQuote(base, quote) : null);
  const [retry, setRetry] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!base || !retry || !navigator.onLine) return;
    let active = true;
    setUpdating(true);
    // Public reference data only. loadQuote shares concurrent requests and
    // retains the previous value on failures. Verify the actual device copy.
    void loadQuote(base, quote).then(fresh => {
      if (!active) return;
      const saved = storedQuote(base, quote);
      save(saved);
      setFailed(!saved || saved.fetchedAt !== fresh.fetchedAt);
    }).catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setUpdating(false); });
    return () => { active = false; };
  }, [base, quote, retry]);
  const refresh = () => setRetry(value => value + 1);
  const formatted = rate && `1 ${base} = ${rate.rate.toLocaleString(locale, {maximumSignificantDigits:6})} ${quote} · `
    + formatAppDate(new Date(rate.date), dateLocale, {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});
  const label = updating ? copy("Kur güncelleniyor…", "Updating rate…", "Po përditësohet kursi…")
    : formatted || copy("Kayıtlı kur yok", "No saved rate", "Nuk ka kurs të ruajtur");
  return { base, refresh, label, failed, updating };
}

function LanguageModel({country, onTool, busy, setBusy, online}: Pick<PackProps, 'country'|'onTool'|'busy'|'setBusy'> & {online:boolean}) {
  const {locale, copy} = useI18n();
  const model = useMemo(() => languagePair(country, locale, translationLanguageOptions()), [country, locale]);
  const [status, setStatus] = useState<TranslationStatus>();
  const [error, setError] = useState(false);
  const active = useRef(false);
  const installing = useRef(false);
  useEffect(() => {
    active.current = true;
    let valid = true;
    if (model) void translationStatus(model.source, model.target).then(value => {
      if (valid) setStatus(value);
    }).catch(() => { if (valid) setStatus('unsupported'); });
    return () => { active.current = false; valid = false; };
  }, [model]);

  async function install() {
    if (!model || busy || installing.current) return;
    setBusy(true); setError(false); installing.current = true;
    try {
      const state = await prepareTranslation(model.source, model.target, locale);
      if (active.current) { setStatus(state); setError(state !== 'installed'); }
    } catch { if (active.current) setError(true); }
    finally { installing.current = false; if (active.current) setBusy(false); }
  }
  if (!model || !status || status === 'unsupported') return null;
  return <>
    <button type="button" disabled={busy || (!online && status !== 'installed')} onClick={() => status === 'supported' ? void install() : onTool('translate', country)}>
      <Icon name="languages" size={19}/><span>{model.label}
        <small>{status === 'installed' ? copy("Çeviri paketi hazır", "Translation ready", "Përkthimi është gati")
          : copy("Dil paketini indir", "Download language pack", "Shkarko paketën e gjuhës")}</small>
      </span><Icon name={status === 'installed' ? 'check' : 'cloud'} size={18}/>
    </button>
    {error && <p role="alert">{copy("Dil paketi hazırlanamadı.", "Language pack unavailable.", "Paketa e gjuhës nuk është e disponueshme.")}</p>}
  </>;
}

export function TravelPackDownloads({country, plan, stops, onTool, busy, setBusy, regions}: PackProps) {
  const {copy, locale} = useI18n();
  const {points, area, wholeTrip} = useMemo(() => travelArea(
    stops.map(stop => stop.place), plan?.stops.map(stop => stop.place) ?? [],
  ), [stops, plan]);
  const rate = useReferenceRate(country);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [progress, setProgress] = useState<{bytes:number; files:number}>();
  const [problem, setProblem] = useState(false);
  const request = useRef<AbortController | null>(null);
  const targets = area ? points.filter(point => containsPoint(area.bounds, point)) : [];
  const saved = matchingPack(targets, regions || []);
  const limit = !saved && (regions?.length ?? 0) >= OPEN_MAP_MAX_PACKS;
  const needsMap = Boolean(area && !saved && regions && !limit);
  const size = (n: number) => n < 1_000_000 ? Math.ceil(n / 1000) + ' KB'
    : (n / 1_000_000).toLocaleString(locale, {maximumFractionDigits:2}) + ' MB';

  useEffect(() => {
    function reconnect() {
      setOnline(true);
      // No surprise mobile-data download. Only refresh the small public quote.
      rate.refresh();
    }
    const offline = () => { setOnline(false); request.current?.abort(); };
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', offline);
      request.current?.abort();
      request.current = null;
    };
  }, []);

  async function prepare() {
    if (busy || request.current || !online) return;
    if (rate.base) rate.refresh();
    if (!area || !needsMap) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setProblem(false); setProgress({bytes:0, files:0});
    let last = 0;
    try {
      // Only public open-map tiles. User stops stay in their owner-scoped
      // itinerary and never enter a device-wide region or a provider query.
      await downloadOpenMapRegion({
        center:area.center, radiusKm:area.radiusKm, name:copy("Seyahat haritası", "Trip map", "Harta e udhëtimit"), places:[],
        signal:controller.signal, onProgress(bytes, files) {
          if (request.current !== controller || controller.signal.aborted || performance.now() - last < 100) return;
          last = performance.now(); setProgress({bytes, files});
        },
      });
      // Wait for the same validation pass used by Plans. The committed pack
      // alone cannot report readiness if the device cannot reopen it.
      if (request.current === controller) await listOpenMapPacks();
    } catch {
      if (request.current === controller && !controller.signal.aborted) setProblem(true);
    } finally {
      if (request.current === controller) {
        request.current = null; setBusy(false); setProgress(undefined);
      }
    }
  }

  return <>
    {(area || !online) && <section className="pack-region" data-ready={saved ? true : undefined}>
      <strong><Icon name={saved ? 'check' : 'map'} size={18}/>{wholeTrip
        ? copy("Seyahat haritası", "Trip map", "Harta e udhëtimit")
        : copy("Günün haritası", "Day map", "Harta e ditës")}</strong>
      {area && <p>{copy("Harita kapsamı", "Map coverage", "Mbulimi i hartës")} · {saved ? points.filter(p => containsPoint(saved.bounds,p)).length : area.count}/{points.length} {copy("durak", "stops", "ndalesa")}
        {' · '}{saved ? size(saved.bytes) : area.radiusKm + ' km'}</p>}
      {area && !saved && !progress && <p>{regions === undefined ? copy("Kontrol ediliyor…", "Checking…", "Po kontrollohet…")
        : regions === null ? copy("İndirilenler okunamadı.", "Downloads could not be read.", "Shkarkimet nuk u lexuan.")
        : limit ? copy("3 bölge sınırına ulaştın.", "You have reached the 3-region limit.", "Ke arritur kufirin e 3 zonave.")
        : copy("Harita indirilmedi", "Map not downloaded", "Harta nuk është shkarkuar") + ' · ' + copy("En fazla", "Up to", "Deri në") + ' ' + size(OPEN_MAP_MAX_BYTES)}</p>}
      {!online && <small>{copy("Çevrimdışısın. Kayıtlarını açabilirsin.", "Offline. You can open saved items.", "Je pa internet. Mund të hapësh të ruajturat.")}</small>}
      {needsMap && online && !progress && <p>{copy("İndirilen bölgeyi bu cihazdaki tüm hesaplar görebilir.", "All accounts on this device can see the downloaded area.", "Të gjitha llogaritë në këtë pajisje mund ta shohin zonën e shkarkuar.")}</p>}
      {progress ? <>
        <p role="status">{copy("İndiriliyor…", "Downloading…", "Po shkarkohet…")} {size(progress.bytes)} · {progress.files} {copy("dosya", "files", "skedarë")}</p>
        <button type="button" className="secondary-wide" onClick={() => request.current?.abort()}>{copy("İptal", "Cancel", "Anulo")}</button>
      </> : needsMap && online && <button className="primary-wide" type="button" disabled={busy} onClick={() => void prepare()}>
        <Icon name="cloud" size={19}/>{copy("Haritayla birlikte hazırla", "Prepare with map", "Përgatite me hartë")}
      </button>}
      {problem && <p role="alert">{copy("Harita indirilemedi. Bağlantını ve boş alanı kontrol et.", "Map download failed. Check connection and storage.", "Harta nuk u shkarkua. Kontrollo lidhjen dhe hapësirën.")}</p>}
      {saved && <p role="status">{copy("Bölge haritası cihazında.", "This map is on your device.", "Kjo hartë është në pajisje.")}</p>}
    </section>}
    <div className="pack-tools">
      {country && <button type="button" disabled={busy} onClick={() => onTool('safety', country)}>
        <Icon name="shield" size={19}/><span>{copy("Acil durum bilgileri", "Emergency information", "Informacione emergjente")}</span><Icon name="chevron" size={16}/>
      </button>}
      <button type="button" disabled={busy} onClick={() => onTool('offline', country)}>
        <Icon name="map" size={19}/><span>{copy("İndirilen haritalar", "Downloaded maps", "Hartat e shkarkuara")}</span><Icon name="chevron" size={16}/>
      </button>
      {country && <LanguageModel country={country} onTool={onTool} busy={busy} setBusy={setBusy} online={online}/>}
      {rate.base && <button type="button" disabled={busy} onClick={() => onTool('money', country)}>
        <Icon name="wallet" size={19}/><span>{copy("Son kayıtlı kur", "Last saved rate", "Kursi i fundit i ruajtur")}<small>{rate.label}</small></span><Icon name="chevron" size={16}/>
      </button>}
      {rate.base && online && !needsMap && <button type="button" disabled={busy || rate.updating} onClick={rate.refresh}>
        <Icon name="refresh" size={19}/><span>{copy("Kuru güncelle", "Refresh rate", "Përditëso kursin")}</span>
      </button>}
      {rate.failed && <p role="status">{copy("Kur kaydı güncellenemedi.", "Could not update the saved rate.", "Kursi i ruajtur nuk u përditësua.")}</p>}
    </div>
  </>;
}
