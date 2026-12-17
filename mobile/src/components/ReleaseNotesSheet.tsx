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
    ["calendar", t("Sıradaki adımın", "Your next step", "Hapi i radhës", "Următorul pas"),
      t("Hazırlıklarını ve günün rotasını ana ekrandan takip et. Son günün duraklarını tamamlayınca seyahatini bitir ve özetini gör.",
        "Track your preparations and daily route from Home. After the last day's stops, finish your trip and see the recap.",
        "Ndiq përgatitjet dhe itinerarin ditor nga ekrani kryesor. Pas ndalesës së fundit, mbyll udhëtimin dhe shiko përmbledhjen.",
        "Urmărește pregătirile și traseul zilei pe ecranul principal. După ultimele opriri, încheie călătoria și vezi rezumatul.")],
    ["map", t("Haritada 20 yeni simge", "20 new landmarks", "20 monumente të reja", "20 de obiective noi"),
      t("Yeni üç boyutlu yapıları keşfet. Hava değişirse rota önerilerini karşılaştır, istediğin değişikliği geri al.",
        "Explore new 3D landmarks. If the weather changes, compare route suggestions and undo edits.",
        "Zbulo monumentet e reja në 3D. Nëse moti ndryshon, krahaso sugjerimet dhe zhbëj ndryshimet.",
        "Descoperă noile obiective 3D. Dacă vremea se schimbă, compară sugestiile de traseu și anulează modificările.")],
    ["offline", t("İnternetsiz seyahat", "Travel offline", "Udhëto pa internet", "Călătorește offline"),
      t("Yola çıkmadan önce Planlar’dan seyahatini çevrimdışı hazırla. Günün durakları ve adresleri yanında olsun.",
        "Prepare your offline trip in Plans before leaving. Keep the day's stops and addresses handy.",
        "Para nisjes, përgatit udhëtimin pa internet te Planet. Mbaji pranë ndalesat dhe adresat e ditës.",
        "Pregătește călătoria offline în Planuri înainte de plecare. Păstrează la îndemână opririle și adresele zilei.")],
  ] as const;
  return <Sheet open={open} title={t(`Sürüm ${config.appVersion}`, `Version ${config.appVersion}`, `Versioni ${config.appVersion}`, `Versiunea ${config.appVersion}`)} onClose={onClose} size="large" className="trip-news">
    <section className="release-content" aria-labelledby={headingId} tabIndex={0}>
      <div className="release-hero">
        <small>BUILD {config.buildNumber}</small>
        <h3 id={headingId}>{t("İlk hazırlıktan son durağa", "From packing to the last stop", "Nga përgatitjet te ndalesa e fundit", "De la bagaj la ultima oprire")}</h3>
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
