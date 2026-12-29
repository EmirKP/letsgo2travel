import { nativePlatform, plugin } from "./capacitor";

// Availability is checked on the device; this list does not promise model support.
export const TRANSLATION_LANGUAGES = [
  ["tr", "Türkçe"],
  ["en", "English"],
  ["ro", "Română"],
  ["sq", "Shqip"],
  ["de", "Deutsch"],
  ["fr", "Français"],
  ["es", "Español"],
  ["it", "Italiano"],
  ["pt", "Português"],
  ["ar", "العربية"],
  ["ja", "日本語"],
  ["ko", "한국어"],
  ["zh", "中文"],
  ["ru", "Русский"],
  ["nl", "Nederlands"],
  ["pl", "Polski"],
  ["uk", "Українська"],
  ["hi", "हिन्दी"],
  ["th", "ไทย"],
  ["vi", "Tiếng Việt"],
  ["id", "Bahasa Indonesia"],
  ["el", "Ελληνικά"],
] as const;
// ML Kit explicitly supports sq; Apple's available language pairs vary by OS.
// Do not offer an Albanian model download on platforms where none is wired up.
// https://developers.google.com/ml-kit/language/translation/translation-language-support
export function translationLanguageOptions() {
  return TRANSLATION_LANGUAGES.filter(([code]) => code !== "sq" || nativePlatform() === "android");
}
export type TranslationStatus = "installed" | "supported" | "unsupported";
export async function translationStatus(
  source: string,
  target: string,
): Promise<TranslationStatus> {
  const bridge = plugin("OfflineTranslation");
  if (!bridge?.status) return "unsupported";
  const result = (await bridge.status({ source, target })) as {
    status?: string;
  };
  if (result?.status === "installed" || result?.status === "supported" || result?.status === "unsupported") return result.status;
  // An incomplete reply from a present provider is retriable.
  throw new Error("invalid");
}
export async function prepareTranslation(
  source: string,
  target: string,
  locale: string,
) {
  const bridge = plugin("OfflineTranslation");
  if (!bridge?.prepare) throw new Error("unsupported");
  await bridge.prepare({ source, target, locale });
  return translationStatus(source, target);
}
export async function translateOffline(
  source: string,
  target: string,
  text: string,
  locale: string,
) {
  const bridge = plugin("OfflineTranslation");
  if (!bridge?.translate || !text.trim() || text.length > 2000)
    throw new Error("unavailable");
  const result = (await bridge.translate({
    source,
    target,
    text: text.trim(),
    locale,
  })) as { text?: unknown };
  if (
    typeof result.text !== "string" ||
    !result.text.trim() ||
    result.text.length > 12000
  )
    throw new Error("invalid");
  return result.text;
}

// Suggested destination language only. The native provider still decides
// whether a model exists on this device and requires explicit installation.
const suggestions: Record<string, string> = {
  TR:'tr', GB:'en', US:'en', IE:'en', AU:'en', NZ:'en', RO:'ro', MD:'ro', AL:'sq', XK:'sq',
  DE:'de', AT:'de', FR:'fr', ES:'es', MX:'es', AR:'es', CO:'es', CL:'es', PE:'es', IT:'it',
  PT:'pt', BR:'pt', AE:'ar', EG:'ar', SA:'ar', QA:'ar', JO:'ar', JP:'ja', KR:'ko', CN:'zh',
  RU:'ru', NL:'nl', PL:'pl', UA:'uk', IN:'hi', TH:'th', VN:'vi', ID:'id', GR:'el',
};

export function languagePair(country: string, source: string, options: readonly (readonly [string, string])[]) {
  const target = suggestions[country];
  const to = options.find(([code]) => code === target);
  const from = options.find(([code]) => code === source);
  if (from && to && target !== source) return {source, target, label:from[1] + ' → ' + to[1]};
}
