import { useCallback, useEffect, useRef, useState } from "react";
import { requestJson } from "./api";
import { alpha2FromAlpha3 } from "../data/countryIso";
import { isCalendarDate } from "./dates";
import { resolveVisit, type VisitSeal } from "./visitSeal";

type ProofSeal = VisitSeal & { visible: boolean; socialVisible?: boolean };
type Snapshot = { owner: string; seals: ProofSeal[]; enabled: boolean; loading: boolean; error: boolean };
const empty: Snapshot = { owner:"", seals:[], enabled:false, loading:false, error:false };
const endpoint = "/api/visit-proofs";
type Action = { action: "verify" } | { action: "remove"; code: string } | { action: "badge" | "socialBadge"; code: string; visible: boolean };

export function readProofRows(value: unknown): ProofSeal[] {
  if (!Array.isArray(value) || value.length > 250) throw Error("invalid");
  const seen = new Set<string>();
  return value.map(row => {
    if (!row || typeof row.code !== "string" || !/^[A-Z]{3}$/.test(row.code) || !alpha2FromAlpha3(row.code)
      || seen.has(row.code) || typeof row.date !== "string" || !isCalendarDate(row.date)
      || typeof row.visible !== "boolean" || (row.socialVisible !== undefined && typeof row.socialVisible !== "boolean")) throw Error("invalid");
    seen.add(row.code);
    return { code: row.code, date: row.date, visible: row.visible,
      ...(typeof row.socialVisible === "boolean" ? { socialVisible: row.socialVisible } : {}) };
  });
}

async function measure() {
  const position = await new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) return reject(Error("permission"));
    navigator.geolocation.getCurrentPosition(resolve, () => reject(Error("permission")),
      { maximumAge: 0, enableHighAccuracy: true, timeout: 16000 });
  });
  const seal = await resolveVisit(position);
  if (!seal || (position as GeolocationPosition & {mocked?: boolean}).mocked) throw Error("inaccurate");
  // Only send a coarse grid cell for this one check. No position in storage, logs or URLs.
  return { code: seal.code, latCell: Math.round(position.coords.latitude * 100),
    lonCell: Math.round(position.coords.longitude * 100), accuracy: Math.ceil(position.coords.accuracy),
    measured: Math.round(position.timestamp), offset: new Date().getTimezoneOffset() };
}

export function useVisitProof(id: string | null | undefined, token: string) {
  const owner = id && token ? id : "";
  const [state, set] = useState<Snapshot>(empty);
  const [busy, setBusy] = useState(false);
  const epoch = useRef(0);
  const writing = useRef(false);
  const known = useRef<Set<string> | null>(null);
  const seq = useRef(0);
  const run = useCallback(async (action?: Action) => {
    if (!owner || writing.current) return;
    const ticket = ++seq.current;
    const version = epoch.current;
    const current = () => version === epoch.current && ticket === seq.current;
    const call = <T,>(body?: object) => requestJson<T>(endpoint, {
      cache: "no-store", method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + token },
      body, timeoutMs: 12000,
    });
    if (action) { writing.current = true; setBusy(true); }
    const previous = known.current;
    const accept = (data: unknown) => {
      const seals = readProofRows(data);
      known.current = new Set(seals.map(row => row.code));
      set({ owner, seals, loading:false, enabled:true, error:false });
      return seals;
    };
    let code = "";
    let submitted = false;
    try {
      let body: object | undefined = action;
      if (action?.action === "verify") {
        const { challenge } = await call<{challenge:string}>({ action: "start" });
        if (!current() || !challenge) return;
        const proof = await measure();
        if (!current()) return;
        code = proof.code;
        body = { ...proof, action: "verify", challenge };
      }
      submitted = Boolean(action);
      const result = await call<{ data: unknown; created?: boolean }>(body);
      if (!current()) return;
      const seals = accept(result.data);
      const rowIndex = seals.findIndex(row=>row.code===code);
      return rowIndex >= 0 ? { seal:seals[rowIndex], rowIndex, created:result.created === true } : undefined;
    } catch (err) {
      if (!current()) return;
      const status = (err as {status?: number})?.status;
      if (!action) {
        if (status === 404 || status === 401 || status === 403) set(empty);
        else set(old => ({ ...(old.owner===owner ? old : empty), owner, loading:false, error:true }));
      } else {
        if (submitted && (!status || status >= 500 || status === 408)) {
          // Confirm the outcome of a lost response without resubmitting a measurement.
          try {
            const rows = await call<{data:unknown}>();
            if (!current()) return;
            const seals = accept(rows.data);
            if (action.action === "verify") {
              const rowIndex = seals.findIndex(row => row.code === code);
              // Only celebrate an addition to a previously confirmed account
              // list. Reopening, retries and device-only stamps grant no points.
              if (rowIndex >= 0) return { seal:seals[rowIndex], rowIndex, created:previous !== null && !previous.has(code) };
            } else {
              const row = seals.find(seal => seal.code === action.code);
              if (action.action === "remove" ? !row :
                (action.action === "badge" ? row?.visible : row?.socialVisible) === action.visible) return;
            }
          } catch { if (current()) set(old => ({...old, error:true})); }
        }
        throw err;
      }
    } finally {
      if (action && version === epoch.current) { writing.current = false; setBusy(false); }
    }
  }, [owner, token]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine !== false) void run(); };
    writing.current = false;
    known.current = null;
    setBusy(false);
    if (!owner) { set(empty); return; }
    set(old => old.owner === owner ? old : {...empty, owner, loading:true});
    void run();
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      epoch.current++;
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [run, owner]);
  const snapshot = owner && state.owner === owner ? state : empty;
  return { ...snapshot, busy, run };
}
export type VisitProof = ReturnType<typeof useVisitProof>;
