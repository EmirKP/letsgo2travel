import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { AppLocale } from "../lib/locale";
import { ForumTranslation } from "./ForumTranslation";
import { useI18n } from "../lib/i18n";
import { localizeQuotedJourneyInterests } from "../../../lib/travel-assistant/journey-plan-labels";

const ReportUnavailable = createContext<(() => () => void) | undefined>(undefined);

/** Each failed row registers once, including when several days share a cached translation. */
export function RouteTranslationGroup({ children }: { children: ReactNode }) {
  const { copy } = useI18n();
  const [failures, setFailures] = useState(0);
  const report = useCallback(() => {
    setFailures(count => count + 1);
    return () => setFailures(count => count - 1);
  }, []);
  return <ReportUnavailable.Provider value={report}>
    <div className="cockpit-translation-status" role="status" aria-atomic="true">
      {failures > 0 && copy("Çevrilemeyen bölümler özgün dilinde gösteriliyor.", "Untranslated sections are shown in their original language.", "Pjesët e papërkthyera shfaqen në gjuhën origjinale.")}
    </div>
    {children}
  </ReportUnavailable.Provider>;
}

/** Display only: never replace saved prose or editable notes with a translation. */
export function RouteTranslation({ text, sourceLocale, accessToken = "", children }: {
  text: string; sourceLocale?: AppLocale; accessToken?: string; children?: (display: string) => ReactNode;
}) {
  const { locale } = useI18n();
  const report = useContext(ReportUnavailable);
  if (!text) return null;
  return <ForumTranslation text={localizeQuotedJourneyInterests(text, sourceLocale || locale)} sourceLocale={sourceLocale} accessToken={accessToken} onUnavailable={report} inline>{children}</ForumTranslation>;
}
