import { lazy, Suspense, useMemo, useState } from "react";
import { CITY_BENCHMARKS } from "../../../lib/country-intelligence/city-benchmarks";
import { personalTripBudget } from "../../../lib/country-intelligence/personal-budget";
import type { BudgetCurrency } from "../../../lib/country-intelligence/trip-budget";
import { budgetCityLabel } from "../data/budgetCityLabels";
import { useI18n } from "../lib/i18n";
import type { PersonalBudgetPreferences } from "../lib/personalBudgetPreferences";
import { EMPTY_MANUAL_BUDGET, allocateNights, budgetComparisonInputs, cityBudgetFields, closestCities, comparisonTotal, splitTripEstimate, type ManualBudget } from "../lib/budgetComparison";
import { createComparisonBudgetIntent, type BudgetCockpitIntent, type BudgetSelection } from "../lib/budgetCockpitIntent";
import "./budget-comparison.css";

const CountryBudgetComparison = lazy(() => import("./CountryBudgetComparison"));

type Props = {
  preferences: PersonalBudgetPreferences;
  currency: BudgetCurrency;
  rate: number;
  initialCity?: string;
  ownerId?: string | null;
  quote: Parameters<typeof createComparisonBudgetIntent>[4];
  onPrepareCockpitBudget?: (intent: BudgetCockpitIntent) => void;
};

type SplitCity = { id:string; label:string; row:typeof CITY_BENCHMARKS[number] };

function NightDistribution({ options, first, second, nights, preferences, extras, rate, money, target, difference, onPrepare }: {
  options: SplitCity[]; first: SplitCity; second: SplitCity; nights: number;
  preferences: PersonalBudgetPreferences; extras: number | null; rate: number;
  money: Intl.NumberFormat; target: number | null; difference: (value:number)=>string;
  onPrepare?: (selection: BudgetSelection[], amount: number) => void;
}) {
  const { locale } = useI18n();
  const t = (tr:string, en:string, sq:string, ro:string) => ({tr,en,sq,ro})[locale];
  const [expanded, expand] = useState(false);
  const [extraCities, setExtraCities] = useState<string[]>([]);
  const [choices, setChoices] = useState(new Map<string, number>());
  // Keep the itinerary while a decimal amount is incomplete. Never quote or
  // save with a missing cost, even if the previous amount was valid.
  if (extras === null) return null;
  const cities = [first, second, ...extraCities.flatMap(id=>options.find(city=>city.id===id)??[])];
  const available = options.filter(city=>!cities.some(selected=>city.id===selected.id));
  const allocation = expanded ? allocateNights(nights, cities.map(city=>city.id), choices) : [];
  const quote = expanded && allocation.length ? splitTripEstimate(allocation.map((entry,i)=>({
    ...entry, row:cities[i].row,
  })), preferences, rate, extras) : null;
  const changeCities = (ids:string[]) => {
    setExtraCities(ids);
    setChoices(new Map());
  };
  const nightsText = (n:number) => t(n+" gece",n+(n===1?" night":" nights"),n+(n===1?" natë":" net"),n+(n===1?" noapte":" nopți"));
  return <details className="bc-split" open={expanded} onToggle={event=>{event.stopPropagation();expand(event.currentTarget.open)}}>
    <summary>{t("Geceleri şehirlere dağıt","Split nights across cities","Ndaj netët sipas qyteteve","Împarte nopțile între orașe")}</summary>
    {expanded && (nights<2 ? <p>{t(
      "İki şehirde konaklamak için süreyi en az 3 gün seç.",
      "Choose at least 3 days to stay in two cities.",
      "Zgjidh të paktën 3 ditë për të qëndruar në dy qytete.",
      "Alege cel puțin 3 zile ca să stai în două orașe.",
    )}</p> : <>
      <p>{nightsText(nights)} · {t("Kalan geceler son şehre ayrılır. Şehir ekleyip çıkardığında dağılım dengelenir.","Remaining nights go to the last city. Adding or removing a city rebalances nights.","Netët e mbetura i kalojnë qytetit të fundit. Kur shton ose heq një qytet, netët rishpërndahen.","Nopțile rămase revin ultimului oraș. Adăugarea sau eliminarea unui oraș redistribuie nopțile.")}</p>
      <ol className="bc-stays">
        {allocation.map(({id,nights:count,max},index)=>{
          const city = cities[index];
          const leg = quote?.legs[index];
          return <li key={id}>
            <div><strong>{city.label}</strong>{leg&&<small>{money.format(leg.amount)}</small>}</div>
            {index===allocation.length-1||max===1 ? <span>{nightsText(count)}</span> :
              <select value={count} aria-label={city.label+" · "+t("Gece sayısı","Nights","Net","Nopți")} onChange={event=>{
                const value = Number(event.currentTarget.value);
                setChoices(previous=>new Map(previous).set(id,value));
              }}>
                {Array.from({length:max},(_,i)=><option key={i+1} value={i+1}>{nightsText(i+1)}</option>)}
              </select>}
            {index>1&&<button type="button" aria-label={t("Kaldır","Remove","Hiq","Elimină")+" · "+city.label}
              onClick={()=>changeCities(extraCities.filter(code=>code!==id))}>×</button>}
          </li>;
        })}
      </ol>
      {cities.length<nights&&available.length>0&&<select value="" aria-label={t("Şehir ekle","Add city","Shto qytet","Adaugă oraș")}
        onChange={event=>{if(event.currentTarget.value)changeCities([...extraCities,event.currentTarget.value])}}>
        <option value="">+ {t("Şehir ekle","Add city","Shto qytet","Adaugă oraș")}</option>
        {available.map(city=><option key={city.id} value={city.id}>{city.label}</option>)}
      </select>}
      <div className="bc-split-total" role="status" aria-atomic="true">
        {quote?<><small>{t("Ortak giderler","Shared extras","Kosto të përbashkëta","Costuri comune")} · {money.format(extras)}</small>
          <strong>{t("Gezi tahmini","Trip estimate","Vlerësimi i udhëtimit","Estimarea călătoriei")} · {money.format(quote.amount)}</strong>
          <small>{money.format(quote.low)} – {money.format(quote.high)}</small>
          {target&&<small>{difference(quote.amount-target)}</small>}</>:<p>{t(
            "Etkinlik veya taksi tutarı eksik. Toplam için tercihlerini kontrol et.",
            "Activity or taxi costs are missing. Review your preferences for a total.",
            "Mungon kostoja e aktivitetit ose taksisë. Kontrollo preferencat.",
            "Lipsesc costuri de activități sau taxi. Verifică preferințele pentru total.",
          )}</p>}
      </div>
      {quote && onPrepare && <button className="bc-save" type="button" onClick={() => onPrepare(
        allocation.map(({ nights }, index) => ({ row: cities[index].row, label: cities[index].label, nights })), quote.amount)}>
        {t("Gece dağılımıyla seyahate ekle", "Add trip with nightly breakdown", "Shto udhëtimin me ndarjen e netëve", "Adaugă în călătorie cu împărțirea nopților")}
      </button>}
      <p>{t(
        "Geçiş günü varılan şehirde sayılır. Ortak giderler bir kez eklenir. Şehre özel fiyatlar yalnız karşılaştırma içindir. Şehirler arası yol ücretini ortak transfere ekle.",
        "Travel days count at the destination. Shared extras count once. City overrides apply only to comparisons. Include intercity fares in the shared transfer.",
        "Dita e kalimit llogaritet në mbërritje. Kostot e përbashkëta shtohen një herë. Çmimet lokale vlejnë vetëm për krahasimin. Përfshi udhëtimet mes qyteteve te transferta e grupit.",
        "Ziua mutării se alocă destinației. Costurile comune se adaugă o dată. Prețurile pe oraș sunt doar pentru comparație. Include transportul între orașe în transferul comun.",
      )}</p>
    </>)}
  </details>;
}

export function BudgetComparison({ preferences, currency, rate, initialCity, ownerId, quote, onPrepareCockpitBudget }: Props) {
  const { locale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => ({ tr, en, sq, ro })[locale];
  // Lazy-mount once. Closing the disclosure must not remove the nightly draft.
  const [showCities, setShowCities] = useState(false);
  const [showCountries, setShowCountries] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  // Keep session-only drafts separate per currency, including the offline GBP fallback.
  const [drafts, setDrafts] = useState<Partial<Record<BudgetCurrency, ManualBudget>>>({});
  const [chosen, setChosen] = useState<[string, string]>(["", ""]);
  const [overrides,setOverrides] = useState<Record<string, Partial<Omit<ManualBudget, "target">>>>({});
  const draft = drafts[currency] ?? EMPTY_MANUAL_BUDGET;
  const people = Number(preferences.adults) + Number(preferences.children);
  const inputs = budgetComparisonInputs(draft, people);
  const prepare = (stays: BudgetSelection[], manual: ManualBudget, amount: number) => {
    const intent = createComparisonBudgetIntent(stays, manual, preferences, currency, quote, ownerId || null);
    if (!intent || intent.comparison.amount !== amount) { setSaveFailed(true); return; }
    setSaveFailed(false);
    onPrepareCockpitBudget?.(intent);
  };
  const money = useMemo(() => new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2, minimumFractionDigits: 0 }), [currency, locale]);
  const options = useMemo(() => showCities ? CITY_BENCHMARKS.flatMap(row => {
    const budget = personalTripBudget(row, preferences);
    return budget ? [{ id: row.id, row, label: budgetCityLabel(row, locale), budget, partial: budget.partial }] : [];
  }).sort((a, b) => a.label.localeCompare(b.label, locale)) : [], [preferences, showCities, locale]);
  const cities = options.map(city => {
    const key=currency+"-"+city.id;
    const manual = cityBudgetFields(draft, overrides[key]);
    const local = budgetComparisonInputs(manual, people);
    return {...city,key,local,manual,...comparisonTotal(city.budget,rate,local?.extras ?? 0)};
  });
  const first = cities.find(city => city.id === (chosen[0] || initialCity)) ?? cities[0];
  const second = cities.find(city => city.id === chosen[1] && city.id !== first?.id) ?? cities.find(city => city.id !== first?.id);
  const target = inputs?.target;
  const closest = target ? closestCities(cities.filter(city=>city.local), target) : [];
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
  return <>
    <details className="bc-comparison" onToggle={event => { if (event.currentTarget.open) setShowCountries(true); }}>
      <summary>{t("Ülkeleri karşılaştır · Bütçe ve iklim", "Compare countries · Budget and climate", "Krahaso vendet · Buxheti dhe klima", "Compară țările · Buget și climă")}</summary>
      {showCountries && <Suspense fallback={<p className="bc-content" role="status">{t("Yükleniyor…","Loading…","Po ngarkohet…","Se încarcă…")}</p>}>
        <CountryBudgetComparison preferences={preferences} rate={rate} money={money} initialCity={initialCity} extras={inputs?.extras ?? null}/>
      </Suspense>}
    </details>
    <details className="bc-comparison" onToggle={event => { if (event.currentTarget.open) setShowCities(true); }}>
    <summary>{t("Uçuş ve ek giderlerle karşılaştır", "Compare with flights and extras", "Krahaso me fluturimet dhe shtesat", "Compară cu zboruri și alte costuri")}</summary>
    {showCities && <div className="bc-content">
      <p>{t("Ortak tutarları gir. Her şehrin altında o şehre özel fiyat belirleyebilirsin.", "Enter shared costs, then adjust prices under each city.", "Vendos kostot e përbashkëta dhe ndrysho çmimet për çdo qytet.", "Introdu costurile comune, apoi ajustează prețurile fiecărui oraș.")}</p>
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
            {city.local ? <>
            <small>{city.partial ? t("Eksik tahmin", "Partial estimate", "Vlerësim i pjesshëm", "Estimare parțială") : t("Tahmini toplam", "Estimated total", "Totali i vlerësuar", "Total estimat")}</small>
            <strong>{money.format(city.amount)}</strong>
            <small>{money.format(city.low)} – {money.format(city.high)}</small>
            <small>{t("Kişi başı", "Per person", "Për person", "De persoană")} · {money.format(city.amount / people)}</small>
            {target && !city.partial && <small>{difference(city.amount - target)}</small>}
            </> : <p role="alert">{t("Şehir giderlerini kontrol et.","Check city costs.","Kontrollo kostot e qytetit.","Verifică sumele pentru oraș.")}</p>}
            <details className="bc-extras" key={city.key} onToggle={event=>event.stopPropagation()}>
              <summary>{t("Şehre özel","City costs","Kosto lokale","Costuri locale")}{city.local && <small>{money.format(city.local.extras)}</small>}</summary>
              <small>{t("Boş alan ortak tutarı kullanır.","Blank uses the shared value.","Fusha bosh përdor vlerën e përbashkët.","Câmpurile goale folosesc suma comună.")}</small>
              {controls.map(([key,label])=>key==="target"?null:<label key={key}><span>{label} · {currency}</span>
                <input value={overrides[city.key]?.[key] ?? ""} inputMode="decimal" maxLength={12} autoComplete="off"
                  aria-label={city.label+" · "+label+" · "+currency} placeholder={draft[key] || "0"}
                  onChange={e=>{const value=e.currentTarget.value;setOverrides(old=>({...old,[city.key]:{...old[city.key],[key]:value}}));}}/>
              </label>)}
            </details>
            {onPrepareCockpitBudget && city.local && !city.partial && <button className="bc-save" type="button"
              onClick={() => prepare([{ row: city.row, label: city.label, nights: city.budget.nights }], city.manual, city.amount)}>
              {city.label} · {t("Seyahate ekle", "Add to trip", "Shto në udhëtim", "Adaugă în călătorie")}
            </button>}
          </div>)}
        </div>
      </>}
      {first && second && <NightDistribution key={first.id+"-"+second.id+"-"+first.budget.nights}
          options={options} first={first} second={second} nights={first.budget.nights}
          preferences={preferences} extras={inputs?.extras ?? null} rate={rate} money={money} target={inputs?.target ?? null} difference={difference}
          onPrepare={inputs && onPrepareCockpitBudget ? (stays, amount) => prepare(stays, draft, amount) : undefined}/>}
      {inputs && first && second && <>
        {saveFailed && <p role="alert">{t("Tutar doğrulanamadı. Kuru ve giderleri kontrol edip tekrar dene.", "Check the exchange rate and costs, then try again.", "Kontrollo kursin dhe shpenzimet, pastaj provo sërish.", "Verifică rata de schimb și costurile, apoi încearcă din nou.")}</p>}
        <p>{t("Tahminler canlı teklif değildir. Boş bıraktığın tutarlar eklenmez.", "Estimates are not live offers. Empty fields are excluded.", "Vlerësimet nuk janë oferta aktuale. Fushat bosh nuk përfshihen.", "Estimările nu sunt oferte în timp real. Câmpurile goale sunt excluse.")}</p>
      </>}
    </div>}
    </details>
  </>;
}
