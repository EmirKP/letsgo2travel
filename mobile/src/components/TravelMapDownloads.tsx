import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Coordinates, Place } from '../../../lib/travel-assistant/types';
import type { OfflineMapPack } from '../../../lib/travel-assistant/offline-map';
import { OPEN_MAP_MAX_BYTES } from '../../../lib/maps/open-map-resources';
import {
  deleteOpenMapPack, downloadOpenMapRegion, listOpenMapPacks, readOpenMapPack, subscribeOpenMapPacks,
  type OpenMapPack, type OpenMapDownload,
} from '../lib/openMapOffline';
import { readOfflineMaps } from '../lib/offlineMaps';
import { useI18n } from '../lib/i18n';
import { formatAppDate } from '../lib/localeFormatting';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import './travel-map-downloads.css';

type DownloadProps = {
  online: boolean; center: Coordinates; places: Place[]; name: string;
  onOpenPack: (pack: OpenMapPack) => void;
  onOpenLegacy: (pack: OfflineMapPack) => void;
};
const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(bytes < 1_000_000 ? 2 : 1)} MB`;

// Only move enough to clear the app bars. A slow storage read must not
// pull the user back from a different part of the page.
function reveal(target: HTMLElement) {
  if (!target.isConnected || target.closest('[inert]')) return;
  const rect = target.getBoundingClientRect();
  const top = (document.querySelector('.shared-topbar')?.getBoundingClientRect().bottom ?? 0) + 8;
  const bottom = (document.querySelector('.bottom-nav')?.getBoundingClientRect().top ?? window.innerHeight) - 8;
  const shift = rect.top < top ? rect.top - top : Math.min(rect.top - top, Math.max(0, rect.bottom - bottom));
  if (Math.abs(shift) > 1) window.scrollBy({ top: shift, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

export function TravelMapDownloads({ online, center, places, name, onOpenPack, onOpenLegacy }: DownloadProps) {
  const { copy, locale } = useI18n(), headingId = useId();
  const [packs, setPacks] = useState<OpenMapDownload[]>([]);
  const [legacy] = useState(readOfflineMaps);
  const [loading, setLoading] = useState(true), [listError, setListError] = useState('');
  const [radius, setRadius] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false), [opening, setOpening] = useState('');
  const [progress, setProgress] = useState({ bytes: 0, count: 0, name: '' });
  const [status, setStatus] = useState(''), [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<OpenMapDownload | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [openFailure, setOpenFailure] = useState<{id: string; text: string} | null>(null);
  const [deleteError, setDeleteError] = useState(''), [listNotice, setListNotice] = useState('');
  const section = useRef<HTMLElement>(null), listNoticeRef = useRef<HTMLParagraphElement>(null);
  const pending = useRef<'open' | 'delete' | null>(null);
  const controller = useRef<AbortController | null>(null), alive = useRef(true), listRevision = useRef(0);
  const currentName = name.trim() || copy('Haritadaki bölge', 'Current map region', 'Zona në hartë');
  const unavailableText = copy('Bu harita açılamadı. Tekrar indirmeyi deneyebilirsin.', 'This map could not be opened. Try downloading it again.', 'Kjo hartë nuk u hap. Provo ta shkarkosh sërish.');
  const currentPackId = `${center.latitude.toFixed(3)}:${center.longitude.toFixed(3)}:${radius}`;
  const hasOnlinePlaces = useMemo(() => places.some(place => place.id.startsWith('apple/')), [places]);
  const atLimit = packs.length >= 3 && !packs.some(pack => pack.id === currentPackId);

  // A single region can fetch hundreds of tiles. Do not reformat every
  // existing map's date for every progress event.
  const dates = useMemo(() => {
    const day = (value: string) => formatAppDate(new Date(value), locale, { day: 'numeric', month: 'short' });
    return { current: packs.map(p => 'unavailable' in p ? '' : day(p.createdAt)), legacy: legacy.map(p => day(p.downloadedAt)) };
  }, [packs, legacy, locale]);

  useLayoutEffect(() => {
    const root = section.current;
    if (!root || loading) return;
    const first = root.querySelector<HTMLElement>('.tmd-open-pack, .tmd-legacy button');
    if (!first || root.getBoundingClientRect().top < 0) return;
    const scroll = window.scrollY;
    const frame = requestAnimationFrame(() => {
      if (window.scrollY === scroll && !root.contains(document.activeElement)) reveal(first);
    });
    return () => cancelAnimationFrame(frame);
  }, [loading]);

  useLayoutEffect(() => {
    const target = listNotice ? listNoticeRef.current : section.current?.querySelector<HTMLElement>('.tmd-packs [role="alert"]');
    if (!target) return;
    if (listNotice) target.focus({ preventScroll: true });
    reveal(target);
  }, [listNotice, openFailure]);

  // Completing a download may insert a new row above the form. Keep the
  // result above the bottom bar if the user is still at the download button.
  useLayoutEffect(() => {
    if (busy || (!status && !error)) return;
    const action = section.current?.querySelector('.tmd-download-button');
    const message = action?.nextElementSibling;
    if (!action || !(message instanceof HTMLElement)) return;
    const rect = action.getBoundingClientRect();
    if (rect.top < window.innerHeight && rect.bottom > 0) reveal(message);
  }, [status, error, busy, packs]);

  async function refresh() {
    const revision = ++listRevision.current;
    try {
      const next = await listOpenMapPacks(true);
      if (alive.current && revision === listRevision.current) {
        setPacks(next); setListError(''); setLoading(false);
        return next;
      }
    } catch {
      if (alive.current && revision === listRevision.current) {
        setLoading(false);
        setListError(copy('İndirilen haritalar okunamadı. Mevcut indirmeler silinmedi.', 'Downloaded maps could not be read. Existing downloads were not deleted.', 'Hartat e shkarkuara nuk u lexuan. Shkarkimet ekzistuese nuk u fshinë.'));
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    void refresh();
    const unsubscribe = subscribeOpenMapPacks(() => { void refresh(); });
    return () => { alive.current = false; listRevision.current++; controller.current?.abort(); unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!online) controller.current?.abort('offline');
  }, [online]);

  async function download() {
    if (!online || controller.current || pending.current || confirmDelete || atLimit || listError || loading) return;
    const request = new AbortController(); controller.current = request;
    setListNotice(''); setOpenFailure(null);
    setBusy(true); setError(''); setStatus(''); setProgress({ bytes: 0, count: 0, name: currentName });
    try {
      const completed = await downloadOpenMapRegion({ center: { ...center }, name: currentName, radiusKm: radius, places,
        signal: request.signal, onProgress: (bytes, count) => {
          if (alive.current && controller.current === request && !request.signal.aborted) setProgress({ bytes, count, name: currentName });
        } });
      if (!alive.current || controller.current !== request) return;
      setStatus(copy(`${completed.name} indirildi · ${megabytes(completed.bytes)}`, `${completed.name} downloaded · ${megabytes(completed.bytes)}`, `${completed.name} u shkarkua · ${megabytes(completed.bytes)}`));
      // The store notifies all subscribers after committing the region.
    } catch (failure) {
      if (!alive.current || controller.current !== request) return;
      const code = failure instanceof Error ? failure.message : '';
      if (code === 'pack_limit') void refresh();
      if (request.signal.aborted && request.signal.reason !== 'offline') setStatus(copy('İndirme iptal edildi. Önceki haritaların duruyor.', 'Download cancelled. Your previous maps are preserved.', 'Shkarkimi u anulua. Hartat e mëparshme ruhen.'));
      else setError(code === 'pack_limit'
        ? copy('En fazla 3 bölge saklayabilirsin. Yeni bir bölge için önce birini kaldır.', 'You can keep up to 3 regions. Remove one before adding another.', 'Mund të ruash deri në 3 zona. Hiq një para se të shtosh një tjetër.')
        : code === 'area_too_large'
          ? copy('Bu bölge 50 MB sınırını aşıyor. Daha küçük bir alan seçip tekrar dene. Önceki haritaların duruyor.', 'This region exceeds 50 MB. Select a smaller area and retry. Your previous maps are preserved.', 'Kjo zonë tejkalon 50 MB. Zgjidh një zonë më të vogël dhe provo sërish. Hartat e mëparshme ruhen.')
          : copy('İndirme tamamlanamadı. Bağlantını ve cihaz alanını kontrol edip tekrar dene. Önceki haritaların duruyor.', 'Download could not finish. Check your connection and device storage, then retry. Your previous maps are preserved.', 'Shkarkimi nuk përfundoi. Kontrollo lidhjen dhe hapësirën e pajisjes, pastaj provo sërish. Hartat e mëparshme ruhen.'));
    } finally {
      if (controller.current === request) { controller.current = null; if (alive.current) setBusy(false); }
    }
  }
  async function open(pack: OpenMapDownload) {
    if ('unavailable' in pack || pending.current || controller.current || confirmDelete) return;
    pending.current = 'open';
    setOpening(pack.id); setOpenFailure(null); setListNotice('');
    try {
      const stored = await readOpenMapPack(pack.id, true);
      if (!alive.current) return;
      if (!stored) {
        // A different window may have removed this region after the list loaded.
        const next = await refresh();
        if (alive.current && next && !next.some(row => row.id === pack.id)) setListNotice(unavailableText);
        return;
      }
      onOpenPack(stored);
    } catch { if (alive.current) setOpenFailure({id: pack.id, text: copy('Haritaya erişilemiyor. Önceki indirmeler silinmedi.', 'The map is unavailable. Previous downloads were not deleted.', 'Harta nuk është e disponueshme. Shkarkimet e mëparshme nuk u fshinë.')}); }
    finally { pending.current = null; if (alive.current) setOpening(''); }
  }
  async function remove() {
    if (!confirmDelete || pending.current || controller.current) return;
    pending.current = 'delete';
    setDeleting(true); setDeleteError('');
    try {
      await deleteOpenMapPack(confirmDelete.id, confirmDelete);
      if (!alive.current) return;
      setPacks(rows => rows.filter(row => row.id !== confirmDelete.id));
      setConfirmDelete(null); setListNotice(copy('İndirilen bölge kaldırıldı. Kayıtlı yerlerin ve notların duruyor.', 'Downloaded region removed. Your saved places and notes are preserved.', 'Zona e shkarkuar u hoq. Vendet dhe shënimet e ruajtura mbeten.'));
    } catch (failure) {
      if (!alive.current) return;
      if (failure instanceof Error && failure.message === 'pack_changed') {
        setConfirmDelete(null);
        setListNotice(copy('Bu bölge güncellendi. Yeni indirme korundu.', 'This region was updated. The new download was kept.', 'Kjo zonë u përditësua. Shkarkimi i ri u ruajt.'));
        void refresh();
      } else setDeleteError(copy('Harita kaldırılamadı. Tekrar dene.', 'The map could not be removed. Try again.', 'Harta nuk u hoq. Provo sërish.'));
    }
    finally { pending.current = null; if (alive.current) setDeleting(false); }
  }

  function askToRemove(pack: OpenMapDownload) {
    if (pending.current || controller.current) return;
    setStatus('');
    setDeleteError(''); setListNotice(''); setOpenFailure(null);
    setConfirmDelete(pack);
  }

  return <section ref={section} className="tmd-downloads" aria-labelledby={headingId}>
    <header className="tmd-heading">
      <span><Icon name="map" size={21}/></span>
      <div>
        <h3 id={headingId}>{copy('İnternetsiz haritam', 'My offline maps', 'Hartat e mia pa internet')}</h3>
        {!loading && !packs.length && !legacy.length && <p>{copy('İndirdiğin bölge, yolculukta yanında.', 'Keep a region with you on your trip.', 'Mbaje një zonë me vete në udhëtim.')}</p>}
      </div>
      <strong>{loading || listError ? '…' : packs.length}/3</strong>
    </header>
    {loading && <p className="tmd-contents" role="status">{copy('İndirilen haritalar açılıyor…', 'Loading downloaded maps…', 'Po ngarkohen hartat e shkarkuara…')}</p>}
    {listError && <div className="tmd-warning" role="alert"><p>{listError}</p><button type="button" disabled={busy} onClick={() => { void refresh(); }}>{copy('Tekrar dene', 'Retry', 'Provo sërish')}</button></div>}
    <p ref={listNoticeRef} tabIndex={-1} className="tmd-status" role="status">{listNotice}</p>
    {packs.length > 0 && <ul className="tmd-packs">{packs.map((pack, index) => <li key={pack.id}>
      <button type="button" className="tmd-open-pack" aria-busy={opening === pack.id} data-unavailable={'unavailable' in pack || undefined} disabled={'unavailable' in pack || !!opening || deleting || busy} onClick={() => { void open(pack); }}>
        <Icon name="map" size={21}/>
        <span>
          <strong>{pack.name}</strong>
          {!('unavailable' in pack) && <small>{pack.radiusKm} km · {megabytes(pack.bytes)} · {dates.current[index]}</small>}
        </span>
        {!('unavailable' in pack) && (opening === pack.id ? <span className="button-loader" role="status" aria-label={copy('Harita açılıyor…', 'Opening map…', 'Po hapet harta…')}/> : <Icon name="chevron" size={17}/>)}
      </button>
      <button type="button" className="tmd-remove" disabled={busy || deleting || !!opening} aria-haspopup="dialog"
        onClick={() => askToRemove(pack)} aria-label={copy(`${pack.name} indirmesini kaldır`, `Remove download ${pack.name}`, `Hiq shkarkimin ${pack.name}`)}><Icon name="trash" size={18}/></button>
      {'unavailable' in pack ? <p className="tmd-warning">{unavailableText}</p> :
        openFailure?.id === pack.id && <p className="tmd-warning" role="alert">{openFailure.text}</p>}
    </li>)}</ul>}
    {legacy.length > 0 && <div className="tmd-legacy"><h4>{copy('Önceki haritaların', 'Your previous maps', 'Hartat e mëparshme')}</h4><p>{copy('Önceden indirdiklerin de korunuyor.', 'Your previous downloads are kept too.', 'Shkarkimet e mëparshme ruhen gjithashtu.')}</p>{legacy.map((pack, index) => <button key={pack.id} type="button" disabled={!!opening || deleting || busy} onClick={() => onOpenLegacy(pack)}><Icon name="map" size={18}/><span>{pack.center.latitude.toFixed(2)}, {pack.center.longitude.toFixed(2)}<small>{dates.legacy[index]} · {pack.places.length} {copy('yer', 'places', 'vende')}</small></span><Icon name="chevron" size={16}/></button>)}</div>}
    {/* Don't place controls under a pending map list and then shift them under the user's finger. */}
    {!loading && <>
      <div className="tmd-region"><Icon name="map" size={20}/><div><span>{copy('İndirilecek bölge', 'Region to download', 'Zona për shkarkim')}</span><strong>{currentName}</strong><small>{center.latitude.toFixed(3)}, {center.longitude.toFixed(3)}</small></div></div>
      <fieldset className="tmd-radius" disabled={busy || deleting}><legend>{copy('Çevresindeki alan', 'Area around it', 'Zona përreth')}</legend><div>{([1, 2, 3] as const).map(value => <button key={value} type="button" aria-pressed={radius === value} onClick={() => setRadius(value)}>{value} km</button>)}</div></fieldset>
      <p className="tmd-contents">{copy('Sokak haritası ve bu bölgedeki yer bilgileri cihazına indirilir. Konumun GPS ile görünür. Güncel çalışma saatleri ve yeni yol tarifleri için internet gerekir.', 'The street map and place snapshots in this region are saved on your device. GPS can show your location. Live opening hours and new directions need internet.', 'Harta e rrugëve dhe informacioni i vendeve në këtë zonë ruhen në pajisje. GPS mund të tregojë vendndodhjen tënde. Oraret aktuale dhe udhëzimet e reja kërkojnë internet.')}</p>
      {hasOnlinePlaces&&<p className="tmd-contents">{copy('İndirmede OpenStreetMap yerleri kullanılır. Apple Maps arama ayrıntıları bu pakete eklenmez.', 'Downloads use OpenStreetMap places. Apple Maps search details are not included in this pack.', 'Shkarkimet përdorin vendet e OpenStreetMap. Hollësitë e kërkimit Apple Maps nuk përfshihen në paketë.')}</p>}
      <div className="tmd-limit"><span>{copy('Bölge başına en fazla 50 MB', 'Up to 50 MB per region', 'Deri në 50 MB për zonë')}</span><span>{copy('En fazla 3 bölge', 'Up to 3 regions', 'Deri në 3 zona')}</span></div>
      {!online && !busy && <p className="tmd-warning">{copy('Yeni bir bölge indirmek için internete bağlan.', 'Connect to download a new region.', 'Lidhu me internetin për të shkarkuar një zonë të re.')}</p>}
      {online && atLimit && <p className="tmd-warning">{copy('3 bölge dolu. Yenisi için bir indirmeyi kaldır.', 'All 3 regions are used. Remove a download to add another.', 'Të 3 zonat janë përdorur. Hiq një shkarkim për të shtuar një tjetër.')}</p>}
      {busy ? <div className="tmd-progress" role="status" aria-live="polite"><strong>{progress.name}</strong><div><span>{megabytes(progress.bytes)} · {progress.count} {copy('dosya', 'files', 'skedarë')}</span><button type="button" onClick={() => controller.current?.abort()}>{copy('İptal et', 'Cancel', 'Anulo')}</button></div><progress value={progress.bytes} max={OPEN_MAP_MAX_BYTES} aria-label={copy('İndirilen veri, 50 MB sınırı', 'Downloaded data, 50 MB limit', 'Të dhënat e shkarkuara, kufiri 50 MB')}/></div>
        : <button type="button" className="tmd-download-button" disabled={!online || atLimit || !!listError || !!opening || deleting} onClick={() => { void download(); }}><Icon name="cloud" size={19}/>{error ? copy('Tekrar indir', 'Retry download', 'Provo shkarkimin sërish') : copy('Bu bölgeyi indir', 'Download this region', 'Shkarko këtë zonë')}</button>}
      {error && !atLimit && <p className="tmd-warning" role="alert">{error}</p>}
      <p className="tmd-status" role="status" aria-live="polite">{status}</p>
    </>}
    {confirmDelete && <Sheet open role="alertdialog" className="tmd-delete-sheet" dismissible={!deleting}
      title={copy('İndirmeyi kaldır', 'Remove download', 'Hiq shkarkimin')} onClose={() => setConfirmDelete(null)}>
      <div className="tmd-confirm">
        <strong>{copy(`${confirmDelete.name} indirilenlerden kaldırılsın mı?`, `Remove ${confirmDelete.name} from downloads?`, `Të hiqet ${confirmDelete.name} nga shkarkimet?`)}</strong>
        <p>{copy('Bu bölgenin internetsiz haritası silinir. Kayıtlı yerlerin ve notların korunur.', 'The offline map for this region is deleted. Your saved places and notes are kept.', 'Harta pa internet për këtë zonë fshihet. Vendet dhe shënimet e ruajtura mbeten.')}</p>
        {deleteError && <p className="tmd-warning" role="alert">{deleteError}</p>}
        <div>
          <button type="button" data-autofocus disabled={deleting} onClick={() => setConfirmDelete(null)}>{copy('Vazgeç', 'Cancel', 'Anulo')}</button>
          <button type="button" disabled={deleting} onClick={() => { void remove(); }}>{deleting ? copy('Kaldırılıyor…', 'Removing…', 'Po hiqet…') : copy('İndirmeyi kaldır', 'Remove download', 'Hiq shkarkimin')}</button>
        </div>
      </div>
    </Sheet>}
  </section>;
}
