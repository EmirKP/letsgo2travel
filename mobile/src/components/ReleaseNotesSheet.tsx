import { lazy, Suspense, useId, useRef, useState } from "react";
import { config } from "../lib/config";
import { useI18n } from "../lib/i18n";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { CountryEngraving } from "./JourneyStampCollection";
import { CountryFlag } from "./CountryFlag";
import "./release-notes.css";

declare const __TRIP_REHEARSAL__: boolean;
const Trial = typeof __TRIP_REHEARSAL__ !== "undefined" && __TRIP_REHEARSAL__
  ? lazy(() => import("./TripRehearsal")) : null;

// This lesson has no owner, location, account, storage or award callbacks.
// Its two sample stamps only exist for the lifetime of the release sheet.
function PassportLesson() {
  const {copy, locale}=useI18n();
  const t=(tr:string,en:string,sq:string,ro:string)=>locale==="ro"?ro:copy(tr,en,sq);
  const [step,show]=useState(1);
  const [city,choose]=useState("TUR");
  const panel=useRef<HTMLDivElement>(null);
  const places=[
    ["TUR", t("İstanbul","Istanbul","Stamboll","Istanbul")],
    ["FRA", t("Paris","Paris","Paris","Paris")],
  ];
  const next=(value:number)=>{
    show(value);
    panel.current?.focus({preventScroll:true});
  };
  const replay=t("Tekrar dene","Replay","Provo përsëri","Reia");
  const action=step===1?t("Örnek pasaportu aç","Open sample passport","Hap pasaportën shembull","Deschide exemplul"):
    step===2?t("Örnek damgayı vur","Stamp the sample","Vendos vulën provë","Aplică ștampila de probă"):replay;
  return <div className="rn-lesson" ref={panel} tabIndex={-1} role="group"
    aria-label={t("Pasaport denemesi","Passport practice","Prova e pasaportës","Exercițiu cu pașaportul")}>
    {step===0?<button type="button" className="rn-start" onClick={()=>next(1)}><Icon name="refresh" size={17}/>
      {t("Eğitimi tekrar aç","Replay tutorial","Rihap udhëzuesin","Reia tutorialul")}
    </button>:<>
      <div className="rn-track">
        <div role="progressbar" aria-valuemin={1} aria-valuemax={3} aria-valuenow={step}
          aria-label={t("Adım","Step","Hapi","Pas")}><i/><i/><i/></div>
        <span aria-hidden="true">{step} / 3</span>
        <button type="button" className="rn-skip" onClick={()=>next(0)}>{step===3?t("Bitir","Finish","Përfundo","Încheie"):t("Atla","Skip","Kalo","Sari peste")}</button>
      </div>
      <div className="rn-spread">
        <div key={step} aria-hidden="true" className={step===1?"rn-cover":"rn-leaf"}>
          {step===1?<><span>✦ ✦ ✦</span><Icon name="globe" size={42}/><Icon name="plane" size={16}/></>:
            step===2?<><Icon name="compass" size={36}/><Icon name="plane" size={16}/></>:
              <div className="rn-ink"><span>✦ ✦ ✦</span><CountryEngraving code={city}/><b>{city}</b></div>}
        </div>
        <div className="rn-caption">
          <p aria-live="polite" aria-atomic="true">{step===1?
            t("Pasaportunu Profil’de bulabilirsin. Önce burada dene.",
              "Find your passport in Profile. Try it here first.",
              "Pasaportën e gjen te Profili. Provoje këtu.",
              "Găsești pașaportul în Profil. Încearcă-l aici."):
            step===2?t("Bir şehir seç. Gerçek ziyaretinde “Ziyaretimi doğrula”ya dokunursan yaklaşık konumun bir kez kontrol edilir. Hesabına yalnızca ülke ve tarih kaydedilir.",
              "Choose a city. On a real trip, tap “Verify my visit” to check your approximate location once. Only the country and date are saved to your account.",
              "Zgjidh një qytet. Gjatë udhëtimit, prek “Verifiko vizitën time” për një kontroll të vetëm të vendndodhjes së përafërt. Në llogari ruhen vetëm shteti dhe data.",
              "Alege un oraș. În călătorie, apasă „Verifică vizita mea” pentru o singură verificare a locației aproximative. În cont se salvează doar țara și data."):
              places.find(([code])=>code===city)?.[1]+" · "+t("Örnek damgan hazır!","Sample stamp ready!","Vula provë është gati!","Ștampila de probă e gata!")}
          </p>
          {step===2&&<div className="rn-places">
            {places.map(([code,name])=><button key={code} type="button" aria-pressed={city===code} onClick={()=>choose(code)}>
              <CountryFlag code={code}/>{name}{city===code&&<Icon name="check" size={14}/>}
            </button>)}
          </div>}
          <p className="rn-safe">{t("Konum kullanılmaz. Kayıtların değişmez.","No location or changes to your records.",
            "Pa vendndodhje ose ndryshime në të dhënat e tua.","Fără locație sau modificări ale datelor tale.")}</p>
        </div>
      </div>
      <div className="rn-buttons">
        {step>1&&<button type="button" aria-label={t("Önceki adım","Previous step","Hapi i mëparshëm","Pasul anterior")} onClick={()=>next(step-1)}>
          <Icon name="back" size={19}/></button>}
        <button type="button" onClick={()=>next(step===3?1:step+1)}>{action}<Icon name={step===3?"refresh":"chevron"} size={16}/></button>
      </div>
    </>}
  </div>;
}

export function ReleaseNotesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { copy, locale } = useI18n();
  const headingId = useId();
  const [preview, setPreview] = useState(false);
  const t = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);
  const changes = [
    ["passport", t("Şehre özel damgalar","City stamps","Vula të qyteteve","Ștampile de oraș"),
      t("Dijital pasaportunda İstanbul’dan Kişinev’e şehirlerin simgelerini keşfet.",
        "Discover landmarks from Istanbul to Chișinău in your digital passport.",
        "Zbulo simbolet e qyteteve nga Stambolli në Chișinău në pasaportën tënde.",
        "Descoperă simboluri de la Istanbul la Chișinău în pașaportul digital.")],
    ["globe", t("Kaşif Kartın","Your explorer card","Karta jote e eksploruesit","Cardul tău de explorator"),
      t("Şehirlerini ve kıtalarını gör. Kartını paylaşırken hangi bilgilerin görüneceğini seç.",
        "See your cities and continents. Choose which details to include when sharing your card.",
        "Shih qytetet dhe kontinentet e tua. Zgjidh çfarë të tregosh kur ndan kartën.",
        "Vezi orașele și continentele. Alege ce informații să apară când distribui cardul.")],
    ["map", t("Geçmiş gezilerin","Past trips","Udhëtimet e kaluara","Călătorii anterioare"),
      t("Geçmiş gezilerine şehir ve tarih ekle. Elle eklediğin ziyaretler bu cihazda kalır ve lig puanı kazandırmaz.",
        "Add a city and date to past trips. Manual visits stay on this device and earn no league points.",
        "Shto qytetin dhe datën për udhëtimet e kaluara. Vizitat manuale qëndrojnë në këtë pajisje dhe nuk japin pikë në ligë.",
        "Adaugă orașul și data călătoriilor trecute. Vizitele introduse manual rămân pe acest dispozitiv și nu aduc puncte în ligă.")],
  ] as const;
  return <Sheet open={open} title={t(`Sürüm ${config.appVersion}`, `Version ${config.appVersion}`, `Versioni ${config.appVersion}`, `Versiunea ${config.appVersion}`)} onClose={onClose} size="large" className="trip-news">
    <section className="release-content" aria-labelledby={headingId} tabIndex={0}>
      <div className="release-hero rn-hero">
        <small>BUILD {config.buildNumber}</small>
        <h3 id={headingId}>{t("Her geziden bir damga", "A stamp for every trip", "Një vulë për çdo udhëtim", "O ștampilă pentru fiecare călătorie")}</h3>
        <PassportLesson/>
      </div>
      <div className="release-list" role="list">
        {changes.map(([icon, title, description]) => <div key={title} role="listitem">
          <span aria-hidden="true"><Icon name={icon} size={20} /></span>
          <div><strong>{title}</strong><p>{description}</p></div>
        </div>)}
      </div>
      {Trial&&<div className="rn-rehearsal">
          <p>{t("İstanbul ve Paris’i örnek planlarla dene. Kendi kayıtların değişmez.",
            "Try İstanbul and Paris with sample trips. Your records stay unchanged.",
            "Provo Stambollin dhe Parisin me shembuj. Të dhënat e tua nuk ndryshojnë.",
            "Încearcă Istanbul și Paris cu exemple. Datele tale rămân neschimbate.")}</p>
          <button type="button" onClick={()=>setPreview(true)} aria-haspopup="dialog"><Icon name="plane" size={19}/>
            {t("Simülasyonu dene","Try the simulator","Provo simulimin","Încearcă simularea")}</button>
      </div>}
      <details className="rn-archive">
        <summary>{t("Önceki sürümler","Earlier releases","Versionet e mëparshme","Versiuni anterioare")}</summary>
        {Trial&&<p><b>1.4.4 (132)</b>{t("QR ile seyahat açma, rota paneli ve pasaportta sayfa seçimi.",
          "Trip QR links, route panel and passport page selection.",
          "Hapja me QR, paneli i itinerarit dhe zgjedhja e faqes së pasaportës.",
          "Deschiderea călătoriei prin QR, panoul traseului și selectarea paginii din pașaport.")}</p>}
        <p><b>1.4.3</b>{t("Ana ekranda günlük rota, haritada 3B simgeler ve çevrimdışı gezi hazırlığı.",
          "Daily route on Home, 3D landmarks and offline trip preparation.",
          "Itinerari ditor në kryefaqe, monumente 3D dhe përgatitja e udhëtimit pa internet.",
          "Traseul zilei pe ecranul principal, obiective 3D și pregătirea călătoriei offline.")}</p>
        <p><b>1.4.2</b>{t("Biletten seyahat oluşturma, kişisel seyahat kartı ve düzenlenen kayıt kategorileri.",
          "Create a trip from a ticket, keep a personal travel card and browse saved categories.",
          "Krijo udhëtim nga bileta, ruaj kartën personale dhe shfleto kategoritë.",
          "Creează o călătorie din bilet, păstrează cardul personal și răsfoiește categoriile salvate.")}</p>
      </details>
    </section>
    <div className="release-actions">
      <button type="button" className="primary-wide" onClick={onClose}><Icon name="check" size={18}/> {t("Yenilikleri gördüm","Got it","E kuptova","Am înțeles")}</button>
    </div>
    {Trial&&preview&&<Suspense fallback={<progress/>}><Trial onClose={()=>setPreview(false)}/></Suspense>}
  </Sheet>;
}
