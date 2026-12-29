import { useEffect, useRef, useState } from "react";
import { AirportField } from "../components/AirportField";
import { Icon, type IconName } from "../components/Icon";
import { PageHero } from "../components/PageHero";
import { AIRPORT_PICKS } from "../data/airportPicks";
import type { AirportOption } from "../lib/airports";
import { searchAirports } from "../lib/airports";
import { useI18n } from "../lib/i18n";
import { AIRPORT_GUIDES } from "../data/airportGuides";
import { isIOSNative } from "../lib/capacitor";
import { openExternal } from "../lib/native";
import "./airport-guide.css";

const topics: { icon: IconName; tr: string; en: string; sq: string; detailTr: string; detailEn: string; detailSq: string }[] = [
  {icon:"wifi",tr:"Wi-Fi",en:"Wi-Fi",sq:"Wi-Fi",detailSq:"Konfirmo emrin e rrjetit te pika e informacionit të aeroportit. Kufijtë kohorë dhe mënyrat e hyrjes ndryshojnë sipas terminalit.",detailTr:"Ağ adını havalimanı bilgi noktasından doğrula. Bağlantı süresi ve giriş yöntemi terminale göre değişebilir.",detailEn:"Confirm the network name at airport information. Session limits and sign-in methods vary by terminal."},
  {icon:"suitcase",tr:"Bagaj",en:"Baggage",sq:"Bagazhi",detailSq:"Kontrollo destinacionin në etiketën e bagazhit. Me bileta të veçanta mund të duhet ta marrësh dhe ta dorëzosh sërish.",detailTr:"Bagaj etiketindeki varış kodunu kontrol et. Ayrı biletlerde bagajını alıp yeniden vermen gerekebilir.",detailEn:"Check the destination on your baggage tag. Separate tickets may require collection and recheck."},
  {icon:"compass",tr:"Ulaşım",en:"Transport",sq:"Transporti",detailSq:"Ndiq tabelat zyrtare të transportit. Kontrollo nisjet e fundit, ndalesën e terminalit dhe mënyrat e pagesës.",detailTr:"Resmî ulaşım tabelalarını takip et. Son sefer saati, terminal durağı ve ödeme yöntemini kontrol et.",detailEn:"Follow official transport signs. Check last departures, your terminal stop and payment methods."},
  {icon:"clock",tr:"Lounge",en:"Lounge",sq:"Salla e pritjes",detailSq:"Konfirmo të drejtën e hyrjes, terminalin dhe orarin me kompaninë ajrore ose operatorin e sallës.",detailTr:"Giriş hakkını, terminalini ve açık saatleri havayolundan veya lounge işletmesinden doğrula.",detailEn:"Confirm access eligibility, terminal location and hours with your airline or lounge operator."},
  {icon:"wallet",tr:"Yeme & içme",en:"Food & drink",sq:"Ushqim dhe pije",detailSq:"Kontrollo vendet e hapura pas kontrollit të sigurisë dhe kohën për të ecur deri te porta e nisjes.",detailTr:"Güvenlikten sonra açık seçenekleri ve uçuş kapına yürüme süresini kontrol et.",detailEn:"Check open options after security and walking time to your gate."},
  {icon:"info",tr:"Yardım",en:"Assistance",sq:"Ndihma",detailSq:"Organizo ndihmën e posaçme me kompaninë ajrore para udhëtimit; në aeroport drejtohu te pika zyrtare e informacionit.",detailTr:"Özel yardım ihtiyacını uçuş öncesinde havayoluna bildir; havalimanında resmî danışma noktasına başvur.",detailEn:"Arrange special assistance with your airline before travel; use the official airport information desk."},
];
function arrivalDirections(airport: AirportOption, address: string, transit: boolean, apple: boolean) {
  const destination = address.trim().replace(/\s+/g, " ");
  if (!destination || !/^[A-Z]{3}$/.test(airport.iata)) return null;
  const origin = [airport.name, airport.iata, airport.city, airport.country].filter(Boolean).join(", ");
  const url = new URL(apple ? "https://maps.apple.com/" : "https://www.google.com/maps/dir/");
  url.search = new URLSearchParams(apple
    ? {saddr: origin, daddr: destination, dirflg: transit ? "r" : "d"}
    : {api: "1", origin, destination, travelmode: transit ? "transit" : "driving"}).toString();
  return url.href;
}

function ArrivalGuide({airport, onNotice}: {airport: AirportOption; onNotice: (message: string) => void}) {
  const { locale, copy } = useI18n();
  const t = (tr:string, en:string, sq:string, ro:string) => locale==='ro' ? ro : copy(tr,en,sq);
  const [address, setAddress] = useState("");
  const [transit, setTransit] = useState(true);
  const apple = isIOSNative();
  const submit = async () => {
    const url = arrivalDirections(airport, address, transit, apple);
    if (url && !await openExternal(url)) onNotice(t('Harita açılamadı. İnternet bağlantını kontrol et.', 'Could not open maps. Check your connection.', 'Harta nuk u hap. Kontrollo lidhjen.', 'Harta nu s-a deschis. Verifică conexiunea.'));
  };
  return <details className="airport-arrival">
    <summary>{airport.iata} · {t('Konaklama yerine ulaşım','Get to your accommodation','Si të arrish në akomodim','Drumul spre cazare')}</summary>
    <form onSubmit={e=>{ e.preventDefault(); void submit(); }} autoComplete="off">
      <label>{t('Otel adı veya tam adres ve şehir','Hotel name or full address and city','Emri i hotelit ose adresa e plotë dhe qyteti','Hotel sau adresă completă și oraș')}
        <input type="text" value={address} required maxLength={190} onChange={e=>setAddress(e.target.value)}/>
      </label>
      <div role="group" aria-label={t('Ulaşım','Transport','Transporti','Transport')}>
        <button type="button" aria-pressed={transit} onClick={()=>setTransit(true)}>{t('Toplu taşıma','Public transit','Transport publik','Transport public')}</button>
        <button type="button" aria-pressed={!transit} onClick={()=>setTransit(false)}>{t('Araç','Car','Makinë','Mașină')}</button>
      </div>
      <p>{transit ? t('Son seferi ve aktarmaları varış saatine göre kontrol et.', 'Check last departures and transfers for your arrival time.', 'Kontrollo nisjen e fundit dhe ndërrimet për orën e mbërritjes.', 'Verifică ultimele curse și legăturile la ora sosirii.') :
      t('Terminalindeki yolcu buluşma noktasını kontrol et.', 'Check the pickup point at your terminal.', 'Kontrollo pikën e takimit në terminal.', 'Verifică locul de preluare de la terminal.')}</p>
      <button className="primary-wide" disabled={!address.trim()} type="submit">{apple?'Apple Maps':'Google Maps'} · {t('Yol tarifi al','Get directions','Merr udhëzime','Vezi traseul')}<Icon name="external" size={16}/></button>
      <small>{t('Adres yalnızca yol tarifi istediğinde harita uygulamasına iletilir.', 'Your address is shared with the map service only when you request directions.', 'Adresa dërgohet në hartë vetëm kur kërkon udhëzime.', 'Adresa se trimite serviciului de hărți doar când ceri indicații.')}</small>
    </form>
  </details>;
}

type AirportGuideProps = {
  onOpenTransfer: (airport?: AirportOption) => void;
  onNotice: (message: string) => void;
  initialAirportCode?: string;
};

export function AirportGuideScreen(props: AirportGuideProps) {
  const rawCode = props.initialAirportCode?.trim().toUpperCase();
  const code = rawCode && /^[A-Z]{3}$/.test(rawCode) ? rawCode : undefined;
  return <AirportGuide key={code} {...props} initialAirportCode={code} />;
}

function AirportGuide({ onOpenTransfer, onNotice, initialAirportCode }: AirportGuideProps) {
  const { copy } = useI18n();
  const localAirport = AIRPORT_PICKS.find(item => item.iata === initialAirportCode);
  const [airport, setAirport] = useState<AirportOption | null>(localAirport ?? null);
  const edited = useRef(false);
  const chooseAirport = (next: AirportOption | null) => {
    edited.current = true;
    setAirport(next);
  };
  const openTransfer = () => {
    // Keep a known flight code even while its details are loading or offline.
    // A manual search or a cleared choice takes precedence over that default.
    if (!airport && initialAirportCode && !edited.current) {
      onOpenTransfer({ iata: initialAirportCode, name: initialAirportCode, city: "", country: "", countryCode: "" });
      return;
    }
    onOpenTransfer(airport ?? undefined);
  };
  useEffect(() => {
    if (!initialAirportCode || localAirport) return;
    let live = true;
    void searchAirports(initialAirportCode).then(items => {
      if (!live || edited.current) return;
      setAirport(items.find(item => item.iata === initialAirportCode) ?? null);
    }).catch(() => { /* Manual airport search remains available. */ });
    return () => { live = false; };
  }, [initialAirportCode, localAirport]);
  const [region,setRegion] = useState("popular");
  const picks = AIRPORT_PICKS.filter(item => region === "tr" ? item.countryCode === "TR" : region === "eu" ? ["GB","FR","IT"].includes(item.countryCode) : region === "world" ? item.countryCode !== "TR" : ["IST","SAW","LHR","CDG","DXB"].includes(item.iata));
  const [topic,setTopic] = useState<number | null>(null);
  const guide = AIRPORT_GUIDES.find(item => item.iata === airport?.iata);
  const openGuide = async () => {
    if (guide && !await openExternal(guide.url)) onNotice(copy("Bağlantı açılamadı. İnternet bağlantını kontrol et.", "Could not open the link. Check your connection."));
  };
  return <div className="screen airport-guide-screen"><PageHero scene="airport" title={copy("Havalimanı Rehberi", "Airport Guide")} subtitle={copy("Havalimanını bul, yolculuğuna hazırlan.", "Find your airport, prepare for your journey.")} />
    <div className="form-card" onInputCapture={() => { edited.current = true; }}>
      <AirportField label={copy("Havalimanı ara", "Find an airport")} placeholder={copy("Şehir veya havalimanı", "City or airport")} value={airport} onChange={chooseAirport} />
    </div>
    <div className="editorial-segments airport-regions" role="group" aria-label={copy("Havalimanı bölgesi", "Airport region")}>{["popular","tr","eu","world"].map((id,index) => <button type="button" key={id} aria-pressed={region === id} onClick={() => setRegion(id)}>{[copy("Öne çıkan","Featured"),copy("Türkiye","Türkiye"),copy("Avrupa","Europe"),copy("Dünya","World")][index]}</button>)}</div>
    {airport && <section className="editorial-airport-result"><Icon name="plane" size={27} /><div><small>{airport.iata} · {airport.city}, {airport.country}</small><h2>{airport.name}</h2></div></section>}
    {airport && <ArrivalGuide key={airport.iata} airport={airport} onNotice={onNotice}/> }
    <div className="airport-guide-columns"><div className="airport-shortlist">{picks.map(item => <button type="button" key={item.iata} aria-pressed={airport?.iata === item.iata} onClick={() => chooseAirport(item)}><span className="airport-code-tile">{item.iata}<Icon name="plane" size={14} /></span><span><strong>{item.name}</strong><small>{item.city}</small></span><Icon name="chevron" size={14} /></button>)}</div><section className="airport-amenity-column">
    <div className="editorial-heading"><h2>{copy("Havalimanında ihtiyacın olanlar", "At the airport")}</h2></div>
    <div className="editorial-amenities">{topics.map((item,i) => <button type="button" key={item.en} aria-pressed={topic === i} onClick={() => setTopic(topic === i ? null : i)}><Icon name={item.icon} size={25} /><span>{copy(item.tr,item.en, item.sq)}</span></button>)}</div>
    </section></div>
    {topic !== null && <section className="editorial-topic" role="status"><h2>{copy(topics[topic].tr,topics[topic].en, topics[topic].sq)}</h2><p>{copy(topics[topic].detailTr,topics[topic].detailEn, topics[topic].detailSq)}</p></section>}
    <p className="editorial-data-note">{copy("Bu bölüm genel hazırlık rehberidir. Seçilen havalimanındaki olanaklar ve açık saatleri henüz doğrulanmış olarak sunulmuyor.", "General preparation guidance. Facilities and opening hours at the selected airport are not yet provided as verified information.")}</p>
    {guide && <button type="button" className="secondary-wide" onClick={() => void openGuide()}>{copy("Resmî yolcu rehberini aç", "Open official passenger guide")} <Icon name="external" size={17} /></button>}
    <button type="button" className="primary-wide" onClick={openTransfer}>{copy("Aktarma yardımcısını aç", "Open transfer assistant")} <Icon name="chevron" size={17} /></button>
  </div>;
}
