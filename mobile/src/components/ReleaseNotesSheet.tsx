import { lazy, Suspense, useId, useState } from "react";
import { config } from "../lib/config";
import { useI18n } from "../lib/i18n";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import "./release-notes.css";

declare const __TRIP_REHEARSAL__: boolean;
const Trial = typeof __TRIP_REHEARSAL__ !== "undefined" && __TRIP_REHEARSAL__
  ? lazy(() => import("./TripRehearsal")) : null;

export function ReleaseNotesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { copy, locale } = useI18n();
  const headingId = useId();
  const [preview, setPreview] = useState(false);
  const t = (tr: string, en: string, sq: string, ro: string) => locale === "ro" ? ro : copy(tr, en, sq);
  const changes = [
    ["passport", t("Pasaportunu aç", "Open your passport", "Hap pasaportën", "Deschide pașaportul"),
      t("Profil → Dijital pasaportum. Kapağa dokun, sayfaları kaydır ve istersen konumunla bu cihaza damga ekle.",
        "In Profile, open My digital passport. Tap the cover, swipe the pages and optionally stamp your location on this device.",
        "Te Profili hap pasaportën digjitale. Prek kopertinën, shfleto faqet dhe, nëse do, merr vulën e vendndodhjes.",
        "În Profil, deschide pașaportul digital. Atinge coperta, răsfoiește paginile și adaugă opțional o ștampilă de locație.")],
    ["globe", t("İki şehri karşılaştır", "Compare two cities", "Krahaso dy qytete", "Compară două orașe"),
      t("Bütçede şehirleri karşılaştırırken uçuş ve vizeyi kişi başına, transferi tüm grup için gir.",
        "In your budget, enter flights and visas per person and transfers for the entire group.",
        "Te buxheti vendos fluturimet dhe vizat për person, transfertat për gjithë grupin.",
        "În buget, introdu zborul și viza per persoană, iar transferul pentru întregul grup.")],
    ["map", t("Kalanları yarına taşı", "Move stops to tomorrow", "Kalo ndalesat për nesër", "Mută opririle pe mâine"),
      t("Gezi sırasında Rotayı uyarla bölümünden kalan durakları incele ve birlikte ertesi güne taşı.",
        "During your trip, open Adapt route to review remaining stops and move them together to the next day.",
        "Gjatë udhëtimit hap përshtatjen e itinerarit dhe kalo ndalesat e mbetura së bashku në ditën tjetër.",
        "În timpul călătoriei, adaptează traseul, verifică opririle rămase și mută-le împreună pe ziua următoare.")],
  ] as const;
  return <Sheet open={open} title={t(`Sürüm ${config.appVersion}`, `Version ${config.appVersion}`, `Versioni ${config.appVersion}`, `Versiunea ${config.appVersion}`)} onClose={onClose} size="large" className="trip-news">
    <section className="release-content" aria-labelledby={headingId} tabIndex={0}>
      <div className="release-hero">
        <small>BUILD {config.buildNumber}</small>
        <h3 id={headingId}>{t("Her geziden bir damga", "A stamp for every trip", "Një vulë për çdo udhëtim", "O ștampilă pentru fiecare călătorie")}</h3>
        {Trial&&<>
          <p>{t("İstanbul ve Paris’i örnek planlarla dene. Kendi kayıtların değişmez.",
            "Try İstanbul and Paris with sample trips. Your records stay unchanged.",
            "Provo Stambollin dhe Parisin me shembuj. Të dhënat e tua nuk ndryshojnë.",
            "Încearcă Istanbul și Paris cu exemple. Datele tale rămân neschimbate.")}</p>
          <button type="button" onClick={()=>setPreview(true)} aria-haspopup="dialog"><Icon name="plane" size={19}/>
            {t("Simülasyonu dene","Try the simulator","Provo simulimin","Încearcă simularea")}</button>
        </>}
      </div>
      <div className="release-list" role="list">
        {changes.map(([icon, title, description]) => <div key={title} role="listitem">
          <span aria-hidden="true"><Icon name={icon} size={20} /></span>
          <div><strong>{title}</strong><p>{description}</p></div>
        </div>)}
      </div>
    </section>
    <div className="release-actions">
      <button type="button" className="primary-wide" onClick={onClose}><Icon name="check" size={18}/> {t("Yenilikleri gördüm","Got it","E kuptova","Am înțeles")}</button>
    </div>
    {Trial&&preview&&<Suspense fallback={<progress/>}><Trial onClose={()=>setPreview(false)}/></Suspense>}
  </Sheet>;
}
