// Shared by device registration, the consent endpoint and the admin sender.
export type UpdateLanguage = "tr" | "en" | "sq" | "ro";
export type UpdatePlatform = "ios" | "android";
export type UpdateSchedule = {
  id: string; platform: UpdatePlatform; version: string; sendAt: string; state: "queued" | "running";
};
export const UPDATE_CONSENT_VERSION = 1;

export function isAppVersion(value: unknown): value is string {
  return typeof value === "string" && /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(value);
}

export function isUpdateLanguage(value: unknown): value is UpdateLanguage {
  return value === "tr" || value === "en" || value === "sq" || value === "ro";
}

export function isPushId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}

export function isUpdateSchedule(value: unknown): value is UpdateSchedule {
  if (!value || typeof value !== "object") return false;
  const job = value as Partial<UpdateSchedule>;
  return isPushId(job.id) && (job.platform === "ios" || job.platform === "android") &&
    isAppVersion(job.version) && typeof job.sendAt === "string" && Number.isFinite(Date.parse(job.sendAt)) &&
    (job.state === "queued" || job.state === "running");
}

// Free-form content and links are deliberately not part of the admin API.
export function updateMessages(version: string) {
  const title = `LetsGo2Travel ${version}`;
  return {
    tr: { title, body: "Yeni sürüm hazır. Yenilikleri keşfetmek için uygulamayı güncelle." },
    en: { title, body: "A new version is available. Update the app to see what’s new." },
    sq: { title, body: "Versioni i ri është gati. Përditëso aplikacionin për të parë të rejat." },
    ro: { title, body: "Noua versiune este disponibilă. Actualizează aplicația pentru a vedea noutățile." },
  } satisfies Record<UpdateLanguage, { title: string; body: string }>;
}
