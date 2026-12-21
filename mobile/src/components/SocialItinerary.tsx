import { useState } from "react";
import { useI18n } from "../lib/i18n";
import { readMapJourneys, saveMapJourney } from "../lib/mapJourneyStorage";
import { saveRoutePlan } from "../lib/storage";
import { copySharedItinerary, copySharedMap, prepareSharedItinerary, prepareSharedMap, readSharedItinerary, readSharedMap, type SharedMap } from "../lib/sharedItinerary";

function useLabels() {
  const { locale } = useI18n();
  return (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
}

function MapPreview({map}: {map: SharedMap}) {
  const t = useLabels();
  return <>
    <strong dir="auto">{map.city}</strong>
    {map.days.map((day,index) => <div key={index}>
      <strong>{t(`${index+1}. gün`, `Day ${index+1}`, `Dita ${index+1}`, `Ziua ${index+1}`)}</strong>
      <ol>{day.map(({place,minutes}) => <li key={place.id}>
        <bdi>{place.name}</bdi> · {minutes} {t("dk", "min", "min", "min")}
        <small dir="ltr">{place.latitude.toFixed(6)}, {place.longitude.toFixed(6)}</small>
      </li>)}</ol>
    </div>)}
  </>;
}

export function ChooseSocialItinerary({ ownerId, caption, disabled, onChange, attachment, allowed, onAllow }: {
  ownerId: string; caption: string; disabled: boolean; onChange: (caption: string) => void;
  attachment: SharedMap | null; allowed: boolean; onAllow: (checked: boolean) => void;
}) {
  const t = useLabels();
  const [plans, setPlans] = useState<{ id: string; name: string; text: string; map: string | null }[]>([]);
  const [selected, setSelected] = useState("");
  const [failed, setFailed] = useState(false);
  const plan = plans.find(item => item.id === selected);
  const text = plan && [caption.trim(), plan.text].filter(Boolean).join("\n\n");
  const mapped = plan?.map && [caption.trim(), plan.map].filter(Boolean).join("\n\n");
  if (attachment) return <section className="social-share-route social-map-preview">
    <MapPreview map={attachment}/>
    <p>{t("Ev veya konaklama adresini içeren bir rotayı paylaşma. Notlar, tarihler ve katılımcılar eklenmez.",
      "Avoid sharing home or lodging addresses. Notes, dates and participants are excluded.",
      "Mos ndaj adresën e shtëpisë ose të akomodimit. Shënimet, datat dhe pjesëmarrësit nuk përfshihen.",
      "Nu distribui adresa casei sau a cazării. Notele, datele și participanții sunt excluși.")}</p>
    <label><input type="checkbox" checked={allowed} disabled={disabled} onChange={e=>onAllow(e.currentTarget.checked)}/>
      {t("Gönderiyi görenlerin durakları tam koordinatları ve ziyaret süreleriyle kendi planlarına kaydetmesine izin veriyorum.",
        "I allow viewers to save these stops with exact coordinates and visit durations to their own plans.",
        "Lejoj shikuesit të ruajnë ndalesat me koordinatat e sakta dhe kohëzgjatjen e vizitave në planet e tyre.",
        "Permit celor care văd postarea să salveze opririle cu coordonatele exacte și durata vizitelor în propriile planuri.")}</label>
    <button type="button" className="social-text-button" disabled={disabled} onClick={()=>onChange(attachment.prefix)}>
      {t("Rotayı gönderiden çıkar", "Remove route from post", "Hiqe itinerarin nga postimi", "Elimină traseul din postare")}
    </button>
  </section>;
  if (readSharedItinerary(caption)) return <small className="social-muted">{t(
    "Bu programı gönderiyi görenler kopyalayabilir.", "People who see this post can copy your itinerary.",
    "Kush shikon postimin mund ta kopjojë itinerarin.", "Cei care văd postarea pot copia itinerarul.")}</small>;
  return <details className="social-share-route" onToggle={event => {
    if (!event.currentTarget.open) return;
    const saved = readMapJourneys(ownerId);
    setFailed(!!saved.error);
    setPlans(saved.items.flatMap(item => {
      const text = prepareSharedItinerary(item);
      return text ? [{ id: item.id, name: item.title, text, map: prepareSharedMap(item) }] : [];
    }));
  }}>
    <summary>{t("Rota paylaş", "Share an itinerary", "Ndaj itinerarin", "Distribuie itinerarul")}</summary>
    {failed ? <p role="alert">{t("Rotalar okunamadı.", "Cannot read routes.", "Nuk u lexuan itineraret.", "Nu se pot citi traseele.")}</p>
    : !plans.length ? <p>{t("Paylaşmak için her gününe durak eklediğin kısa bir harita rotası kaydet.", "Save a short map route with stops on each day to share it.", "Ruaj një itinerar të shkurtër me ndalesa çdo ditë.", "Salvează un traseu scurt cu opriri în fiecare zi.")}</p>
    : <>
      <p>{t("Adları paylaş veya haritalı rotayı önce incele.", "Share names only or preview a map itinerary.", "Ndaj vetëm emrat ose shiko itinerarin në hartë.", "Distribuie doar numele sau verifică traseul cu hartă.")}</p>
      <select aria-label={t("Rota seç", "Choose a route", "Zgjidh itinerarin", "Alege un traseu")} disabled={disabled}
        value={selected} onChange={event => setSelected(event.currentTarget.value)}>
        <option value="">{t("Rota seç", "Choose a route", "Zgjidh itinerarin", "Alege un traseu")}</option>
        {plans.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select>
      {text && <><p dir="auto">{plan?.text}</p>
        {text.length > 2200 ? <p role="alert">{t("Açıklamayı kısalt.", "Shorten your caption.", "Shkurto përshkrimin.", "Scurtează descrierea.")}</p>
          : <button type="button" disabled={disabled} className="secondary-wide" onClick={() => onChange(text)}>
            {t("Yalnızca adları ekle", "Add names only", "Shto vetëm emrat", "Adaugă doar numele")}
          </button>}
        {mapped && mapped.length <= 2200
          ? <button type="button" disabled={disabled} className="secondary-wide" onClick={()=>onChange(mapped)}>
            {t("Haritalı rotayı incele", "Review map itinerary", "Shqyrto itinerarin me hartë", "Verifică traseul cu hartă")}
          </button>
          : <p>{t("Bu gönderiye haritalı rota eklenemiyor. Daha kısa bir rota veya açıklama seç.",
            "This map itinerary doesn't fit. Try a shorter route or caption.", "Provo një itinerar ose përshkrim më të shkurtër.", "Încearcă un traseu sau o descriere mai scurtă.")}</p>}
      </>}
    </>}
  </details>;
}

export function CopySocialItinerary({ caption, ownerId }: {caption: string; ownerId?: string | null}) {
  const t = useLabels();
  const {locale} = useI18n();
  const [saved, setSaved] = useState<"done" | "error">();
  const map = readSharedMap(caption);
  const plan = readSharedItinerary(caption);
  if (!map && !plan) return null;
  return <details className="social-share-route social-map-preview">
    <summary>{t("Programı kopyala", "Copy itinerary", "Kopjo itinerarin", "Copiază itinerarul")}</summary>
    {map && <MapPreview map={map}/>}
    {plan && <><strong>{plan.city}</strong>
      <ol>{plan.days.map((day, index) => <li key={index}>{day}</li>)}</ol></>}
    {saved === "done" ? <p role="status">{t("Planlar → Rotalar’a kaydedildi.", "Saved in Plans → Routes.", "U ruajt te Planet → Itineraret.", "Salvat în Planuri → Trasee.")}</p> : <>
      <button type="button" className="secondary-wide" onClick={() => {
        try {
          if (map) saveMapJourney(copySharedMap(caption), ownerId, locale);
          else saveRoutePlan(copySharedItinerary(caption, t("Topluluktan günlük program", "Community itinerary", "Itinerar i komunitetit", "Itinerar din comunitate")), ownerId);
          setSaved("done");
        } catch { setSaved("error"); }
      }}>{map ? t("Düzenlenebilir rota olarak kaydet", "Save as an editable route", "Ruaj si itinerar të redaktueshëm", "Salvează ca traseu editabil")
        : t("Metin olarak planlarıma ekle", "Add to my plans as text", "Shtoje si tekst te planet e mia", "Adaugă la planuri ca text")}</button>
      {saved === "error" && <p role="alert">{t("Kaydedilemedi.", "Could not save.", "Nuk u ruajt.", "Nu s-a putut salva.")}</p>}
    </>}
  </details>;
}
