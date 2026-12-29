import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OPEN_MAP_MAX_BYTES, OPEN_MAP_MAX_PACKS } from '../../../lib/maps/open-map-resources';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import type { JourneyStop, MapJourney } from '../lib/mapJourney';
import { moneyCurrencyForCountry, readMoneyPair } from '../lib/moneyPreferences';
import { languagePair, prepareTranslation, translationLanguageOptions, translationStatus, type TranslationStatus } from '../lib/offlineTranslation';
import { downloadOpenMapRegion, listOpenMapPacks, type OpenMapDownload } from '../lib/openMapOffline';
import { loadQuote, storedQuote } from '../lib/travelAssistant';
import { travelPackCoverage } from '../lib/travelPack';
import { Icon } from './Icon';
import './travel-pack-downloads.css';

export type PackTool = (tool: 'offline' | 'safety' | 'translate' | 'money', country?: string) => void;
type PackProps = {
  country: string; plan?: MapJourney; stops: JourneyStop[]; onTool: PackTool;
  regions: OpenMapDownload[] | null | undefined;
  busy: boolean; setBusy: (value: boolean) => void;
};

function useReferenceRate(country: string) {
  const {locale, dateLocale, copy} = useI18n();
  const base = moneyCurrencyForCountry(country);
  // The destination is keyed by the parent. Do not re-read preferences on
  // every tile update or change the currency label of a previously saved rate.
  const [preferred] = useState(() => readMoneyPair()?.quote);
  const quote = preferred && preferred !== base ? preferred : base === 'TRY' ? 'EUR' : 'TRY';
  const [rate, save] = useState(() => base ? storedQuote(base, quote) : null);
  const [retry, setRetry] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!base) return;
    const resume = () => { if (!document.hidden) save(storedQuote(base, quote)); };
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [base, quote]);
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
  const refresh = useCallback(() => setRetry(value => value + 1), []);
  const formatted = useMemo(() => rate && `1 ${base} = ${rate.rate.toLocaleString(locale, {maximumSignificantDigits:6})} ${quote} · `
    + formatAppDate(new Date(rate.date), dateLocale, {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'}),
    [base, quote, rate, locale, dateLocale]);
  const label = formatted || (updating ? copy("Kur güncelleniyor…", "Updating rate…", "Po përditësohet kursi…")
    : copy("Kayıtlı kur yok", "No saved rate", "Nuk ka kurs të ruajtur"));
  return { base, refresh, label, failed: failed && !updating, updating };
}

function LanguageModel({country, onTool, busy, setBusy, online}: Pick<PackProps, 'country'|'onTool'|'busy'|'setBusy'> & {online:boolean}) {
  const {locale, copy} = useI18n();
  const model = useMemo(() => languagePair(country, locale, translationLanguageOptions()), [country, locale]);
  // Changing the UI language can change the source language without a
  // destination change. Never show the old pair's readiness for the new pair.
  const [result, setResult] = useState<{model: typeof model; status: TranslationStatus | 'failed'; error?: boolean}>();
  const [retry, setRetry] = useState(0);
  const status = result?.model === model ? result?.status : undefined;
  const [pendingModel, setPending] = useState<typeof model>();
  const pending = Boolean(model && pendingModel === model);
  const current = useRef<typeof model | null>(null);
  const installing = useRef(false);
  useEffect(() => {
    current.current = model;
    let revision = 0;
    const check = () => {
      if (!model) return;
      const id = ++revision;
      setResult(undefined);
      void translationStatus(model.source, model.target).then(value => {
        if (id === revision) setResult({model, status: value});
      }).catch(() => { if (id === revision) setResult({model, status:'failed', error:true}); });
    };
    const resume = () => { if (!document.hidden && !installing.current) check(); };
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    check();
    return () => {
      current.current = null;
      revision++;
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [model, retry]);

  async function install() {
    if (!model || status !== 'supported' || !online || busy || installing.current) return;
    installing.current = true;
    setBusy(true);
    setPending(model);
    try {
      const state = await prepareTranslation(model.source, model.target, locale);
      if (current.current === model) setResult({model, status: state === 'unsupported' ? 'failed' : state, error:state !== 'installed'});
    } catch {
      if (current.current === model) setResult({model, status, error:true});
    } finally {
      installing.current = false;
      if (current.current !== null) { setPending(undefined); setBusy(false); }
    }
  }
  if (!model || status === 'unsupported') return null;
  const ready = status === 'installed';
  const checkFailed = status === 'failed';
  const waiting = !status || pending;
  const download = copy("Dil paketini indir", "Download language pack", "Shkarko paketën e gjuhës");
  const label = !status ? copy("Kontrol ediliyor…", "Checking…", "Po kontrollohet…")
    : pending ? copy("İndiriliyor…", "Downloading…", "Po shkarkohet…")
    : checkFailed ? copy("Tekrar kontrol et", "Check again", "Kontrollo përsëri")
    : ready ? copy("Çeviri paketi hazır", "Translation ready", "Përkthimi është gati") : download;
  return <>
    <button type="button" className="pack-language" disabled={!pending && (busy || !status || (!online && !ready && !checkFailed))}
      aria-busy={waiting} aria-disabled={pending || undefined}
      onClick={() => {
        if (waiting || busy) return;
        if (checkFailed) setRetry(value => value + 1);
        else if (ready) onTool('translate', country);
        else void install();
      }}>
      <Icon name="languages" size={19}/><span>{model.label}
        <small className="pack-line" data-room={download} role="status"><span>{label}</span></small>
      </span><Icon name={waiting || checkFailed ? 'refresh' : ready ? 'check' : 'cloud'} size={18}/>
    </button>
    {!waiting && result?.error && <p role="alert">{copy("Dil paketi hazırlanamadı.", "Language pack unavailable.", "Paketa e gjuhës nuk është e disponueshme.")}</p>}
  </>;
}

export function TravelPackDownloads({country, plan, stops, onTool, busy, setBusy, regions}: PackProps) {
  const {copy, locale} = useI18n();
  const {total, covered, area, wholeTrip, saved, bytes} = useMemo(() => travelPackCoverage(
    stops.map(stop => stop.place), plan?.stops.map(stop => stop.place) ?? [], regions,
  ), [stops, plan, regions]);
  const rate = useReferenceRate(country);
  const { refresh } = rate;
  const [online, setOnline] = useState(() => navigator.onLine);
  const [progress, setProgress] = useState<{bytes:number; files:number}>();
  const [problem, setProblem] = useState(false);
  const request = useRef<AbortController | null>(null);
  const limit = !saved && (regions?.length ?? 0) >= OPEN_MAP_MAX_PACKS;
  const checkingMap = Boolean(area && regions === undefined);
  const needsMap = Boolean(area && !saved && regions && !limit);
  const size = (n: number) => n < 1_000_000 ? Math.ceil(n / 1000) + ' KB'
    : (n / 1_000_000).toLocaleString(locale, {maximumFractionDigits:2}) + ' MB';
  const unavailable = (covered ? copy("Ek harita", "Additional map", "Hartë shtesë")
    : copy("Harita indirilmedi", "Map not downloaded", "Harta nuk është shkarkuar")) + ' · '
    + copy("En fazla", "Up to", "Deri në") + ' ' + size(OPEN_MAP_MAX_BYTES);
  const prepareLabel = copy("Haritayla birlikte hazırla", "Prepare with map", "Përgatite me hartë");
  const downloads = copy("İndirilen haritalar", "Downloaded maps", "Hartat e shkarkuara");

  useEffect(() => {
    // A suspended WebView can miss online/offline events. Reconcile on
    // return without restarting a cancelled map or language download.
    let connected = navigator.onLine;
    setOnline(connected);
    function update(next: boolean) {
      if (connected === next) return;
      connected = next;
      setOnline(next);
      // No surprise mobile-data download. Only refresh the small public quote.
      if (next) refresh();
      else request.current?.abort();
    }
    const reconnect = () => update(true);
    const offline = () => update(false);
    const resume = () => { if (!document.hidden) update(navigator.onLine); };
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', offline);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', offline);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
      request.current?.abort();
      request.current = null;
    };
  }, [refresh]);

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
      const written = await downloadOpenMapRegion({
        center:area.center, radiusKm:area.radiusKm, name:copy("Seyahat haritası", "Trip map", "Harta e udhëtimit"), places:[],
        signal:controller.signal, onProgress(bytes, files) {
          if (request.current !== controller || controller.signal.aborted || performance.now() - last < 100) return;
          last = performance.now(); setProgress({bytes, files});
        },
      });
      // Wait for the same validation pass used by Plans. The committed pack
      // alone cannot report readiness if the device cannot reopen it.
      if (request.current === controller && !controller.signal.aborted) {
        const available = await listOpenMapPacks();
        if (!available.some(map => map.id === written.id && map.createdAt === written.createdAt)) throw new Error('map_unavailable');
      }
    } catch {
      if (request.current === controller && !controller.signal.aborted) setProblem(true);
    } finally {
      if (request.current === controller) {
        request.current = null; setBusy(false); setProgress(undefined);
      }
    }
  }

  return <>
    {(total > 0 || !online) && <section className="pack-region" data-ready={saved ? true : undefined}>
      {total > 0 && <strong><Icon name={saved ? 'check' : 'map'} size={18}/>{wholeTrip
        ? copy("Seyahat haritası", "Trip map", "Harta e udhëtimit")
        : copy("Günün haritası", "Day map", "Harta e ditës")}</strong>}
      {total > 0 && regions && <p>{copy("Harita kapsamı", "Map coverage", "Mbulimi i hartës")} · {covered}/{total} {copy("durak", "stops", "ndalesa")}
        {covered > 0 && <> · <span className="pack-measure">{size(bytes)}</span></>}</p>}
      {online && needsMap && area && <p>{copy("Bu indirmeyle", "After download", "Pas shkarkimit")} · {covered+area.count}/{total} {copy("durak", "stops", "ndalesa")}
        {' · '}<span className="pack-measure">{area.radiusKm} km</span></p>}
      {total > 0 && <p className="pack-line" data-room={unavailable}><span>{saved
        ? <span role="status">{copy("Bölge haritası cihazında.", "This map is on your device.", "Kjo hartë është në pajisje.")}</span>
        : progress ? <>
        <span role="status">{copy("İndiriliyor…", "Downloading…", "Po shkarkohet…")}</span> {size(progress.bytes)} · {progress.files} {copy("dosya", "files", "skedarë")}
      </> : regions === undefined ? copy("Kontrol ediliyor…", "Checking…", "Po kontrollohet…")
        : regions === null ? copy("İndirilenler okunamadı.", "Downloads could not be read.", "Shkarkimet nuk u lexuan.")
        : !area ? copy("Harita kullanılamıyor. Aşağıdaki listeyi kullan.", "Map unavailable. Use the list below.", "Harta nuk është e disponueshme. Përdor listën më poshtë.")
        : limit ? copy("3 bölge sınırına ulaştın.", "You have reached the 3-region limit.", "Ke arritur kufirin e 3 zonave.")
        : unavailable}</span></p>}
      {!online && <small>{copy("Çevrimdışısın. Kayıtlarını açabilirsin.", "Offline. You can open saved items.", "Je pa internet. Mund të hapësh të ruajturat.")}</small>}
      {(saved || (online && (checkingMap || needsMap))) && <p>{copy("İndirilen bölgeyi bu cihazdaki tüm hesaplar görebilir.", "All accounts on this device can see the downloaded area.", "Të gjitha llogaritë në këtë pajisje mund ta shohin zonën e shkarkuar.")}</p>}
      {progress ? <button type="button" className="primary-wide pack-cancel" onClick={() => request.current?.abort()}>
        <span className="pack-line" data-room={prepareLabel}><span>
          <Icon name="refresh" size={19}/>{copy("İptal", "Cancel", "Anulo")}
        </span></span>
      </button> : saved ? <button className="primary-wide" type="button" disabled={busy} onClick={() => onTool('offline', country)}>
        <span className="pack-line" data-room={prepareLabel}><span>
          <Icon name="map" size={19}/>{downloads}
        </span></span>
      </button> : online && (checkingMap || needsMap) && <button className="primary-wide" type="button" disabled={busy || checkingMap} aria-busy={checkingMap} onClick={() => void prepare()}>
        <Icon name={checkingMap ? 'refresh' : 'cloud'} size={19}/><span>{prepareLabel}</span>
      </button>}
      {problem && !saved && <p role="alert">{copy("Harita indirilemedi. Bağlantını ve boş alanı kontrol et.", "Map download failed. Check connection and storage.", "Harta nuk u shkarkua. Kontrollo lidhjen dhe hapësirën.")}</p>}
    </section>}
    <div className="pack-tools">
      {country && <button type="button" disabled={busy} onClick={() => onTool('safety', country)}>
        <Icon name="shield" size={19}/><span>{copy("Acil durum bilgileri", "Emergency information", "Informacione emergjente")}</span><Icon name="chevron" size={16}/>
      </button>}
      {!saved && <button type="button" disabled={busy} onClick={() => onTool('offline', country)}>
        <Icon name="map" size={19}/><span>{downloads}</span><Icon name="chevron" size={16}/>
      </button>}
      {country && <LanguageModel country={country} onTool={onTool} busy={busy} setBusy={setBusy} online={online}/>}
      {rate.base && <button type="button" className="pack-rate" aria-busy={rate.updating} disabled={busy} onClick={() => onTool('money', country)}>
        <Icon name="wallet" size={19}/><span>{copy("Son kayıtlı kur", "Last saved rate", "Kursi i fundit i ruajtur")}<small>{rate.label}</small></span><Icon name={rate.updating ? 'refresh' : 'chevron'} size={16}/>
      </button>}
      {rate.base && online && !checkingMap && !needsMap && <button type="button" disabled={busy || rate.updating} onClick={rate.refresh}>
        <Icon name="refresh" size={19}/><span>{copy("Kuru güncelle", "Refresh rate", "Përditëso kursin")}</span>
      </button>}
      {rate.failed && <p role="status">{copy("Kur kaydı güncellenemedi.", "Could not update the saved rate.", "Kursi i ruajtur nuk u përditësua.")}</p>}
    </div>
  </>;
}
