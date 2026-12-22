import type { BudgetCockpitIntent } from "../lib/budgetCockpitIntent";
import { BUDGET_CITY_LABELS } from "../data/budgetCityLabels";
import type { AppLocale } from "../lib/locale";
import "./saved-budget-comparison.css";

/** Render only recorded amounts. Today's FX and the current benchmark table are irrelevant. */
export function SavedBudgetComparison({ budget, locale, review = false }: { budget: BudgetCockpitIntent; locale: AppLocale; review?: boolean }) {
  const value = budget.comparison;
  if (!value) return null;
  const t = (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: value.currency, maximumFractionDigits: 2 }).format;
  const { people, days } = budget.estimate;
  const manual = value.manual;
  const costs = [
    ["flight", t("Uçuş", "Flights", "Fluturimet", "Zboruri"), people],
    ["visa", t("Vize", "Visas", "Vizat", "Vize"), people],
    ["transfer", t("Transfer", "Transfers", "Transfertat", "Transferuri"), 1],
    ["other", t("Vergi ve diğer", "Taxes and extras", "Taksa dhe shtesa", "Taxe și altele"), 1],
  ] as const;
  const city = (leg: typeof value.legs[number]) => BUDGET_CITY_LABELS[leg.id]?.[locale] || leg.city;
  return <div className="saved-budget-comparison">
    <h2>{value.legs.map(city).join(" → ")}</h2>
    <strong className="cockpit-budget-total">{money(value.amount)}</strong>
    <p>{money(value.low)} – {money(value.high)} · {days} {t("gün", "days", "ditë", "zile")} · {people} {t("kişi", "travellers", "persona", "persoane")}</p>
    <p>{t("Kişi başı", "Per person", "Për person", "De persoană")} · {money(value.amount / people)}</p>
    <dl>
      {value.legs.map(leg => <div key={leg.id}>
        <dt>{city(leg)} · {leg.nights} {t("gece", leg.nights === 1 ? "night" : "nights", leg.nights === 1 ? "natë" : "net", leg.nights === 1 ? "noapte" : "nopți")}
          {leg.arrival && <small>{leg.arrival} – {leg.departure}</small>}</dt>
        <dd>{money(leg.amount)}</dd>
      </div>)}
      {costs.map(([key, label, count]) => {
        if (!manual[key]) return null;
        const units = Math.round(Number(manual[key].replace(",", ".")) * 100);
        return <div key={key}><dt>{label}{count > 1 && <small>{count} × {money(units / 100)}</small>}</dt>
          <dd>{money(units * count / 100)}</dd></div>;
      })}
    </dl>
    {manual.target && <p>{t("Hedef bütçe", "Target budget", "Buxheti i synuar", "Buget propus")} · {money(Number(manual.target.replace(",", ".")))}</p>}
    <small>{t("Boş bırakılan giderler dahil değil.", "Blank costs are excluded.", "Shpenzimet bosh nuk përfshihen.", "Costurile necompletate sunt excluse.")}</small>
    {review && (value.legs.length > 1 || value.extras > 0) && <small role="note">{t(
      "Eski sürümlerde yalnızca ilk şehrin ek giderler hariç tahmini görünebilir.",
      "Older versions may show only the first city’s estimate without extras.",
      "Versionet e vjetra mund të tregojnë vetëm vlerësimin për qytetin e parë pa shtesa.",
      "Versiunile vechi pot afișa doar estimarea pentru primul oraș, fără costurile suplimentare."
    )}</small>}
    <small>{t("Kaynak fiyat ayı", "Price reference month", "Muaji i çmimeve burimore", "Luna prețurilor de referință")} · {budget.sourceMonth}</small>
    {budget.exchangeRate && <small>1 GBP = {budget.exchangeRate.rate} {value.currency} · {budget.exchangeRate.date} · {budget.exchangeRate.provider}</small>}
  </div>;
}
