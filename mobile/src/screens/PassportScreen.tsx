import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { COUNTRY_LIST } from "../data/countries";
import passportIndex from "../data/passport-index.json";
import { passportEntry, passportStayLabel, PASSPORTS, MFA_CHECKED, type EntryStatus } from "../../../lib/country-intelligence/passports";
import { CountryPicker } from "../components/CountryPicker";
import { normalizeSearchText } from "../lib/searchText";

// Harita geometrisi (~135 KB) ana pakete girmesin diye tembel yüklenir;
// ekran açılırken kısa bir yer tutucu görünür.
const PassportWorldMap = lazy(() => import("../components/PassportWorldMap").then((mod) => ({ default: mod.PassportWorldMap })));
const CountryGuideGallery = lazy(() => import("../components/CountryGallery").then(mod => ({ default: mod.CountryGuideGallery })));
const TravelPrep = lazy(() => import("../components/TravelPrep"));
import type { Country } from "../types";
import { Icon } from "../components/Icon";
import { CountryAdvisory, CountryRiskBadge } from "../components/CountryAdvisory";
import { useAdvisories } from "../lib/countryIntelligence";
import { CountryFlag } from "../components/CountryFlag";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { Sheet } from "../components/Sheet";
import { openExternal } from "../lib/native";
import { useI18n } from "../lib/i18n";
import { usePassportPreference } from "../hooks/usePassportPreference";
import { hasPassportPreference } from "../lib/passportPreference";
import { useActiveTripContext } from "../lib/activeTripContext";
import { useCurrentTime } from "../hooks/useCurrentTime";
import "./profile-passport-polish.css";
import "../components/passport-map-colors.css";
import "./passport-access.css";

const COUNTRY_BY_ALPHA3 = new Map(COUNTRY_LIST.map((country) => [country.alpha3, country]));
const INITIAL_ROW_COUNT = 40;

const filters: Array<{ id: "all" | EntryStatus; label: string }> = [
  { id: "all", label: "Tümü" },
  { id: "id_card", label: "Kimlikle" },
  { id: "free", label: "Vizesiz" },
  { id: "evisa", label: "e-Vize" },
  { id: "on_arrival", label: "Kapıda" },
  { id: "required", label: "Vize gerekli" },
  { id: "eta", label: "Seyahat izni" },
  { id: "restricted", label: "Kısıtlı giriş" },
  { id: "unknown", label: "Doğrulama gerekli" },
];

const ENTRY_LABELS: Record<EntryStatus, [string, string, string]> = {
  id_card: ["Kimlikle", "ID card", "Letërnjoftim"], free: ["Vizesiz", "Visa-free", "Pa vizë"], evisa: ["e-Vize", "e-Visa", "e-Vizë"], on_arrival: ["Kapıda vize", "Visa on arrival", "Vizë në mbërritje"], required: ["Vize gerekli", "Visa required", "Kërkohet vizë"], eta: ["Seyahat izni (ETA)", "Travel authorisation (ETA)", "Autorizim udhëtimi (ETA)"], restricted: ["Kısıtlı giriş", "Restricted entry", "Hyrje e kufizuar"], unknown: ["Doğrulama gerekli", "Verification needed", "Nevojitet verifikim"], domestic: ["Kendi ülken", "Your own country", "Shteti yt"],
};
const ENTRY_ORDER: Record<EntryStatus, number> = { domestic: 0, id_card: 1, free: 2, eta: 3, evisa: 4, on_arrival: 5, required: 6, restricted: 7, unknown: 8 };

// Doğrulanmış sınıfı olmayan ülke için veri UYDURULMAZ: "Bilinmiyor".

export function PassportScreen({ onOpenCountryNews, ownerId }: { onOpenCountryNews: (code: string) => void; ownerId?: string | null }) {
  const { copy, countryName, locale } = useI18n();
  const activeTrip = useActiveTripContext(ownerId);
  const [dateOverride, setDateOverride] = useState<string | null>(null);
  const travelDate = dateOverride ?? activeTrip?.startDate ?? '';
  const [prepOpen, setPrepOpen] = useState(false);
  const prepTitle = { tr: "Seyahat hazırlığı", en: "Travel preparation", sq: "Përgatitja për udhëtim", ro: "Pregătiri de călătorie" }[locale];
  const now = useCurrentTime();
  const referenceDate = travelDate || new Date(now).toISOString().slice(0, 10);
  const { country: passport, type: passportType, setPreference } = usePassportPreference(ownerId);
  const passportSelected = hasPassportPreference({ country: passport, type: passportType });
  const [draftCountry, setDraftCountry] = useState(passport);
  const [draftType, setDraftType] = useState(passportType);
  const [preferenceError, setPreferenceError] = useState<"save" | "clear" | null>(null);
  const [passportEditing, setPassportEditing] = useState(false);
  const overview = useRef<HTMLElement>(null);
  const nextFocus = useRef<"issuer" | "change" | null>(null);
  useEffect(() => {
    setDraftCountry(passport); setDraftType(passportType); setPreferenceError(null);
  }, [passport, passportType]);
  useEffect(() => {
    if (!nextFocus.current) return;
    const selector = nextFocus.current === "issuer" ? ".country-picker-trigger" : ".passport-compact-context button";
    nextFocus.current = null;
    overview.current?.querySelector<HTMLButtonElement>(selector)?.focus();
  }, [passportEditing, passportSelected]);
  // A search, an advisory response and a sheet toggle all share the same dated rules.
  const entries = useMemo(() => new Map(COUNTRY_LIST.map(({ alpha3 }) => [
    alpha3, passportEntry(passport, passportType, alpha2FromAlpha3(alpha3), referenceDate),
  ])), [passport, passportType, referenceDate]);
  const statusOf = useCallback((alpha3: string | null): EntryStatus => alpha3 ? entries.get(alpha3)?.status ?? "unknown" : "unknown", [entries]);
  const countries = useMemo(() => COUNTRY_LIST.map(country => {
    const name = countryName(country.alpha3, country.name);
    const search = (country.name + " " + name).toLocaleLowerCase(locale);
    return { country, name, code: alpha2FromAlpha3(country.alpha3), search, folded: normalizeSearchText(search) };
  }), [countryName, locale]);
  const names = useMemo(() => new Map(countries.map(({ country, name }) => [country.alpha3, name])), [countries]);
  const labelOf = (status: EntryStatus) => copy(...ENTRY_LABELS[status]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | EntryStatus>("all");
  const [selected, setSelected] = useState<Country | null>(null);
  const [advicePicking, setAdvicePicking] = useState(false);
  const [visibleCount, setVisibleCount] = useState(INITIAL_ROW_COUNT);
  // Wait for the first expansion, then keep zoom and position across toggles.
  const [mapVisited, setMapVisited] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const mapSummary = useRef<HTMLElement>(null);
  const firstAdded = useRef<number | null>(null);
  const term = query.trim().toLocaleLowerCase(locale);
  const matches = useMemo(() => {
    if (!term) return countries;
    // Preserve native spelling first. Folding "Francë" would also match "Franceze".
    const literal = countries.filter(row => row.search.includes(term));
    if (literal.length) return literal;
    const folded = normalizeSearchText(term);
    return folded ? countries.filter(row => row.folded.includes(folded)) : [];
  }, [countries, term]);
  const deferredMatches = useDeferredValue(matches);

  const sorted = useMemo(() => countries.filter(row => row.code !== passport).sort((a, b) => {
    const statusDiff = ENTRY_ORDER[statusOf(a.country.alpha3)] - ENTRY_ORDER[statusOf(b.country.alpha3)];
    return statusDiff || a.name.localeCompare(b.name, locale);
  }), [countries, locale, passport, statusOf]);
  const rows = useMemo(() => {
    const included = new Set(deferredMatches);
    return sorted.filter(row => included.has(row) && (filter === "all" || statusOf(row.country.alpha3) === filter));
  }, [deferredMatches, filter, sorted, statusOf]);
  const visibleRows = useMemo(() => rows.slice(0, visibleCount), [rows, visibleCount]);
  const adviceDestination = useMemo(() => {
    if (selected) return selected;
    if (!term) return activeTrip ? countries.find(row => row.code === activeTrip.countryCode)?.country : undefined;
    return matches.length === 1 ? matches[0].country : undefined;
  }, [selected, countries, matches, term, activeTrip]);
  const adviceOptions = useMemo(() => countries.filter(row => row.code).map(({code, name}) => ({code, name}))
    .sort((a, b) => a.name.localeCompare(b.name, locale)), [countries, locale]);
  // Issuers are a subset of destinations. Keep the existing translations and sort order.
  const passportOptions = useMemo(() => adviceOptions.filter(({ code }) => Object.hasOwn(PASSPORTS, code)), [adviceOptions]);
  const passportName = passportSelected ? passportOptions.find(option => option.code === passport)?.name || passport : copy("Pasaport seçilmedi", "Passport not selected", "Pasaporta nuk është zgjedhur");
  const risks = useAdvisories(visibleRows.map(row => row.code));
  const riskByCode = useMemo(() => new Map(risks.map(row => [row.code, row])), [risks]);

  useEffect(() => setVisibleCount(INITIAL_ROW_COUNT), [deferredMatches, filter, passport, passportType]);
  useEffect(() => {
    const index = firstAdded.current;
    if (index === null) return;
    firstAdded.current = null;
    const added = list.current?.children[index] as HTMLButtonElement | undefined;
    added?.focus({ preventScroll: true });
    added?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [visibleCount]);

  const highlightedAlpha3 = useMemo(() => new Set(rows.map(({country}) => country.alpha3)), [rows]);
  const isHighlighted = useCallback((alpha3: string | null) => {
    if (!alpha3 || !COUNTRY_BY_ALPHA3.has(alpha3)) return deferredMatches === countries && filter === "all";
    return highlightedAlpha3.has(alpha3);
  }, [deferredMatches, countries, filter, highlightedAlpha3]);

  const { counts, officialCount } = useMemo(() => {
    const counts: Record<EntryStatus, number> = { id_card: 0, free: 0, evisa: 0, on_arrival: 0, required: 0, unknown: 0, eta: 0, restricted: 0, domestic: 0 };
    let officialCount = 0;
    for (const entry of entries.values()) {
      counts[entry.status]++;
      if (entry.provenance === "official" && entry.status !== "domestic") officialCount++;
    }
    return { counts, officialCount };
  }, [entries]);

  const entry = selected ? entries.get(selected.alpha3) : null;
  const status = entry?.status || "unknown";
  const openCountry = (country: Country, opener?: HTMLElement | null) => {
    opener?.focus({ preventScroll: true });
    setSelected(country);
  };
  const closeCountry = () => setSelected(null);
  const editPassport = (editing: boolean) => {
    nextFocus.current = editing ? "issuer" : "change";
    setDraftCountry(passport); setDraftType(passportType); setPreferenceError(null);
    setPassportEditing(editing);
  };
  const choosePassport = (country: string, type: string) => {
    setDraftCountry(country); setDraftType(type); setPreferenceError(null);
    if (!hasPassportPreference({ country, type })) return;
    if (!setPreference(country, type)) { setPreferenceError("save"); return; }
    closeCountry(); setFilter("all"); setPassportEditing(false);
    if (typeof window !== 'undefined') window.requestAnimationFrame?.(() => document.getElementById('passport-country-search')?.focus({ preventScroll: true }));
  };
  const clearPassport = () => {
    if (!setPreference("", "")) { setPreferenceError("clear"); return; }
    nextFocus.current = "issuer";
    setDraftCountry(""); setDraftType(""); setPreferenceError(null);
    closeCountry(); setFilter("all"); setPassportEditing(false);
  };

  const resultIntent = Boolean(term) || filter !== 'all';
  const resultUnit = rows.length === 1 ? copy("Ülke", "Country", "Shtet").toLocaleLowerCase(locale) : copy("ülke", "countries");
  const countryResults = <>
      <div className="country-results-summary" role="status"><strong>{rows.length} {resultUnit}</strong><span>{copy("Listeden veya haritadan bir ülkeye dokun.", "Tap a country in the list or on the map.")}</span></div>

      <div className="country-list" ref={list} aria-busy={deferredMatches !== matches}>
        {visibleRows.map(({country, code, name}) => {
          const rowStatus = statusOf(country.alpha3);
          return (
            <button key={country.alpha3} className="country-row" onClick={event => openCountry(country, event?.currentTarget)}>
              <CountryFlag code={code} label={name} />
              <span><strong>{name}</strong><small>{country.alpha3}</small><CountryRiskBadge advisory={riskByCode.get(code)}/></span>
              <em className={`status-pill status-${rowStatus}`}>{labelOf(rowStatus)}</em>
              <Icon name="chevron" size={17} />
            </button>
          );
        })}
        {!rows.length && <div className="empty-state compact"><Icon name="search" /><strong>{copy("Sonuç bulunamadı", "No results")}</strong><span>{copy("Arama kelimesini veya filtreyi değiştir.", "Change the search or filter.")}</span></div>}
        {visibleRows.length < rows.length && <button className="country-load-more" onClick={() => {
          firstAdded.current = visibleRows.length;
          setVisibleCount(current => Math.min(rows.length, current + INITIAL_ROW_COUNT));
        }}>{copy("Daha fazla ülke göster", "Show more countries")} <span>{visibleRows.length}/{rows.length}</span></button>}
      </div>
  </>;

  return (
    <div className="screen passport-screen passport-polished">
      <header className="passport-page-heading"><span aria-hidden="true"><Icon name="passport" size={27}/></span><div><h1>{copy('Pasaport & Vize', 'Passport & Visa', 'Pasaportë & Vizë')}</h1><p>{copy('Pasaportunu seç, gideceğin ülkeyi ara.', 'Choose your passport, then search your destination.', 'Zgjidh pasaportën, pastaj kërko destinacionin.')}</p></div></header>

      <section ref={overview} className="passport-overview-card" aria-labelledby="passport-choice-heading">
      {passportSelected && !passportEditing ? <div className="passport-compact-context"><CountryFlag code={passport} label={passportName}/><div><h2 id="passport-choice-heading">{passportName}</h2><span>{passportType === 'ordinary' ? copy('Umuma mahsus', 'Ordinary', 'E zakonshme') : passportType === 'special' ? copy('Hususi', 'Special', 'Speciale') : passportType === 'service' ? copy('Hizmet', 'Service', 'Shërbimi') : copy('Diplomatik', 'Diplomatic', 'Diplomatike')}</span></div><button type="button" onClick={() => editPassport(true)}>{copy('Değiştir', 'Change', 'Ndrysho')}</button></div> : <>
      <div className="passport-identity"><div className="passport-book" aria-hidden="true"><span>LetsGo<span>2</span>Travel</span><Icon name="globe" size={36}/><i/><Icon name="passport" size={16}/></div><div><span className="passport-eyebrow">{copy("DÜNYAYA AÇILAN KAPIN", "YOUR GATEWAY TO THE WORLD", "PORTA JOTE DREJT BOTËS")}</span><h2 id="passport-choice-heading">{copy("Pasaportun", "Your passport")}</h2><p>{copy("Ülkelerin giriş koşullarını buna göre gösterelim.", "See entry guidance for your passport.")}</p></div></div>
      <div className="passport-selection">
        <CountryPicker value={draftCountry} options={passportOptions} label={copy("Pasaportu düzenleyen ülke", "Passport issuing country", "Shteti që lëshon pasaportën")} placeholder={copy("Ülke seç", "Choose country", "Zgjidh shtetin")} onChange={code => choosePassport(code, draftType)}/>
        <label>{copy("Pasaport türü", "Passport type", "Lloji i pasaportës")}<select value={draftType} onChange={event => choosePassport(draftCountry, event.target.value)}><option value="" disabled>{copy("Tür seç", "Choose type", "Zgjidh llojin")}</option><option value="ordinary">{copy("Umuma mahsus", "Ordinary", "E zakonshme")}</option><option value="special">{copy("Hususi", "Special", "Speciale")}</option><option value="service">{copy("Hizmet", "Service", "Shërbimi")}</option><option value="diplomatic">{copy("Diplomatik", "Diplomatic", "Diplomatike")}</option></select></label>
      </div>
      </>}
      {!passportSelected && <p className="info-box" role="status">{copy("Giriş koşullarını kişiselleştirmek için pasaport ülkesi ve türünü seç. Seçene kadar bir pasaport veya vizesiz giriş hakkı varsaymıyoruz.", "Choose your passport country and type for personalized entry guidance. Until then, we do not assume a passport or visa-free eligibility.", "Zgjidh shtetin dhe llojin e pasaportës për udhëzime hyrjeje. Deri atëherë nuk supozojmë pasaportë ose të drejtë hyrjeje pa vizë.")}</p>}
      {preferenceError && <p className="info-box error" role="alert">{passportSelected
        ? copy("Pasaport tercihin kaydedilemedi. Önceki seçimin hâlâ geçerli.", "Your passport choice could not be saved. Your previous choice is still in use.", "Zgjedhja e pasaportës nuk u ruajt. Po përdoret ende zgjedhja e mëparshme.")
        : copy("Seçimin kaydedilemedi. Cihaz depolamasını kontrol edip yeniden dene.", "Your choice could not be saved. Check device storage and try again.", "Zgjedhja nuk u ruajt. Kontrollo hapësirën e pajisjes dhe provo sërish.")}</p>}
      {(preferenceError || (passportSelected && passportEditing)) && <div className="passport-choice-actions">
        {preferenceError ? <button type="button" className="ci-text-button" onClick={preferenceError === "clear" ? clearPassport : () => choosePassport(draftCountry, draftType)}>{copy("Tekrar dene", "Retry", "Provo sërish")}</button>
          : <button type="button" className="ci-text-button" onClick={clearPassport}>{copy("Pasaport tercihimi kaldır", "Clear passport preference", "Hiq preferencën e pasaportës")}</button>}
        {passportSelected && <button type="button" className="ci-text-button" onClick={() => editPassport(false)}>{copy("Vazgeç", "Cancel", "Anulo")}</button>}
      </div>}
      <label className="passport-travel-date">{copy('Seyahat tarihin (isteğe bağlı)', 'Travel date (optional)', 'Data e udhëtimit (opsionale)')}<input type="date" value={travelDate} onChange={event => setDateOverride(event.target.value)} /></label>
      <details className="passport-overview-extra"><summary>{copy('Pasaport kapsamı ve kaynaklar', 'Passport coverage and sources', 'Mbulimi i pasaportës dhe burimet')}<Icon name="chevron" size={16}/></summary>
      <div className="passport-stats">
        <div><span className="passport-stat-icon"><Icon name="passport" size={19}/></span><strong>{passportSelected ? counts.free : '—'}</strong><span>{copy("Vizesiz*", "Visa-free*")}</span></div>
        <div><span className="passport-stat-icon"><Icon name="globe" size={19}/></span><strong>{passportSelected ? counts.evisa + counts.on_arrival : '—'}</strong><span>{copy("e-Vize / kapıda*", "e-Visa / arrival*")}</span></div>
        <div><span className="passport-stat-icon"><Icon name="check" size={19}/></span><strong>{passportSelected ? counts.id_card : '—'}</strong><span>{copy("Kimlikle*", "ID card*")}</span></div>
      </div>
      <p className="passport-data-note">{copy("Kısa turistik seyahatler · Koşullar ülke detayında", "Short tourist visits · See conditions in country details", "Vizita të shkurtra turistike · Kushtet në hollësitë e shtetit")}</p>
      <details className="passport-coverage"><summary><span>{copy("Kaynak ve kapsam", "Sources and coverage", "Burimet dhe mbulimi")} · {officialCount} {copy("resmî kayıt", "official entries", "të dhëna zyrtare")}</span><Icon name="chevron" size={16}/></summary><p>{copy("Resmî kaynaklarla kontrol edilen eşleşmelerin tarihi", "Officially reviewed pairs checked on", "Kontrolli i të dhënave zyrtare")}: {MFA_CHECKED}. {copy("Diğer umuma mahsus pasaport kayıtları tarihli keşif verisidir", "Other ordinary-passport entries are dated discovery data", "Të dhënat e tjera të pasaportave të zakonshme janë orientuese")}: {passportIndex.asOf}.</p><p>{copy("Hususi, hizmet ve diplomatik türler birbirine kopyalanmaz. Resmî kaydı bulunmayan eşleşmeler için doğrulama gerekir; ETA, vize ve giriş kısıtlamaları ayrı gösterilir.", "Special, service and diplomatic rules are separate. Unreviewed pairs need verification; ETA, visas and entry restrictions are shown separately.", "Rregullat e pasaportave speciale, të shërbimit dhe diplomatike janë të ndara. Rastet pa të dhëna kërkojnë verifikim; ETA, vizat dhe kufizimet shfaqen veçmas.")}</p><button className="ci-text-button" onClick={() => void openExternal(passportIndex.source)}>{copy("Keşif veri kaynağı", "Discovery data source", "Burimi i të dhënave orientuese")}</button></details>
      </details>
      {passportSelected && passport !== "TR" && passportType !== "ordinary" && <p className="info-box">{copy("Bu ülkenin seçtiğin pasaport türü için doğrulanmış kapsamımız henüz yok. Umuma mahsus kurallarını bu türe uygulamıyoruz; konsolosluktan kontrol et.", "Reviewed coverage is not yet available for this country's selected passport type. Ordinary rules do not apply automatically; check with the consulate.", "Nuk kemi ende të dhëna të verifikuara për këtë lloj pasaporte. Rregullat e pasaportës së zakonshme nuk zbatohen automatikisht; kontakto konsullatën.")}</p>}

      </section>

      <button type="button" className="secondary-wide" aria-haspopup="dialog" onClick={() => setPrepOpen(true)}>
        <Icon name="calendar" size={18}/>{prepTitle}<Icon name="chevron" size={15}/>
      </button>
      {prepOpen && <Sheet title={prepTitle} size="large" open onClose={() => setPrepOpen(false)}>
        <Suspense fallback={<p role="status">{prepTitle}…</p>}>
          <TravelPrep key={JSON.stringify([ownerId, activeTrip?.tripId])} travelDate={travelDate}
            trip={ownerId && activeTrip ? {owner:ownerId,trip:activeTrip.tripId,title:activeTrip.title} : undefined}/>
        </Suspense>
      </Sheet>}

      <section className="passport-discovery" aria-labelledby="passport-discovery-heading">
      <div className="passport-section-heading"><div><h2 id="passport-discovery-heading">{copy("Nereye gitmek istersin?", "Where would you like to go?")}</h2></div></div>
      <label className="sr-only" htmlFor="passport-country-search">{copy("Ülke ara", "Search country")}</label>
      <div className="search-input"><Icon name="search" size={18} /><input id="passport-country-search" type="search" value={query} enterKeyHint="search"
        onFocus={event => event.currentTarget.scrollIntoView({ block: "nearest", behavior: "instant" })}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing || deferredMatches !== matches || !rows.length) return;
          event.preventDefault();
          const first = list.current?.querySelector<HTMLButtonElement>(".country-row");
          first?.focus({ preventScroll: true });
          first?.scrollIntoView({ block: "nearest", behavior: "instant" });
        }}
        onChange={(event) => setQuery(event.target.value)} placeholder={copy("Ülke ara", "Search country")} /></div>
      <div className="chip-scroll passport-filters" role="group" aria-label={copy("Giriş durumuna göre filtrele", "Filter by entry status")}>
        {filters.map((item) => <button type="button" key={item.id} className={filter === item.id ? "active" : ""} aria-pressed={filter === item.id} onClick={event => {
          setFilter(item.id);
          event?.currentTarget?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "instant" });
        }}>{item.id === "all" ? copy("Tümü", "All", "Të gjitha") : labelOf(item.id)}</button>)}
      </div>
      {resultIntent && countryResults}
      <details className="passport-map-disclosure" onToggle={event => {
        if (!event.currentTarget.open) return;
        setMapVisited(true);
        mapSummary.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
      }}><summary ref={mapSummary}><Icon name="map" size={19}/><span>{copy('Haritada keşfet', 'Explore on the map', 'Eksploro në hartë')}</span><Icon name="chevron" size={16}/></summary>
      <p id="passport-map-help" className="passport-map-help">{passportName} · {copy("*Tarihli ön bilgi · Bayraklar yakınlaştırınca görünür.", "*Dated guidance · Zoom to reveal flags.")}</p>

      {/* Etkileşimli dünya haritası: arama/filtre ile senkron; ülkeye
          dokununca liste ile AYNI detay sayfası açılır. Eşleşmeyen
          ülkeler için veri uydurulmaz; "Bilinmiyor" gösterilir. */}
      {mapVisited && <Suspense fallback={<div className="passport-map passport-map-loading" aria-label={copy("Harita yükleniyor", "Map loading")} />}>
        <PassportWorldMap
          statusFor={statusOf}
          isHighlighted={isHighlighted}
          selectedAlpha3={selected?.alpha3 || null}
          onSelectCountry={(alpha3) => {
            const country = COUNTRY_BY_ALPHA3.get(alpha3);
            if (country) openCountry(country, mapSummary.current);
          }}
        />
      </Suspense>}
      <div className="passport-map-legend" role="list" aria-label={copy("Harita renk açıklaması", "Map colour legend")}>
        {(["id_card", "free", "eta", "evisa", "on_arrival", "required", "restricted"] as const).map((status) => (
          <span key={status} role="listitem" className={`legend-chip legend-${status}`}>{labelOf(status)}</span>
        ))}
        <span role="listitem" className="legend-chip legend-unknown">{copy("Bilinmiyor", "Unknown")}</span>
      </div>

      </details>

      <button type="button" className="ci-link-row passport-advice-link" onClick={event => {
        if (adviceDestination) onOpenCountryNews(alpha2FromAlpha3(adviceDestination.alpha3));
        else { event?.currentTarget?.focus({ preventScroll: true }); setAdvicePicking(true); }
      }}><Icon name="alert" size={19}/><span><strong>{adviceDestination ? `${names.get(adviceDestination.alpha3) || adviceDestination.name} · ` : ""}{copy("Seyahat uyarıları ve ülke gündemi", "Travel advice and country updates")}</strong><small>{adviceDestination ? copy("Seçtiğin ülkenin güncel uyarılarını aç.", "Open current advice for your destination.", "Hap këshillat aktuale për destinacionin.") : copy("Gideceğin ülkeyi seçerek uyarıları incele.", "Choose your destination to check travel advice.", "Zgjidh destinacionin për këshillat e udhëtimit.")}</small></span><Icon name="chevron" size={17}/></button>

      {!term && filter === "all" && <section className="passport-picks" aria-label={copy("Ülke kısayolları", "Country shortcuts")}>
        <div className="editorial-heading"><h2>{copy("Ülkeleri keşfet", "Explore countries")}</h2></div>
        <div>{["SRB", "MNE", "ARE", "JPN", "USA"].map(code => {
          const country = COUNTRY_BY_ALPHA3.get(code);
          if (!country) return null;
          const entry = statusOf(code);
          const name = names.get(code) || country.name;
          return <button type="button" key={code} onClick={event => openCountry(country, event?.currentTarget)}><CountryFlag code={alpha2FromAlpha3(code)} label={name} /><strong>{name}</strong><small className={`entry-${entry}`}>{labelOf(entry)}</small></button>;
        })}</div>
      </section>}

      {!resultIntent && countryResults}
      </section>

      <Sheet open={Boolean(selected)} title={selected ? names.get(selected.alpha3) || selected.name : copy("Ülke", "Country")} onClose={closeCountry}>
        {selected && <div className="country-detail">
          <div className={`detail-status status-${status}`}><Icon name={status === "required" ? "lock" : "passport"} size={25} /><div><small>{passportName}{passportSelected && <> · {passportType === "ordinary" ? copy("Umuma mahsus", "Ordinary", "E zakonshme") : passportType === "special" ? copy("Hususi", "Special", "Speciale") : passportType === "service" ? copy("Hizmet", "Service", "Shërbimi") : copy("Diplomatik", "Diplomatic", "Diplomatike")}</>}</small><strong>{labelOf(status)}</strong></div></div>
          <p className={`passport-source-badge source-${entry?.provenance}`}>{entry?.provenance === "official" ? copy("Resmî kaynak kontrol edildi", "Official source reviewed", "Burimi zyrtar u kontrollua") : entry?.provenance === "dated-index" ? copy("Tarihli ön bilgi · Resmî teyit gerekli", "Dated guidance · Official confirmation needed", "Të dhëna orientuese · Duhet konfirmim zyrtar") : copy("Bu eşleşme doğrulanmadı", "This pair has not been verified", "Ky kombinim nuk është verifikuar")}</p>
          <div className="info-box"><Icon name="alert" size={20}/><p>{entry ? copy(...entry.note) : ""}</p></div>
          <CountryAdvisory code={alpha2FromAlpha3(selected.alpha3)} onOpenNews={code => { closeCountry(); onOpenCountryNews(code); }}/>
          <Suspense fallback={null}>
            <CountryGuideGallery code={alpha2FromAlpha3(selected.alpha3)} country={names.get(selected.alpha3) || selected.name}/>
          </Suspense>
          <div className="detail-list">
            <div><span>{copy("Ülke kodu", "Country code")}</span><strong>{selected.alpha3}</strong></div>
            <div><span>{copy("Giriş sınıfı", "Entry category")}</span><strong>{labelOf(status)}</strong></div>
            <div><span>{copy("Kalış sınırı", "Stay limit", "Kufiri i qëndrimit")}</span><strong>{passportStayLabel(entry?.stay || null, locale !== "tr")}</strong></div>
            <div><span>{copy("Son veri kontrolü", "Last checked")}</span><strong>{entry?.checkedAt || copy("Resmî kaynaktan doğrula", "Verify officially")}</strong></div>
          </div>
          <button className="primary-wide" onClick={() => void openExternal(entry?.provenance === "official" ? entry.sourceUrl : "https://www.iatatravelcentre.com/")}><Icon name="external" size={18} /> {copy("Güncel giriş koşullarını doğrula", "Verify current entry requirements")}</button>
          <p className="legal-note">{copy("Koşullar değişebilir. Bilet almadan önce havayolu, konsolosluk ve Dışişleri Bakanlığı bilgisini birlikte doğrula.", "Rules can change. Cross-check the airline, consulate and Ministry information before booking.")}</p>
        </div>}
      </Sheet>
      <Sheet open={advicePicking} title={copy("Seyahat uyarıları", "Travel advice", "Këshilla udhëtimi")} onClose={() => setAdvicePicking(false)}>
        <CountryPicker value="" options={adviceOptions} label={copy("Gideceğin ülke", "Destination country", "Shteti i destinacionit")} placeholder={copy("Ülke seç", "Choose a country", "Zgjidh shtetin")} onChange={code => { setAdvicePicking(false); onOpenCountryNews(code); }}/>
      </Sheet>
    </div>
  );
}
