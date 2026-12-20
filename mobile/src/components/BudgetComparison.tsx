import { useMemo, useState } from "react";
import { CITY_BENCHMARKS } from "../../../lib/country-intelligence/city-benchmarks";
import { personalTripBudget } from "../../../lib/country-intelligence/personal-budget";
import type { BudgetCurrency } from "../../../lib/country-intelligence/trip-budget";
import { budgetCityLabel } from "../data/budgetCityLabels";
import { useI18n } from "../lib/i18n";
import type { PersonalBudgetPreferences } from "../lib/personalBudgetPreferences";
import { EMPTY_MANUAL_BUDGET, budgetComparisonInputs, closestCities, comparisonTotal, type ManualBudget } from "../lib/budgetComparison";
import "./budget-comparison.css";

type Props = {
  preferences: PersonalBudgetPreferences;
  currency: BudgetCurrency;
  rate: number;
  initialCity?: string;
};

export function BudgetComparison({ preferences, currency, rate, initialCity }: Props) {
  const { locale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
  const [open, setOpen] = useState(false);
  // Keep session-only drafts separate per currency, including the offline GBP fallback.
  const [drafts, setDrafts] = useState<Partial<Record<BudgetCurrency, ManualBudget>>>({});
  const [chosen, setChosen] = useState<[string, string]>(["", ""]);
  const draft = drafts[currency] ?? EMPTY_MANUAL_BUDGET;
  const people = Number(preferences.adults) + Number(preferences.children);
  const inputs = budgetComparisonInputs(draft, people);
  const money = useMemo(() => new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2, minimumFractionDigits: 0 }), [currency, locale]);
  const options = useMemo(() => open ? CITY_BENCHMARKS.flatMap(row => {
    const budget = personalTripBudget(row, preferences);
    return budget ? [{ id: row.id, label: budgetCityLabel(row, locale), budget, partial: budget.partial }] : [];
  }).sort((a, b) => a.label.localeCompare(b.label, locale)) : [], [preferences, open, locale]);
  const cities = inputs ? options.map(city => ({ ...city, ...comparisonTotal(city.budget, rate, inputs.extras) })) : [];
  const first = cities.find(city => city.id === (chosen[0] || initialCity)) ?? cities[0];
  const second = cities.find(city => city.id === chosen[1] && city.id !== first?.id) ?? cities.find(city => city.id !== first?.id);
  const target = inputs?.target;
  const closest = target ? closestCities(cities, target) : [];
  const difference = (value: number) => (value > 0
    ? t("Bütçeyi aşıyor", "Over budget", "Mbi buxhet", "Peste buget")
    : t("Kalan", "Left", "Mbeten", "Rămân")) + " · " + money.format(Math.abs(value));
  const controls = [
    ["target", t("Toplam bütçem", "My total budget", "Buxheti im total", "Bugetul meu total")],
    ["flight", t("Gidiş dönüş / kişi", "Return flight / person", "Vajtje-ardhje / person", "Zbor dus-întors / persoană")],
    ["visa", t("Vize / kişi", "Visa / person", "Vizë / person", "Viză / persoană")],
    ["transfer", t("Transfer / grup", "Transfer / group", "Transfer / grup", "Transfer / grup")],
    ["other", t("Vergi ve diğer / grup", "Tax & extras / group", "Taksa dhe shtesa / grup", "Taxe și altele / grup")],
  ] as const;
  return <details className="bc-comparison" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("Uçuş ve ek giderlerle karşılaştır", "Compare with flights and extras", "Krahaso me fluturimet dhe shtesat", "Compară cu zboruri și alte costuri")}</summary>
    {open && <div className="bc-content">
      <p>{t("Tüm şehirler için aynı ek tutarları kullanır. Yalnızca bu karşılaştırmaya eklenir.", "These amounts apply equally to all cities in this comparison only.", "Këto shuma vlejnë njësoj për të gjitha qytetet vetëm në këtë krahasim.", "Aceste sume se aplică tuturor orașelor doar în această comparație.")}</p>
      <div className="bc-grid">{controls.map(([name, label]) =>
        <label key={name}><span>{label} · {currency}</span>
          <input value={draft[name]} placeholder={name === "target" ? "—" : "0"} inputMode="decimal" maxLength={12} autoComplete="off"
            onChange={event => {
              const value = event.currentTarget.value;
              setDrafts(before => ({ ...before, [currency]: { ...before[currency] ?? EMPTY_MANUAL_BUDGET, [name]: value } }));
            }}/>
        </label>)}</div>
      {!inputs && <p role="alert">{t("Tutarları binlik ayıracı olmadan yaz. Bütçe sıfırdan büyük olmalı.", "Enter amounts without thousands separators. The budget must be positive.", "Shkruaj shumat pa ndarës të mijësheve. Buxheti duhet të jetë pozitiv.", "Scrie sumele fără separator de mii. Bugetul trebuie să fie pozitiv.")}</p>}
      {inputs && first && second && <>
        <strong className="bc-subtotal">{t("Grubun ek giderleri", "Group extras", "Shtesat e grupit", "Costuri suplimentare de grup")} · {money.format(inputs.extras)}</strong>
        {target && <div className="bc-nearest">
          <strong>{t("Bütçene en yakın şehirler", "Closest to your budget", "Më afër buxhetit", "Aproape de buget")}</strong>
          {!closest.length && <p>{t("Eksik tahminleri tamamla.", "Complete the missing estimates first.", "Plotëso vlerësimet që mungojnë.", "Completează estimările lipsă.")}</p>}
          {closest.map(city => <button type="button" key={city.id} aria-pressed={first.id === city.id}
            onClick={() => setChosen([city.id, city.id === second.id ? first.id : second.id])}>
            <span>{city.label}<small>{difference(city.amount - target)}</small></span><strong>{money.format(city.amount)}</strong>
          </button>)}
        </div>}
        <div className="bc-duo">
          {[first, second].map((city, index) => <div key={index}>
            <select aria-label={index ? t("İkinci şehir", "Second city", "Qyteti i dytë", "Al doilea oraș") : t("İlk şehir", "First city", "Qyteti i parë", "Primul oraș")}
              value={city.id} onChange={event => setChosen(index ? [first.id, event.currentTarget.value] : [event.currentTarget.value, second.id])}>
              {options.map(item => <option key={item.id} disabled={item.id === (index ? first : second).id} value={item.id}>{item.label}</option>)}
            </select>
            <small>{city.partial ? t("Eksik tahmin", "Partial estimate", "Vlerësim i pjesshëm", "Estimare parțială") : t("Tahmini toplam", "Estimated total", "Totali i vlerësuar", "Total estimat")}</small>
            <strong>{money.format(city.amount)}</strong>
            <small>{money.format(city.low)} – {money.format(city.high)}</small>
            <small>{t("Kişi başı", "Per person", "Për person", "De persoană")} · {money.format(city.amount / people)}</small>
            {target && !city.partial && <small>{difference(city.amount - target)}</small>}
          </div>)}
        </div>
        <p>{t("Tahminler canlı teklif değildir. Boş bıraktığın tutarlar eklenmez.", "Estimates are not live offers. Empty fields are excluded.", "Vlerësimet nuk janë oferta aktuale. Fushat bosh nuk përfshihen.", "Estimările nu sunt oferte în timp real. Câmpurile goale sunt excluse.")}</p>
      </>}
    </div>}
  </details>;
}
