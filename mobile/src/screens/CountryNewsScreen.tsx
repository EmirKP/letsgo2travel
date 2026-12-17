import { appRegionName, createAppDateFormatter, formatAppDate } from "../lib/localeFormatting";
import { type Ref, useEffect, useMemo, useRef, useState } from "react";
import { PageHero } from "../components/PageHero";
import { CountryPicker } from "../components/CountryPicker";
import { AdvisoryCard } from "../components/CountryAdvisory";
import { Icon } from "../components/Icon";
import { useI18n } from "../lib/i18n";
import { openExternal } from "../lib/native";
import { useCountryData, type CountryBrief, type NewsItem } from "../lib/countryIntelligence";
import { ISO_COUNTRIES } from "../../../lib/countries/isoSource";
import { prominentAdvisory } from "../../../lib/country-intelligence/advisory-reports";
import "./country-news-motion.css";

const IMPACT: Record<NewsItem["topic"], [string, string]> = {
  elections: ["Seçim veya sandık haberleri ulaşımı ve kalabalıkları etkileyebilir. Haberdeki olay tarihini ve ziyaret edeceğin şehri kontrol et; haberin görünmesi bugün seçim olduğu anlamına gelmez.", "Election coverage may affect crowds and transport. Check the event date and city; a headline does not establish that voting is happening today."],
  transport: ["Uçuş, grev veya ulaşım değişikliği rotanı etkileyebilir. Biletinin durumunu doğrudan havayolu ya da işletmeciden kontrol et.", "Flight, strike or transport changes may affect your route. Confirm your own booking directly with the airline or operator."],
  weather: ["Hava ve afet haberleri bölgesel olabilir. Konaklayacağın yerin uyarılarını ve ulaşımın çalışıp çalışmadığını kontrol et.", "Weather and disaster reports can be regional. Check alerts at your destination and whether your transport is operating."],
  security: ["Haberin geçtiği bölge ile kendi rotanı karşılaştır. Seyahat kararında yukarıdaki resmî uyarıyı ve güncel konsolosluk duyurularını birlikte değerlendir.", "Compare the affected area with your itinerary. Read the official advice above together with current consular announcements."],
  general: ["Haberdeki yer ve olay tarihini kontrol et. Başlık tek başına bütün ülkenin durumunu veya hizmetlerin açık olduğunu göstermez.", "Check the location and event date. A headline alone cannot describe the whole country or confirm services are open."],
};

function impactFor(item: NewsItem): [string, string] {
  if (/airspace.{0,35}(clos|shut)|hava sahası.{0,30}kapat/iu.test(item.title)) return ["Başlık hava sahası kapanmasına ilişkin. Uçuş numaranı havayolunda kontrol et; aktarma ülkesindeki değişiklikler de seni etkileyebilir. Bu yorum kapanmanın halen sürdüğünü doğrulamaz.", "The headline concerns an airspace closure. Check your flight number with the airline, including transit-country changes. This note does not verify that the closure is still in effect."];
  if (/strike|grev/iu.test(item.title)) return ["Haberde grev geçiyor. İşletmeci, hat ve grev gününü kendi biletinle eşleştir; bütün şehirde ulaşım durduğunu varsayma.", "The report mentions a strike. Match the operator, route and strike date against your ticket; do not assume all city transport has stopped."];
  if (/wildfire|yangın/iu.test(item.title)) return ["Başlık yangınla ilgili. Otelinin, yürüyüş parkurunun ve yolunun etkilenen alanda olup olmadığını yerel acil durum kaynağından doğrula.", "The headline concerns a fire. Use local emergency sources to check whether your hotel, trail or road is in the affected area."];
  if (/flood|sel baskını|flooding/iu.test(item.title)) return ["Başlık su baskınına işaret ediyor. Yol ve toplu taşıma duyurularını kontrol et; kapalı veya su altında kalan güzergâhları kullanma.", "The headline concerns flooding. Check road and public transport notices; do not use closed or flooded routes."];
  if (/protest|demonstration|gösteri/iu.test(item.title)) return ["Haberde gösteri veya protesto geçiyor. Adres ve zamanı kontrol ederek yoğun alanların çevresinden alternatif rota planla; ülkenin tamamı için hüküm çıkarma.", "The report mentions a demonstration. Check its location and time and plan an alternative route around busy areas; do not extrapolate to the whole country."];
  return IMPACT[item.topic];
}

type NewsFilter = "all" | "security" | "transport" | "weather" | "calendar";

// Keep typing local to the headlines. Calendar and advisory sections stay put.
function Headlines({ data, filter, onReload, titleRef, reloadRef }: {
  data: CountryBrief | null;
  filter: NewsFilter;
  onReload: () => void;
  titleRef: Ref<HTMLHeadingElement>;
  reloadRef: Ref<HTMLButtonElement>;
}) {
  const { copy, locale } = useI18n();
  const [search, setSearch] = useState("");
  const items = filter === "calendar" ? null : data?.news;
  const entries = useMemo(() => {
    if (!items?.length) return [];
    const formatDate = createAppDateFormatter(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    const date = (value: string) => formatDate(new Date(value.length === 10 ? `${value}T12:00:00Z` : value));
    return items.map(item => ({
      topic: item.topic,
      terms: `${item.title} ${item.publisher}`.toLocaleLowerCase(locale),
      card: <article className="ci-news-card" key={item.url}>
        <span className="ci-eyebrow">{item.publisher} · {item.publishedAt ? copy("Yayın", "Published") : copy("Bulundu", "Found")}: {date(item.publishedAt || item.firstSeenAt)}</span>
        <h3 tabIndex={-1}><button type="button" onClick={() => void openExternal(item.url)}>{item.title}<Icon name="external" size={15}/></button></h3>
        <div className="ci-impact"><strong>{copy("Seyahatine etkisi · Otomatik yorum", "Travel impact · Automated note")}</strong><p>{copy(...impactFor(item))}</p></div>
      </article>,
    }));
  }, [items, locale, copy]);

  if (!data || filter === "calendar") return null;
  const query = search.trim().toLocaleLowerCase(locale);
  const news = entries.filter(item => (filter === "all" || filter === item.topic) && item.terms.includes(query));
  return <section className="ci-section"><h2 ref={titleRef} tabIndex={-1}>{copy("Son haberler", "Recent news")}</h2><details className="ci-source-disclosure"><summary>{copy("Haber kaynakları ve tarihler", "News sources and dates")}</summary><p className="ci-muted">{copy("GDELT, Anadolu Ajansı ve BBC kaynaklarından son 7 gün. Yayın tarihi varsa ayrı gösterilir; haber tarihi olayın gerçekleştiği tarih değildir. Başlıklar özgün dilindedir.", "The last 7 days from GDELT, Anadolu Agency and BBC. Publication dates are shown when supplied; a news date is not the event date. Headlines retain their original language.")}</p></details>
    <label className="ci-news-search">{copy("Haberlerde ara", "Search headlines")}<input type="search" maxLength={80} value={search} onChange={e => setSearch(e.target.value)} placeholder={copy("Başlık veya kaynak", "Headline or publisher")}/></label>
    {news.map(item => item.card)}
    {!news.length && <div className="ci-empty" role="status">{data.newsState === "ok" ? copy("Bu filtre için güncel haber bulunamadı.", "No recent headlines match this filter.") : <>
      <p>{copy("Bu ülkenin haberleri şu an alınamadı. Biraz sonra yeniden dene.", "News for this country could not be loaded. Please try again shortly.")}</p>
      <button type="button" className="ci-button" ref={reloadRef} onClick={onReload}>{copy("Haberleri yeniden yükle", "Reload news")}</button>
    </>}</div>}
  </section>;
}

export function CountryNewsScreen({ initialCountry = "TR" }: { initialCountry?: string }) {
  const { copy, locale } = useI18n();
  const [country, setCountry] = useState(initialCountry || "TR");
  const [filter, setFilter] = useState<NewsFilter>("all");
  const heading = useRef<HTMLDivElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const reloadButton = useRef<HTMLButtonElement>(null);
  const headlinesTitle = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<"updates" | "headlines" | null>(null);
  const { data, loading, error, retry } = useCountryData<CountryBrief>(`/api/country-brief?country=${country}`);
  function refresh(section: "updates" | "headlines") {
    if (loading || pendingFocus.current) return;
    pendingFocus.current = section;
    // The pressed button disappears or becomes disabled while the brief is fetched.
    heading.current?.focus({ preventScroll: true });
    retry();
  }
  useEffect(() => {
    const section = pendingFocus.current;
    if (!section || loading) return;
    pendingFocus.current = null;
    const anchor = heading.current;
    if (!anchor || anchor.ownerDocument.activeElement !== anchor) return;
    const title = section === "headlines" && !error ? headlinesTitle.current : null;
    // In landscape, the source note and search can fill the entire visible area.
    const first = title && anchor.ownerDocument.defaultView?.matchMedia("(max-height: 460px)").matches
      ? title.parentElement?.querySelector<HTMLElement>(".ci-news-card h3") : null;
    const target = (error || title ? reloadButton.current : null) ?? first ?? title ?? refreshButton.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: target === first || target === title ? "start" : "nearest", behavior: "instant" });
  }, [data, loading, error]);

  const options = useMemo(() => ISO_COUNTRIES
    .map(row => ({ code: row.alpha2, name: appRegionName(row.alpha2, locale, row.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale)), [locale]);
  const advisory = data && prominentAdvisory(data.advisory);
  const date = (value: string) => formatAppDate(new Date(value.length === 10 ? `${value}T12:00:00Z` : value), locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return <div className="screen country-news-screen ci-screen">
    <PageHero scene="city" title={copy("Ülke Gündemi", "Country Updates")} subtitle={copy("Gitmeden önce, bulunduğun yerde olup biteni bil.", "Know what is happening before you go.")}/>
    <div className="ci-content">
      <CountryPicker value={country} options={options} onChange={code => { pendingFocus.current = null; setCountry(code); }} label={copy("Gideceğin ülke", "Your destination")} placeholder={copy("Ülke seç", "Choose country")}/>
      <div className="ci-heading" tabIndex={-1} ref={heading}><p>{data ? `${date(data.today)} · ${copy("Referans saat dilimi", "Reference time zone")}: ${data.timeZone}` : loading && copy("Güncel kaynaklar kontrol ediliyor", "Checking current sources")}</p><button type="button" className="ci-icon-button" ref={refreshButton} disabled={loading} onClick={() => refresh("updates")} aria-label={copy("Gündemi yenile", "Refresh updates")}><Icon name="refresh" size={19}/></button></div>
      {loading && <div className="ci-empty" role="status">{copy("Uyarılar, haberler ve takvim yükleniyor…", "Loading advice, news and calendar…")}</div>}
      {error && <div className="ci-empty" role="alert"><strong>{copy("Gündeme şu an ulaşılamıyor", "Updates are unavailable")}</strong><p>{copy("Bağlantını kontrol edip yeniden dene. Eski haberleri güncelmiş gibi göstermiyoruz.", "Check your connection and try again. Old news is not shown as current.")}</p><button type="button" className="ci-button" ref={reloadButton} onClick={() => refresh("updates")}>{copy("Tekrar dene", "Try again")}</button></div>}
      {data && <>
        <div className="ci-segments" role="group" aria-label={copy("Gündem filtresi", "Update filter")}>{(["all", "security", "transport", "weather", "calendar"] as const).map(id => <button type="button" key={id} aria-pressed={filter === id} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setFilter(id); }}>{id === "all" ? copy("Tümü", "All") : id === "security" ? copy("Güvenlik", "Security") : id === "transport" ? copy("Ulaşım", "Transport") : id === "weather" ? copy("Hava / afet", "Weather") : copy("Takvim", "Calendar")}</button>)}</div>
        {(filter === "all" || filter === "security") && <AdvisoryCard advisory={data.advisory}/>}
        {(filter === "all" || filter === "calendar") && <section className="ci-section"><h2>{copy("Önümüzdeki 30 gün", "The next 30 days")}</h2><p className="ci-muted">{copy("Kapsam ülkeye göre değişir; tüm seçimler listelenmez.", "Coverage varies by country; not every election is listed.")}</p><details className="ci-source-disclosure"><summary>{copy("Takvim kapsamı", "Calendar coverage")}</summary><p className="ci-muted">{copy("Resmî tatil kapsamı ülkeye göre değişir. Seçim takvimi şu an İsveç ve Yeni Zelanda resmî kayıtlarıyla sınırlı; bir kaydın olmaması seçim olmadığı anlamına gelmez.", "Holiday coverage varies. Election dates currently cover verified Swedish and New Zealand authority records only; missing entries do not mean there is no election.")}</p></details>
          {data.calendar.map(item => <article className="ci-calendar-row" key={item.id}><div className="ci-date-tile"><strong>{item.date.slice(8)}</strong><small>{formatAppDate(new Date(`${item.date}T12:00:00Z`), locale, { month: "short", timeZone: "UTC" })}</small></div><div><span className="ci-eyebrow">{item.date === data.today ? `${copy("Bugün", "Today")} · ` : ""}{item.type === "election" ? copy("Planlanan seçim", "Scheduled election") : item.type === "observance" ? copy("Anma günü · Resmî tatil değil", "Observance · Not a public holiday") : copy("Resmî tatil", "Public holiday")}</span><h3>{locale === "tr" ? item.name.tr : item.name.en}</h3><p>{item.type === "election" ? copy("Sandık çevreleri ve tören alanlarında kalabalık olabilir; yerel ulaşım duyurularını kontrol et. Seçim günü tek başına tatil veya ülke genelinde tehlike anlamına gelmez.", "Polling places and event areas may be busy; check local transport notices. Election day alone does not mean a holiday or countrywide danger.") : item.type === "observance" ? copy("09.05'te anma törenleri yapılır. Sirenleri acil durumla karıştırma; çevredeki törenlere saygı göster.", "Remembrance ceremonies take place at 09:05. Do not confuse the sirens with an emergency; be mindful of local ceremonies.") : `${item.countryWide ? copy("Ülke geneli", "Nationwide") : `${copy("Bölgesel", "Regional")}${item.regions.length ? ` · ${item.regions.join(", ")}` : ""}`}. ${copy("Kurumların ve ulaşımın çalışma saatleri değişebilir.", "Institution and transport hours may change.")}`}</p><button type="button" className="ci-text-button" onClick={() => void openExternal(item.sourceUrl)}>{item.verification === "last-known" ? copy("Son kayıt · Güncel tarihi doğrula", "Last record · Verify current date") : copy("Takvim kaynağı", "Calendar source")}<Icon name="external" size={13}/></button></div></article>)}
          {!data.calendar.length && <p className="ci-muted">{data.calendarState === "ok" ? copy("Kaynakta bu aralık için resmî tatil kaydı yok.", "The source lists no public holiday in this period.") : copy("Bu ülkenin takvimi alınamadı; önemli gün olmadığı anlamına gelmez.", "This country's calendar is unavailable; important dates may still exist.")}</p>}
          {data.calendar.length > 0 && data.calendarState === "unavailable" && <p className="ci-muted">{copy("Takvim kapsamı eksik olabilir.", "Calendar coverage may be incomplete.")}</p>}
        </section>}
      </>}
      <Headlines key={country} data={data} filter={filter} onReload={() => refresh("headlines")} titleRef={headlinesTitle} reloadRef={reloadButton}/>
      {data && <>
        {(filter === "all" || filter === "security") && advisory && advisory.updates.length > 0 && <details className="ci-method"><summary>{copy("Resmî duyuru geçmişi", "Official update history")} · {advisory.source.name}</summary><p>{copy("Kaynağın özgün dili ve gerçek güncelleme tarihiyle gösterilir.", "Shown in the source language with its actual update date.")}</p>{advisory.updates.map((update, index) => <p key={`${update.date}-${index}`}><strong>{date(update.date)}</strong><br/>{update.text}</p>)}</details>}
        <p className="ci-muted ci-footnote">{copy("Son kontrol", "Last checked")}: {formatAppDate(new Date(data.checkedAt), locale, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })} · {copy("Anlık acil durum bildirimi değildir.", "Not a real-time emergency notification.")}</p>
      </>}
    </div>
  </div>;
}
