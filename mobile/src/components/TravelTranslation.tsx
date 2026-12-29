import { useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { TRANSLATION_LANGUAGES, languagePair, translationLanguageOptions, prepareTranslation, translationStatus, translateOffline } from "../lib/offlineTranslation";
import type { TranslationStatus } from "../lib/offlineTranslation";
import { isIOSNative } from "../lib/capacitor";
import { copySupportText } from "../lib/native";
import { initializeAndroidDeviceStorage } from "../lib/androidDeviceStorage";
import { deleteSavedTranslation, MAX_SAVED_TRANSLATIONS, onSavedTranslationsChanged, pendingTranslationChanges, readSavedTranslationState, resetSavedTranslations, saveTranslation } from "../lib/savedTranslations";
import type { TranslationCard } from "../lib/savedTranslations";
import { Sheet } from "./Sheet";
import { onAccountResume } from "../lib/accountResume";
import "./travel-translation.css";

const languageName = (code: string) => TRANSLATION_LANGUAGES.find(([value]) => value === code)?.[1] || code;
type CardNotice = "saved" | "deleted" | "reset" | "full" | "saveFailed" | "deleteFailed" | "resetFailed";
function cardMessage(notice: CardNotice, copy: ReturnType<typeof useI18n>["copy"]) {
  switch (notice) {
    case "saved": return copy("Çeviri bu cihaza kaydedildi.", "Translation saved on this device.");
    case "deleted": return copy("Kaydedilen çeviri silindi.", "Saved translation deleted.");
    case "reset": return copy("Çeviri kayıtları sıfırlandı.", "Translation cards reset.", "Përkthimet e ruajtura u rivendosën.");
    case "full": return copy("Kayıt sınırına ulaştın. Yeni çeviri eklemek için bir kaydı sil.", "Your saved cards are full. Delete one before adding another.");
    case "saveFailed": return copy("Çeviri kaydedilemedi. Cihaz depolamasını kontrol et; önceki kayıtların korunuyor.", "Could not save. Check device storage; your previous cards are preserved.");
    case "deleteFailed": return copy("Kayıt silinemedi. Tekrar dene.", "Could not delete the card. Try again.");
    case "resetFailed": return copy("Kayıtlar sıfırlanamadı. Cihaz depolamasını kontrol et.", "Cards could not be reset. Check device storage.", "Kartat nuk u rivendosën. Kontrollo ruajtjen e pajisjes.");
  }
}

export function TravelTranslation({ onPhrases, destinationCountry = "" }: { onPhrases: () => void; destinationCountry?: string }) {
  const { copy, locale } = useI18n();
  const languages = translationLanguageOptions();
  // A suggestion only seeds a new editor. Never replace a typed draft or a
  // manually selected pair when the parent rerenders.
  const initialPair = destinationCountry ? languagePair(destinationCountry, locale, languages) : undefined;
  const [source, setSource] = useState(initialPair?.source ?? "tr");
  const [target, setTarget] = useState(initialPair?.target ?? "en");
  const [stored, setStored] = useState(readSavedTranslationState);
  // A native write may finish after leaving this tool and opening it again.
  // Keep the current cards usable and re-read only if a write was pending.
  const [pendingAtOpen] = useState(pendingTranslationChanges);
  useEffect(() => {
    if (!pendingAtOpen) return;
    let closed = false;
    void pendingAtOpen.then(() => {
      if (!closed) setStored(readSavedTranslationState());
    });
    return () => { closed = true; };
  }, [pendingAtOpen]);
  const saved = stored.items;
  const [text, setText] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [reuse, setReuse] = useState<{ card: TranslationCard; revision: number } | null>(null);
  const [shown, setShown] = useState<TranslationCard | null>(null);
  const [notice, setNotice] = useState<CardNotice | null>(null);
  const [writing, setWriting] = useState(false);
  const draftRevision = useRef(0);
  function changeDraft() {
    draftRevision.current++;
    setNotice(null);
  }
  const [pendingDelete, setPendingDelete] = useState("");
  const editorRef = useRef<HTMLDivElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const savedHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => onSavedTranslationsChanged(next => {
    setStored(next);
    setPendingDelete("");
    setResetOpen(false);
    setNotice(null);
  }), []);
  useEffect(() => {
    if (pendingDelete) cancelDelete.current?.focus();
  }, [pendingDelete]);
  useEffect(() => {
    // A successful reset removes the sheet's usual return button.
    if (notice === "deleted" || notice === "reset") savedHeading.current?.focus();
    if (notice === "deleteFailed") cancelDelete.current?.focus();
  }, [notice]);
  async function save(card: TranslationCard) {
    if (writing) return;
    const revision = draftRevision.current;
    setWriting(true);
    setNotice(null);
    try {
      setStored({ items: await saveTranslation(card), error: null });
      if (revision === draftRevision.current) setNotice("saved");
    } catch (error) {
      setStored(readSavedTranslationState());
      setNotice(error instanceof Error && error.message === "full" ? "full" : "saveFailed");
    } finally { setWriting(false); }
  }
  async function remove(id: string) {
    if (writing) return;
    setWriting(true);
    setNotice(null);
    try {
      setStored({ items: await deleteSavedTranslation(id), error: null });
      setPendingDelete("");
      setNotice("deleted");
    } catch {
      setStored(readSavedTranslationState());
      setNotice("deleteFailed");
    } finally { setWriting(false); }
  }
  async function reload() {
    await initializeAndroidDeviceStorage().catch(() => {});
    setStored(readSavedTranslationState());
  }
  async function reset() {
    if (writing) return;
    setWriting(true);
    setNotice(null);
    try {
      const removed = await resetSavedTranslations({ onlyIfCorrupt: true });
      setStored(readSavedTranslationState());
      setResetOpen(false);
      setPendingDelete("");
      setNotice(removed ? "reset" : null);
    } catch {
      setNotice("resetFailed");
    } finally { setWriting(false); }
  }
  function showCard(card: TranslationCard, trigger: HTMLButtonElement) {
    // A tap in WebKit may leave focus on the screen, not on this card.
    // Give the sheet a meaningful focus target to return to on dismissal.
    trigger.focus({ preventScroll: true });
    setShown(card);
  }
  function reuseCard(card: TranslationCard) {
    changeDraft();
    setSource(card.source);
    setTarget(card.target);
    setText(card.text);
    setReuse((previous) => ({ card, revision: (previous?.revision || 0) + 1 }));
  }
  useEffect(() => {
    if (!reuse) return;
    // Wait for the new editor to mount. Focus the first line without opening
    // the keyboard or leaving keyboard navigation down in the saved list.
    const start = editorRef.current?.querySelector<HTMLElement>('[role="status"]');
    start?.focus({ preventScroll: true });
    start?.scrollIntoView({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "instant" : "smooth" });
  }, [reuse]);
  return (
    <section className="ta-panel ta-form ta-translation">
      <h2>{copy("Çevrimdışı çeviri", "Offline translation")}</h2>
      <p>{copy("Önce dil paketlerini internet bağlantısıyla hazırla. Sonraki metin çevirileri cihazında yapılır; metnin sunucuya gönderilmez.", "Prepare language packs while connected. Subsequent translations run on your device; your text is not sent to a server.")}</p>
      <div className="ta-field-pair">
        {(["source", "target"] as const).map((kind) => (
          <label key={kind}>
            {kind === "source" ? copy("Kaynak dil", "From") : copy("Hedef dil", "To")}
            <select value={kind === "source" ? source : target} onChange={(event) => {
              changeDraft();
              (kind === "source" ? setSource : setTarget)(event.target.value);
              setReuse(null);
            }}>
              {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        ))}
      </div>
      <button type="button" className="secondary-wide" onClick={() => { changeDraft(); setSource(target); setTarget(source); setReuse(null); }}>
        {copy("Dilleri değiştir", "Swap languages")}
      </button>
      <div ref={editorRef} className="ta-form ta-translation-editor">
        <TranslationEditor key={`${source}:${target}:${reuse?.revision || 0}`} source={source} target={target} text={text} onTextChange={value => { changeDraft(); setText(value); }} initial={reuse?.card} writing={writing} onSave={save} onShow={showCard} />
      </div>
      {notice && notice !== "resetFailed" && notice !== "deleteFailed" && <p className="ta-translation-notice" role={notice === "saveFailed" || notice === "full" ? "alert" : "status"}>{cardMessage(notice, copy)}</p>}
      {isIOSNative() && <p className="ta-muted">{copy("iOS 18 veya üzeri gerekir. Dil desteği cihazın sistemine bağlıdır. Paketleri Ayarlar → Uygulamalar → Çeviri bölümünden yönetebilirsin.", "Requires iOS 18 or later. Language support depends on your system. Manage packs in Settings → Apps → Translate.")}</p>}
      <button type="button" className="secondary-wide" onClick={onPhrases}>{copy("Hazır seyahat ifadelerini aç", "Open travel phrase cards")}</button>
      <section className="ta-translation-saved" aria-label={copy("Kaydedilen çeviriler", "Saved translations")}>
        <h3 ref={savedHeading} tabIndex={-1}>{copy("Kaydedilen çeviriler", "Saved translations")} <small>{saved.length}/{MAX_SAVED_TRANSLATIONS}</small></h3>
        {stored.error && <div className="ta-warning" role="alert"><p>{stored.error === "corrupt"
          ? copy("Bazı çeviri kayıtları okunamıyor. Okunabilen kartlar aşağıda; mevcut kayıtların üzerine yazılmadı. Yeni kayıt için veriyi kontrol et veya onaylayarak sıfırla.", "Some translation cards cannot be read. Readable cards are below; existing data has not been overwritten. Check the data or confirm a reset before saving new cards.", "Disa përkthime të ruajtura nuk lexohen. Kartat e lexueshme janë më poshtë; të dhënat nuk u mbishkruan. Kontrolloji ose konfirmo rivendosjen përpara se të ruash karta të reja.")
          : copy("Cihaz depolamasına erişilemiyor. Tekrar deneyebilirsin; kayıtların değiştirilmedi.", "Device storage is unavailable. Try again; your saved data has not been changed.", "Ruajtja në pajisje nuk është e disponueshme. Provo sërish; të dhënat nuk u ndryshuan.")}</p>
          <button type="button" className="secondary-wide" onClick={() => void reload()}>{copy("Kayıtları yeniden oku", "Reload saved cards", "Ringarko kartat e ruajtura")}</button>
          {stored.error === "corrupt" && <button type="button" className="secondary-wide" disabled={writing} onClick={() => { setNotice(null); setResetOpen(true); }}>{copy("Çeviri kayıtlarını sıfırla", "Reset translation cards", "Rivendos përkthimet e ruajtura")}</button>}
        </div>}
        <p className="ta-muted">{copy("Yalnız Kaydet dediğin çeviriler bu cihazda kalır. Hesabına aktarılmaz; uygulama verilerini temizlemek kayıtları siler.", "Only translations you choose to save stay on this device. They do not sync to your account; clearing app data removes them.")}</p>
        {!saved.length && <p className="ta-empty">{copy("Tekrar kullanacağın bir çeviriyi kaydet. Yolculukta internetsiz açıp büyük yazıyla gösterebilirsin.", "Save a translation you will use again. Open it offline and show it in large text while travelling.")}</p>}
        {saved.map((card) => (
          <article className="ta-card" key={card.id}>
            <small>{languageName(card.source)} → {languageName(card.target)}</small>
            <p className="ta-preserve ta-translation-original" lang={card.source} dir="auto">{card.text}</p>
            <p className="ta-preserve" lang={card.target} dir="auto"><strong>{card.translation}</strong></p>
            <div className="ta-actions">
              <button type="button" onClick={event => showCard(card, event.currentTarget)}>{copy("Büyük göster", "Show large")}</button>
              <button type="button" onClick={() => reuseCard(card)}>{copy("Tekrar kullan", "Use again")}</button>
              <button type="button" disabled={writing} aria-expanded={pendingDelete === card.id} onClick={event => { deleteTrigger.current = event.currentTarget; setNotice(null); setPendingDelete(card.id); }}>{copy("Sil", "Delete")}</button>
            </div>
            {pendingDelete === card.id && <div className="ta-translation-confirm" role="group" aria-labelledby={`delete-translation-${card.id}`}>
              <p id={`delete-translation-${card.id}`}>{copy("Bu çeviri cihazından silinsin mi?", "Delete this translation from your device?")}</p>
              {notice === "deleteFailed" && <p role="alert" className="ta-translation-notice">{cardMessage(notice, copy)}</p>}
              <div className="ta-actions">
                <button type="button" ref={cancelDelete} disabled={writing} onClick={() => { setPendingDelete(""); deleteTrigger.current?.focus(); }}>{copy("Vazgeç", "Cancel")}</button>
                <button type="button" disabled={writing} onClick={() => remove(card.id)}>{copy("Evet, sil", "Yes, delete")}</button>
              </div>
            </div>}
          </article>
        ))}
      </section>
      <Sheet open={!!shown} title={copy("Çeviriyi göster", "Show translation")} onClose={() => setShown(null)} size="large">
        {shown && <LargeTranslation key={`${shown.source}:${shown.target}:${shown.text}:${shown.translation}`} card={shown} />}
      </Sheet>
      <Sheet open={resetOpen} dismissible={!writing} title={copy("Çeviri kayıtlarını sıfırla", "Reset translation cards", "Rivendos përkthimet e ruajtura")} onClose={() => setResetOpen(false)}>
        <p>{copy("Okunabilenler dahil bu cihazdaki tüm kayıtlı çeviriler silinecek. Yazdığın taslak ve indirilmiş dil paketleri korunur.", "All saved translations on this device, including readable cards, will be deleted. Your draft and downloaded language packs are kept.", "Të gjitha përkthimet e ruajtura në këtë pajisje, përfshirë kartat e lexueshme, do të fshihen. Drafti dhe paketat e gjuhëve ruhen.")}</p>
        {notice === "resetFailed" && <p role="alert" className="ta-translation-notice">{cardMessage(notice, copy)}</p>}
        <button type="button" className="secondary-wide" disabled={writing} onClick={() => setResetOpen(false)}>{copy("Vazgeç", "Cancel", "Anulo")}</button>
        <button type="button" className="primary-wide" disabled={writing} onClick={() => void reset()}>{copy("Evet, kayıtlı çevirileri sil", "Yes, delete saved translations", "Po, fshi përkthimet e ruajtura")}</button>
      </Sheet>
    </section>
  );
}

const canDownload = () => typeof navigator === "undefined" || navigator.onLine !== false;

function TranslationEditor({ source, target, text, onTextChange, initial, writing, onSave, onShow }: {
  source: string; target: string; text: string; onTextChange: (text: string) => void; initial?: TranslationCard;
  writing: boolean;
  onSave: (card: TranslationCard) => void; onShow: (card: TranslationCard, trigger: HTMLButtonElement) => void;
}) {
  const { copy, locale } = useI18n();
  const [status, setStatus] = useState<TranslationStatus | "checking" | "check-failed">("checking");
  const [result, setResult] = useState<TranslationCard | null>(initial || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [online, setOnline] = useState(canDownload);
  const [statusReload, setStatusReload] = useState(0);
  const active = useRef(true);
  const running = useRef(false);
  const revision = useRef(0);
  const statusRevision = useRef(0);
  // Results retain the exact text/pair that produced them. Never save against a changed draft.
  const current = result?.source === source && result.target === target && result.text === text.trim() ? result : null;
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setOnline(canDownload());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; revision.current++; statusRevision.current++; };
  }, [source, target]);
  useEffect(() => {
    // Reconnecting can queue a background status refresh right before the
    // user starts a translation. That refresh must not cancel the operation.
    if (source === target || running.current) return;
    const check = ++statusRevision.current;
    void translationStatus(source, target).then((s) => { if (active.current && check === statusRevision.current) setStatus(s); }).catch(() => { if (active.current && check === statusRevision.current) setStatus("check-failed"); });
    return () => { statusRevision.current++; };
  }, [source, target, statusReload]);
  useEffect(() => onAccountResume(() => {
    if (!running.current) setStatusReload(value => value + 1);
  }), []);
  function recheck() {
    setStatus("checking");
    setStatusReload(value => value + 1);
  }
  async function run(prepare: boolean) {
    if (running.current || source === target || (prepare && !canDownload())) return;
    running.current = true;
    statusRevision.current++;
    const operation = ++revision.current;
    const input = text.trim();
    setBusy(true);
    setError(false);
    // Checking or preparing a model must not discard a result that still
    // matches this exact draft, even if the native operation fails.
    try {
      if (prepare) {
        const next = await prepareTranslation(source, target, locale);
        if (active.current && operation === revision.current) setStatus(next);
      } else {
        const translation = await translateOffline(source, target, input, locale);
        if (active.current && operation === revision.current) setResult({ source, target, text: input, translation });
      }
    } catch {
      if (active.current && operation === revision.current) {
        setError(true);
        recheck();
      }
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  }
  return <>
    <p role="status" tabIndex={-1}>{source === target
      ? copy("Çeviri için iki farklı dil seç.", "Choose two different languages to translate.", "Zgjidh dy gjuhë të ndryshme për përkthim.")
      : status === "checking" ? copy("Dil desteği kontrol ediliyor…", "Checking language support…")
      : status === "check-failed" ? copy("Dil paketlerinin durumu kontrol edilemedi. Metnin korunuyor; yeniden dene.", "Language pack status could not be checked. Your text is kept; try again.", "Gjendja e paketave të gjuhëve nuk u kontrollua. Teksti ruhet; provo sërish.")
      : status === "installed" ? copy("Dil paketleri hazır. İnternetsiz çevirebilirsin.", "Language packs ready. You can translate offline.")
      : status === "supported" && !online ? copy("Dil paketlerini indirmek için internete bağlan. Kayıtlı çevirilerini kullanabilirsin.", "Connect to the internet to download language packs. Saved translations are still available.", "Lidhu me internetin për të shkarkuar paketat e gjuhëve. Përkthimet e ruajtura janë ende të disponueshme.")
      : status === "supported" ? copy("Bu dil çifti için paket indirmek gerekiyor. Wi-Fi kullan; indirme birkaç dakika sürebilir.", "This language pair needs a download. Use Wi-Fi; this can take several minutes.")
      : copy("Bu cihazda bu dil çifti için çevrimdışı çeviri kullanılamıyor. Hazır ifadeleri veya kayıtlı çevirilerini kullanabilir ya da başka bir dil çifti seçebilirsin.", "Offline translation is unavailable for this language pair on this device. Use phrase cards or saved translations, or choose another pair.")}</p>
    {status === "supported" && <button type="button" className="primary-wide" disabled={busy || !online} onClick={() => void run(true)}>{busy ? copy("Paket hazırlanıyor…", "Preparing pack…") : copy("Dil paketlerini indir", "Download language packs")}</button>}
    {source !== target && (isIOSNative() || status === 'installed' || status === 'supported' || status === 'check-failed' || error) && <button type="button" className="secondary-wide" disabled={busy || status === 'checking'} onClick={recheck}>{copy('Paket durumunu kontrol et', 'Check language packs', 'Kontrollo paketat e gjuhëve')}</button>}
    <label>{copy("Çevrilecek metin", "Text to translate")}
      <textarea rows={4} maxLength={2000} value={text} disabled={busy} lang={source} dir="auto" onChange={(event) => { revision.current++; onTextChange(event.target.value); setResult(null); setError(false); }} />
    </label>
    <small>{text.length}/2000</small>
    <button className="primary-wide" disabled={busy || status !== "installed" || !text.trim() || source === target} onClick={() => void run(false)}>{busy ? copy("İşleniyor…", "Working…") : copy("Cihazda çevir", "Translate on device")}</button>
    {error && <p role="alert" className="ta-warning">{copy("İşlem tamamlanamadı. Paket durumunu yeniden kontrol ediyoruz; metnin korunuyor.", "Could not complete. Rechecking language packs; your text is kept.", "Veprimi nuk u krye. Po rikontrollohen paketat; teksti ruhet.")}</p>}
    {current && <article className="ta-card" aria-live="polite">
      <h3>{copy("Çeviri", "Translation")}</h3>
      <p className="ta-preserve" lang={target} dir="auto">{current.translation}</p>
      <small>{copy("Otomatik çeviri hata içerebilir.", "Automatic translations may contain errors.")}</small>
      <div className="ta-actions">
        <button type="button" disabled={writing} onClick={() => onSave(current)}>{copy("Cihaza kaydet", "Save on device")}</button>
        <button type="button" onClick={event => onShow(current, event.currentTarget)}>{copy("Büyük göster / kopyala", "Show large / copy")}</button>
      </div>
    </article>}
  </>;
}

function LargeTranslation({ card }: { card: TranslationCard }) {
  const { copy } = useI18n();
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState(false);
  return <div className="ta-translation-large">
    <p className="ta-translation-language">{languageName(card.target)}</p>
    <p className="ta-translation-display" lang={card.target} dir="auto">{card.translation}</p>
    <p className="ta-translation-original" lang={card.source} dir="auto">{card.text}</p>
    <p className="ta-muted">{copy("Otomatik çeviri hata içerebilir.", "Automatic translations may contain errors.")}</p>
    <button type="button" className="primary-wide" onClick={() => void copySupportText(card.translation).then((copied) => {
      setManual(!copied);
      setNotice(copied ? copy("Çeviri kopyalandı.", "Translation copied.") : copy("Aşağıdaki metne dokunup seçerek kopyalayabilirsin.", "Tap and select the text below to copy it."));
    })}>{copy("Çeviriyi kopyala", "Copy translation")}</button>
    {notice && <p role="status">{notice}</p>}
    {manual && <label>{copy("Kopyalanacak çeviri", "Translation to copy")}<textarea readOnly value={card.translation} lang={card.target} dir="auto" onFocus={(event) => event.currentTarget.select()} /></label>}
  </div>;
}
