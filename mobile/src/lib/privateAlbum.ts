import { createId } from "./id";
import { prepareImage } from "./travelPhoto";

// Each row has a compound key [scope, kind, id]. No file names, coordinates,
// original files, EXIF records, account tokens or Cloud-sync payloads.
const dbName = "l2t-private-album-v1";
const scope = (owner: string | null) => owner ? "user:" + owner : "guest";
const failure = () => new Error("album-storage");
export type PrivateThumbnail = { id: string; preview: string };

function data<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(dbName, 1);
    let abandoned = false;
    const fail = () => { abandoned = true; clearTimeout(timer); reject(failure()); };
    const timer = setTimeout(fail, 8000);
    open.onblocked = open.onerror = fail;
    open.onupgradeneeded = () => open.result.createObjectStore("images");
    open.onsuccess = () => {
      clearTimeout(timer);
      const db = open.result;
      if (abandoned || signal?.aborted) { db.close(); fail(); return; }
      try {
        const tx = db.transaction("images", mode);
        const abort = () => { try { tx.abort(); } catch { /* Already committed. */ } };
        const finish = () => { signal?.removeEventListener("abort",abort); db.close(); };
        signal?.addEventListener("abort", abort, { once:true });
        tx.onabort = () => { finish(); fail(); };
        try {
          const request = action(tx.objectStore("images"));
          tx.oncomplete = () => { finish(); resolve(request.result); };
        } catch { abort(); fail(); }
      } catch { db.close(); fail(); }
    };
  });
}

export async function listPrivatePhotos(owner: string | null, limit: number) {
  const key = [scope(owner),"preview"];
  const range = IDBKeyRange.bound(key,[...key,[]]);
  const rows = await data("readonly", store=>store.getAll(range,limit+1)) as PrivateThumbnail[];
  return { items:rows.slice(0,limit), more:rows.length > limit };
}

export async function readPrivatePhoto(owner: string | null, id: string) {
  const image = await data("readonly", store=>store.get([scope(owner),"photo",id]));
  if (typeof image !== "string" || !image.startsWith("data:image/jpeg;base64,")) throw failure();
  return image;
}

export async function addPrivatePhoto(owner: string | null, file: File, signal: AbortSignal) {
  // Reuse the app's local JPEG re-encoder. The thumbnail is derived only
  // from the clean copy, so the original never enters the gallery store.
  if (signal.aborted) throw failure();
  if (!file.size) throw new Error("album-access");
  const photo = await prepareImage(file).catch(async error => {
    // Image.decode() also reports an encoding error for an inaccessible
    // selection. Probe one byte only on failure, without accessing the library.
    if (!signal.aborted) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const sample = await Promise.race([
          file.slice(0,1).arrayBuffer(),
          new Promise<null>(resolve => { timer = setTimeout(() => resolve(null),1000); }),
        ]);
        // A cloud-only file may stall or return no data after library access
        // changed. Re-select it before advising a format conversion.
        if (sample?.byteLength !== 1) throw new Error("album-access");
      }
      catch { throw new Error("album-access"); }
      finally { clearTimeout(timer); }
    }
    throw error;
  });
  if (signal.aborted || !photo.startsWith("data:image/jpeg;base64,")) throw failure();
  const image = new Image();
  image.src = photo;
  await image.decode();
  const canvas = document.createElement("canvas");
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  canvas.width = canvas.height = Math.min(300,side);
  const context = canvas.getContext("2d");
  if (!context || !side) throw failure();
  context.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,canvas.width,canvas.height);
  const preview = canvas.toDataURL("image/jpeg",0.78);
  if (!preview.startsWith("data:image/jpeg;base64,")) throw failure();

  // Reverse chronological order lets IndexedDB load just the visible tiles.
  const id = (Number.MAX_SAFE_INTEGER - Date.now()).toString() + "-" + createId();
  await data("readwrite", store => {
    store.add(photo,[scope(owner),"photo",id]);
    return store.add({ id, preview },[scope(owner),"preview",id]);
  },signal);
}

export async function deletePrivatePhoto(owner: string | null, id: string) {
  await data("readwrite", store => {
    store.delete([scope(owner),"photo",id]);
    return store.delete([scope(owner),"preview",id]);
  });
}

export async function clearPrivateAlbum(owner: string | null): Promise<boolean> {
  try {
    const key = [scope(owner)];
    await data("readwrite", store=>store.delete(IDBKeyRange.bound(key,[...key,[]])));
    return true;
  } catch { return false; }
}
