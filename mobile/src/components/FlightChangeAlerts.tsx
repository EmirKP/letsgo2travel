import { useEffect, useRef, useState } from "react";
import { requestJson } from "../lib/api";
import { isIOSNative } from "../lib/capacitor";
import { useI18n } from "../lib/i18n";

const messages = {
  tr: { on: "Uçuş değişikliklerini bildir", off: "Uçuş bildirimlerini kapat", info: "Bu uçuşun kapı, saat ve durum değişikliklerini hesabındaki açık Canlı Etkinliklerde bildir. Bilgiler gecikebilir.", failed: "Tercih doğrulanamadı. Tekrar dene." },
  en: { on: "Notify me of flight changes", off: "Turn off flight alerts", info: "Notify me about this flight’s gate, time and status changes on my account’s active Live Activities. Updates may be delayed.", failed: "Could not confirm your preference. Try again." },
  sq: { on: "Më njofto për ndryshimet", off: "Çaktivizo njoftimet e fluturimit", info: "Më njofto për ndryshimet e portës, orarit dhe statusit të këtij fluturimi në aktivitetet e drejtpërdrejta të llogarisë sime. Përditësimet mund të vonohen.", failed: "Zgjedhja nuk u konfirmua. Provo përsëri." },
  ro: { on: "Anunță-mă despre modificări", off: "Dezactivează alertele de zbor", info: "Anunță-mă despre schimbările de poartă, oră și stare ale acestui zbor în activitățile live ale contului meu. Actualizările pot întârzia.", failed: "Preferința nu a putut fi confirmată. Încearcă din nou." },
};
type Preference = { enabled: boolean; available: boolean };
const checkLabel = {
  tr: "Uçuş bildirimlerini kontrol et", en: "Check flight alerts",
  sq: "Kontrollo njoftimet e fluturimit", ro: "Verifică alertele de zbor",
};

export default function FlightChangeAlerts({ tripId, accessToken }: { tripId: string; accessToken: string }) {
  const { locale } = useI18n();
  const [state, setState] = useState<Preference | "unknown" | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const session = useRef<AbortController | null>(null);
  const copy = messages[locale];
  useEffect(() => {
    if (!isIOSNative()) return;
    const controller = new AbortController();
    session.current = controller;
    setState(null);
    setFailed(false);
    setSaving(false);
    void preference(tripId, accessToken, controller.signal).then(value => {
      if (!controller.signal.aborted) setState(value);
    }).catch(() => { if (!controller.signal.aborted) setState("unknown"); });
    return () => controller.abort();
  }, [tripId, accessToken]);

  if (!state || (state !== "unknown" && !state.enabled && !state.available)) return null;
  async function toggle() {
    const signal = session.current?.signal;
    if (!signal || signal.aborted || saving || !state) return;
    setSaving(true);
    setFailed(false);
    try {
      const next = await preference(tripId, accessToken, signal, state === "unknown" ? undefined : !state.enabled);
      if (!signal.aborted) setState(next);
    } catch {
      if (signal.aborted || state === "unknown") return;
      // A lost write response can mean the server already changed consent.
      // Only read it back. Never retry a preference change automatically.
      try {
        const next = await preference(tripId, accessToken, signal);
        if (!signal.aborted) {
          setState(next);
          setFailed(next.enabled === state.enabled);
        }
      } catch {
        if (!signal.aborted) setState("unknown");
      }
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }
  return <div>
    {state !== "unknown" && <p className="form-hint">{copy.info}</p>}
    <button type="button" className="secondary-wide" disabled={saving} aria-busy={saving} onClick={toggle}>
      {state === "unknown" ? checkLabel[locale] : state.enabled ? copy.off : copy.on}
    </button>
    {(failed || (state === "unknown" && !saving)) && <p role="alert" className="form-hint">{copy.failed}</p>}
  </div>;
}

async function preference(tripId: string, accessToken: string, signal: AbortSignal, enabled?: boolean) {
  const response = await requestJson<Preference & { protocol: number }>("/api/cockpit/flight-trips/alerts", {
    method: "POST", cache: "no-store", headers: { Authorization: `Bearer ${accessToken}`, "X-Flight-Lookup-Version": "3" },
    body: enabled === undefined ? { tripId } : { tripId, enabled }, signal, timeoutMs: 11000,
  });
  if (response.protocol !== 3 || typeof response.available !== "boolean" || typeof response.enabled !== "boolean"
    || (enabled !== undefined && response.enabled !== enabled)) throw new Error("flight-preference-unconfirmed");
  return response;
}
