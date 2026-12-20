import { useState } from "react";
import { useI18n } from "../lib/i18n";
import { readMapJourneys } from "../lib/mapJourneyStorage";
import { saveRoutePlan } from "../lib/storage";
import { copySharedItinerary, prepareSharedItinerary, readSharedItinerary } from "../lib/sharedItinerary";

function useLabels() {
  const { locale } = useI18n();
  return (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
}

export function ChooseSocialItinerary({ ownerId, caption, disabled, onChange }: {
  ownerId: string; caption: string; disabled: boolean; onChange: (caption: string) => void;
}) {
  const t = useLabels();
  const [plans, setPlans] = useState<{ id: string; name: string; text: string }[]>([]);
  const [selected, setSelected] = useState("");
  const [failed, setFailed] = useState(false);
  const plan = plans.find(item => item.id === selected);
  const text = plan && [caption.trim(), plan.text].filter(Boolean).join("\n\n");
  if (readSharedItinerary(caption)) return <small className="social-muted">{t(
    "Bu programı gönderiyi görenler kopyalayabilir.", "People who see this post can copy your itinerary.",
    "Kush shikon postimin mund ta kopjojë itinerarin.", "Cei care văd postarea pot copia itinerarul.")}</small>;
  return <details className="social-share-route" onToggle={event => {
    if (!event.currentTarget.open) return;
    const saved = readMapJourneys(ownerId);
    setFailed(!!saved.error);
    setPlans(saved.items.flatMap(item => {
      const text = prepareSharedItinerary(item);
      return text ? [{ id: item.id, name: item.title, text }] : [];
    }));
  }}>
    <summary>{t("Rota paylaş", "Share an itinerary", "Ndaj itinerarin", "Distribuie itinerarul")}</summary>
    {failed ? <p role="alert">{t("Rotalar okunamadı.", "Cannot read routes.", "Nuk u lexuan itineraret.", "Nu se pot citi traseele.")}</p>
    : !plans.length ? <p>{t("Paylaşmak için her gününe durak eklediğin kısa bir harita rotası kaydet.", "Save a short map route with stops on each day to share it.", "Ruaj një itinerar të shkurtër me ndalesa çdo ditë.", "Salvează un traseu scurt cu opriri în fiecare zi.")}</p>
    : <>
      <p>{t("Yalnızca şehir ve durak adları paylaşılır. Yayınlamadan önce kontrol et.", "Only city and stop names are included. Check them before posting.", "Përfshihen vetëm emrat e qytetit dhe ndalesave. Kontrolloji para postimit.", "Doar numele orașului și opririlor sunt incluse. Verifică înainte de publicare.")}</p>
      <select aria-label={t("Rota seç", "Choose a route", "Zgjidh itinerarin", "Alege un traseu")} disabled={disabled}
        value={selected} onChange={event => setSelected(event.currentTarget.value)}>
        <option value="">{t("Rota seç", "Choose a route", "Zgjidh itinerarin", "Alege un traseu")}</option>
        {plans.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select>
      {text && <><p dir="auto">{plan?.text}</p>
        {text.length > 2200 ? <p role="alert">{t("Açıklamayı kısalt.", "Shorten your caption.", "Shkurto përshkrimin.", "Scurtează descrierea.")}</p>
          : <button type="button" disabled={disabled} className="secondary-wide" onClick={() => onChange(text)}>
            {t("Kopyalanabilir program ekle", "Add a copyable itinerary", "Shto një itinerar për kopjim", "Adaugă itinerarul pentru copiere")}
          </button>}
      </>}
    </>}
  </details>;
}

export function CopySocialItinerary({ caption, ownerId }: {caption: string; ownerId?: string | null}) {
  const t = useLabels();
  const [saved, setSaved] = useState<"done" | "error">();
  const plan = readSharedItinerary(caption);
  if (!plan) return null;
  return <details className="social-share-route">
    <summary>{t("Programı kopyala", "Copy itinerary", "Kopjo itinerarin", "Copiază itinerarul")}</summary>
    <strong>{plan.city}</strong>
    <ol>{plan.days.map((day, index) => <li key={index}>{day}</li>)}</ol>
    {saved === "done" ? <p role="status">{t("Planlar → Rotalar’a kaydedildi.", "Saved in Plans → Routes.", "U ruajt te Planet → Itineraret.", "Salvat în Planuri → Trasee.")}</p> : <>
      <button type="button" className="secondary-wide" onClick={() => {
        try {
          saveRoutePlan(copySharedItinerary(caption, t("Topluluktan günlük program", "Community itinerary", "Itinerar i komunitetit", "Itinerar din comunitate")), ownerId);
          setSaved("done");
        } catch { setSaved("error"); }
      }}>{t("Metin olarak planlarıma ekle", "Add to my plans as text", "Shtoje si tekst te planet e mia", "Adaugă la planuri ca text")}</button>
      {saved === "error" && <p role="alert">{t("Kaydedilemedi.", "Could not save.", "Nuk u ruajt.", "Nu s-a putut salva.")}</p>}
    </>}
  </details>;
}
