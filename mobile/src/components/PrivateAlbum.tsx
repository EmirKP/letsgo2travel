import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { addPrivatePhoto, assignPrivatePhoto, clearPrivateAlbum, deletePrivatePhoto, listPrivatePhotos, readPrivatePhoto } from "../lib/privateAlbum";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import "./private-album.css";

const PAGE = 9;

type AlbumTrip = {id:string;title:string;startDate:string|null};
export function PrivateAlbum({ owner, journeys=[] }: { owner: string | null; journeys?: readonly AlbumTrip[] }) {
  const {locale} = useI18n();
  const t = (tr:string,en:string,sq:string,ro:string) => ({tr,en,sq,ro})[locale];
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [page,setPage] = useState<Awaited<ReturnType<typeof listPrivatePhotos>>>();
  const [problem,setProblem] = useState(false);
  const [busy,setBusy] = useState(true);
  const [progress,setProgress] = useState("");
  const [failed,setFailed] = useState<{ total:number; heic:number; inaccessible:number }>();
  const [photo,setPhoto] = useState<{ id:string; image:string }>();
  const [confirm,setConfirm] = useState(false);
  const [group,setGroup] = useState("");
  const limit = Math.max(PAGE,page?.items.length ?? 0);

  const load = useCallback(async (signal:AbortSignal, size:number) => {
    try {
      const next = await listPrivatePhotos(owner,size,group);
      if (!signal.aborted) { setPage(next); setProblem(false); }
    } catch {
      if (!signal.aborted) setProblem(true);
    } finally { if (!signal.aborted) setBusy(false); }
  },[owner,group]);

  useEffect(()=>{
    const controller = new AbortController();
    active.current = controller;
    void load(controller.signal,PAGE);
    return ()=>controller.abort();
  },[load]);

  async function add(files:File[]) {
    const signal = active.current?.signal;
    if (!signal || signal.aborted || busy || !files.length) return;
    setBusy(true);
    setFailed(undefined);
    let skipped = 0;
    let heic = 0;
    let inaccessible = 0;
    // Decode one image at a time to keep peak phone memory bounded.
    for (const [index,file] of files.entries()) {
      if (signal.aborted) return;
      setProgress((index+1)+" / "+files.length);
      try { await addPrivatePhoto(owner,file,signal,group); }
      catch (error) {
        skipped++;
        if (error instanceof Error && error.message === "heic") heic++;
        if (error instanceof Error && error.message === "album-access") inaccessible++;
      }
    }
    if (signal.aborted) return;
    setProgress("");
    if (skipped) setFailed({ total:skipped, heic, inaccessible });
    await load(signal,limit);
  }

  async function openPhoto(id:string) {
    if (busy) return;
    setBusy(true);
    try { setPhoto({id,image:await readPrivatePhoto(owner,id)}); setProblem(false); }
    catch { setProblem(true); }
    finally { setBusy(false); }
  }

  async function remove() {
    const signal = active.current?.signal;
    if (!signal || signal.aborted || busy || !confirm) return;
    setBusy(true);
    try {
      if (photo) await deletePrivatePhoto(owner,photo.id);
      else if (!await clearPrivateAlbum(owner)) throw new Error("album-storage");
      setFailed(undefined);
      setPhoto(undefined);
      setConfirm(false);
      await load(signal,limit);
    } catch {
      setConfirm(false);
      setPhoto(undefined);
      setProblem(true);
      setBusy(false);
    }
  }

  const close = () => { setPhoto(undefined); setConfirm(false); };
  async function assign(journeyId:string) {
    const signal = active.current?.signal;
    if (!photo || !signal || signal.aborted || busy) return;
    setBusy(true);
    try {
      await assignPrivatePhoto(owner,photo.id,journeyId,signal);
      if (!signal.aborted) { close(); await load(signal,limit); }
    } catch { if (!signal.aborted) { close(); setProblem(true); setBusy(false); } }
  }
  const options = journeys.map(j=><option value={j.id} key={j.id}>{j.title}{j.startDate ? " · "+j.startDate : ""}</option>);
  const tripLabel = t("Gezi albümü","Trip album","Albumi i udhëtimit","Albumul călătoriei");
  const show = (size:number) => {
    const signal = active.current?.signal;
    if (!signal || signal.aborted || busy) return;
    setBusy(true);
    void load(signal,size);
  };
  const label = t("Fotoğraflarım","My photos","Fotot e mia","Fotografiile mele");
  const clear = t("Albüm kopyalarını sil","Delete album copies","Fshi kopjet e albumit","Șterge copiile din album");
  const single = t("Albümden sil","Remove from album","Hiq nga albumi","Elimină din album");
  return <section className="mt-private" aria-label={label}>
    <div className="mt-private-header">
      <h3>{label}</h3>
      <input hidden type="file" ref={input} accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple onChange={event=>{
        const files=Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value="";
        void add(files);
      }}/>
      <button type="button" disabled={busy || !page} onClick={()=>input.current?.click()}><Icon name="plus" size={16}/>{t("Fotoğraf ekle","Add photos","Shto foto","Adaugă fotografii")}</button>
    </div>
    <p>{owner ? t("Seçtiğin fotoğrafların kopyaları yalnızca bu cihazda, bu hesaba ait albümde saklanır.",
      "Copies of selected photos stay on this device in this account’s album.",
      "Kopjet e fotove të zgjedhura ruhen vetëm në këtë pajisje, në albumin e kësaj llogarie.",
      "Copiile fotografiilor selectate rămân doar pe acest dispozitiv, în albumul acestui cont.")
      : t("Misafir albümü yalnızca bu cihazda saklanır. Oturum kapalıyken bu cihazı kullanan herkes görebilir.",
        "The guest album stays on this device. Anyone using it while signed out can see the photos.",
        "Albumi i vizitorit ruhet vetëm në këtë pajisje. Kushdo që e përdor pa hyrë në llogari mund t’i shohë fotot.",
        "Albumul de vizitator rămâne pe acest dispozitiv. Oricine îl folosește fără autentificare poate vedea fotografiile.")}</p>
    {!!options.length && <label className="mt-private-trip">{tripLabel}
      <select disabled={busy} value={group} onChange={event=>{
        setBusy(true); setPage(undefined); setFailed(undefined); setGroup(event.target.value);
      }}>
        <option value="">{t("Tüm fotoğraflar","All photos","Të gjitha fotot","Toate fotografiile")}</option>
        {options}
      </select>
    </label>}
    {group && <small>{t("Yeni fotoğraflar seçili geziye eklenir.","New photos go into the selected trip.","Fotot e reja shtohen në udhëtimin e zgjedhur.","Fotografiile noi se adaugă călătoriei selectate.")}</small>}
    {progress && <p role="status">{t("Ekleniyor","Adding","Po shtohen","Se adaugă")} · {progress}</p>}
    {failed && <p role="alert">{t("Eklenemeyen fotoğraf","Photos not added","Foto të pashtuara","Fotografii neadăugate")} · {failed.total}. {failed.heic > 0 && t(
      "HEIC/HEIF fotoğraflar açılamadı. JPEG olarak dışa aktarıp yeniden seç.",
      "HEIC/HEIF photos could not be opened. Export them as JPEG and select them again.",
      "Fotot HEIC/HEIF nuk u hapën. Eksportoji si JPEG dhe zgjidhi përsëri.",
      "Fotografiile HEIC/HEIF nu au putut fi deschise. Exportă-le ca JPEG și selectează-le din nou.")} {failed.inaccessible > 0 && t(
      "Seçili fotoğraflara erişilemedi. Galeriden yeniden seç.",
      "Could not access the selected photos. Select them again from your library.",
      "Fotot e zgjedhura nuk janë të qasshme. Zgjidhi përsëri nga galeria.",
      "Fotografiile selectate nu au putut fi accesate. Alege-le din nou din galerie.")} {failed.total > failed.heic + failed.inaccessible && t(
      "Boş alanı kontrol et veya 12 MB altında bir JPEG seç.",
      "Check storage or choose a JPEG under 12 MB.",
      "Kontrollo hapësirën ose zgjidh një JPEG nën 12 MB.",
      "Verifică spațiul liber sau alege un JPEG sub 12 MB.")}</p>}
    {problem && <div role="alert"><p>{t("Albüm açılamadı.","Album unavailable.","Albumi nuk hapet.","Album indisponibil.")}</p>
      <button type="button" disabled={busy} onClick={()=>show(limit)}>{t("Tekrar dene","Retry","Provo sërish","Reîncearcă")}</button></div>}
    {!!page?.items.length && <>
      <div className="mt-private-grid">
        {page.items.map(({id,preview},index)=><button type="button" aria-haspopup="dialog" aria-label={label+" · "+(index+1)} key={id} disabled={busy}
          onClick={()=>void openPhoto(id)}><img alt="" width={300} height={300} loading="lazy" decoding="async" src={preview}/></button>)}
      </div>
      {page.more && <button type="button" className="secondary-wide" disabled={busy} onClick={()=>show(limit+PAGE)}>{t("Daha fazla göster","Show more","Shfaq më shumë","Arată mai mult")}</button>}
      {!group && <button className="mt-private-clear" type="button" disabled={busy} aria-haspopup="dialog" onClick={()=>setConfirm(true)}>{clear}</button>}
    </>}
    {(photo || confirm) && <Sheet open className="mt-private-viewer" role={confirm ? "alertdialog":"dialog"}
      title={confirm ? photo ? single : clear : label} onClose={close} dismissible={!busy}>
      {photo && <img src={photo.image} alt={t("Seçtiğin fotoğraf","Selected photo","Fotoja e zgjedhur","Fotografia selectată")}/>}
      {photo && !confirm && !!options.length && <label className="mt-private-trip">{tripLabel}
        <select disabled={busy} value={page?.items.find(row=>row.id===photo.id)?.journeyId || ""} onChange={event=>void assign(event.target.value)}>
          <option value="">{t("Geziye bağlı değil","Unassigned","Pa udhëtim","Fără călătorie")}</option>
          {options}
        </select>
      </label>}
      {confirm ? <>
        <p role="alert">{photo ? t("Yalnızca bu kopya silinecek. Orijinali telefonunda kalır.","Only this copy will be removed. The original stays on your phone.","Fshihet vetëm kjo kopje. Origjinali mbetet në telefon.","Se șterge doar această copie. Originalul rămâne pe telefon.")
          : t("Bu albümdeki tüm kişisel kopyalar silinecek. Orijinal fotoğraflar telefonunda kalır.","All personal copies in this album will be removed. Originals stay on your phone.","Fshihen të gjitha kopjet personale në këtë album. Origjinalet mbeten në telefon.","Se șterg toate copiile personale din album. Originalele rămân pe telefon.")}</p>
        <button className="secondary-wide" type="button" disabled={busy} onClick={()=>setConfirm(false)}>{t("Vazgeç","Cancel","Anulo","Anulează")}</button>
        <button className="mt-private-delete" type="button" disabled={busy} onClick={()=>void remove()}>{t("Sil","Delete","Fshi","Șterge")}</button>
      </> : <button className="mt-private-delete" type="button" onClick={()=>setConfirm(true)}>{single}</button>}
    </Sheet>}
  </section>;
}
