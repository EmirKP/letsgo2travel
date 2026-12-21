import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { onAccountResume } from "../lib/accountResume";
import { isNativePlatform } from "../lib/capacitor";
import { useI18n } from "../lib/i18n";
import { currentPushDeviceId, requestUpdateConsent, subscribePushDevice } from "../lib/push";
import { Icon } from "./Icon";

type Props = {
  accessToken: string;
  pushEnabled: boolean;
  pushBusy: boolean;
};

export function UpdateAnnouncementPreference(props: Props) {
  const deviceId = useSyncExternalStore(subscribePushDevice, currentPushDeviceId, () => null);
  if (!props.accessToken || typeof window === "undefined" || !isNativePlatform()) return null;
  return <DevicePreference key={deviceId} {...props} deviceId={deviceId} />;
}

function DevicePreference({ deviceId, accessToken, pushEnabled, pushBusy }: Props & { deviceId: string | null }) {
  const { copy, locale } = useI18n();
  const description = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [status, setStatus] = useState<"reading" | "saving" | "ready" | "error" | "unavailable">(deviceId ? "reading" : "ready");
  const pending = useRef<AbortController | null>(null);
  const refresh = useCallback(async (next?: boolean) => {
    if (!deviceId || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus(next === undefined ? "reading" : "saving");
    try {
      const confirmed = await requestUpdateConsent(
        deviceId, accessToken, controller.signal, next === undefined ? undefined : { enabled: next, language: locale },
      );
      if (controller.signal.aborted) return;
      setEnabled(confirmed);
      setStatus("ready");
    } catch (err) {
      if (!controller.signal.aborted) setStatus((err as {status?:number})?.status === 404 && next === undefined ? "unavailable" : "error");
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [accessToken, deviceId, locale]);

  useEffect(() => {
    if (!deviceId) return;
    void refresh();
    const unsubscribe = onAccountResume(() => { void refresh(); });
    return () => {
      unsubscribe();
      pending.current?.abort();
      pending.current = null;
    };
  }, [deviceId, refresh]);

  if (status === "unavailable") return null;
  const busy = status === "reading" || status === "saving";
  const disabled = pushBusy || status !== "ready" || enabled === null || (!pushEnabled && !enabled);
  const title = copy("Güncelleme duyuruları", "App update notifications", "Njoftime për përditësimet e aplikacionit");
  const hint = status === "error"
    ? copy("Tercihin doğrulanamadı. Durumu tekrar kontrol et.", "Your preference could not be confirmed. Check again.", "Zgjedhja jote nuk u konfirmua. Kontrollo sërish.")
    : status === "reading" ? copy("Kontrol ediliyor…", "Checking…", "Po kontrollohet…")
    : status === "saving" ? copy("Kaydediliyor…", "Saving…", "Po ruhet…")
    : !pushEnabled && enabled
      ? copy("Telefon bildirimleri kapalı. Duyuru iznini buradan kaldırabilirsin.", "Phone notifications are off. You can still withdraw your consent here.", "Njoftimet e telefonit janë çaktivizuar. Mund ta tërheqësh pëlqimin këtu.")
    : !pushEnabled || !deviceId
      ? copy("Yeni sürümler için bildirim almak istersen önce telefon bildirimlerini aç.", "To hear about new versions, turn on phone notifications first.", "Për t’u njoftuar për versionet e reja, aktivizo fillimisht njoftimet në telefon.")
    : enabled
      ? copy("Yeni bir sürüm çıktığında bildirim alırsın. İstediğin zaman kapatabilirsin.", "We'll notify this device about new versions. Turn this off at any time.", "Do të të njoftojmë në këtë pajisje për versionet e reja. Mund t’i çaktivizosh kur të duash.")
      : copy("Varsayılan olarak kapalı. Yeni bir sürüm çıktığında bu cihazda bildirim al.", "Off by default. Notify this device when a new version is available.", "Çaktivizuar si parazgjedhje. Më njofto në këtë pajisje kur të dalë një version i ri.");

  return <>
    <label aria-busy={busy}>
      <span><Icon name="refresh" size={19} /><em>
        <strong>{title}</strong>
        <small id={description} aria-live="polite">{hint}</small>
      </em></span>
      <input type="checkbox" role="switch" aria-label={title} aria-describedby={description}
        checked={enabled === true} disabled={disabled} onChange={event => {
          if (!disabled && event.target.checked !== enabled) void refresh(event.target.checked);
        }} />
    </label>
    {status === "error" && <button type="button" disabled={pushBusy} onClick={() => void refresh()}>
      <span><Icon name="refresh" size={19} /><strong>{copy("Tekrar kontrol et", "Check again", "Kontrollo sërish")}</strong></span>
    </button>}
  </>;
}
