import { memo, useMemo, useState } from "react";
import { CITY_BENCHMARKS, CITY_PRICE_MONTH, CITY_PRICE_SOURCE } from "../../../lib/country-intelligence/city-benchmarks";
import { personalBudgetDuration, type PersonalBudgetInput } from "../../../lib/country-intelligence/personal-budget";
import { ISO_3166 } from "../data/countries";
import { budgetCityLabel } from "../data/budgetCityLabels";
import climateData from "../data/budgetClimate.json";
import { climateMonth, countryTripCosts } from "../lib/countryBudgetComparison";
import { dailyCityCosts } from "../lib/dailyCityCosts";
import { useI18n } from "../lib/i18n";
import { openExternal } from "../lib/native";
import { CountryFlag } from "./CountryFlag";
import { Icon } from "./Icon";
import "./country-budget-comparison.css";

const climate: Record<string, typeof climateData.FR> = climateData;
const priced = new Set(CITY_BENCHMARKS.map(city => city.code));
type Props = {
  preferences: PersonalBudgetInput;
  rate: number;
  extras: number | null;
  money: Intl.NumberFormat;
  initialCity?: string;
};

export default memo(function CountryBudgetComparison({preferences, rate, extras, money, initialCity}: Props) {
  const { locale, countryName, dateLocale } = useI18n();
  const t = (tr: string, en: string, sq: string, ro: string) => ({tr,en,sq,ro})[locale];
  const duration = personalBudgetDuration(preferences);
  const [selection, select] = useState<[string,string] | null>(null);
  const [override, setMonth] = useState<{ start: string; month: number }>();
  const month = override?.start === preferences.startDate ? override.month
    : Number(preferences.startDate.slice(5,7)) || new Date().getMonth() + 1;
  const months = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(dateLocale, {month:"long", timeZone:"UTC"});
    return Array.from({length:12}, (_,i)=>fmt.format(Date.UTC(2000,i,1)));
  }, [dateLocale]);
  const groups = useMemo(() => {
    const countries = ISO_3166.filter(row=>priced.has(row.alpha2) || climate[row.alpha2])
      .map(row=>({code:row.alpha2, name:countryName(row.alpha3,row.name)}))
      .sort((a,b)=>a.name.localeCompare(b.name,locale));
    return [
      countries.filter(row=>priced.has(row.code)),
      countries.filter(row=>!priced.has(row.code) && dailyCityCosts(row.code)),
      countries.filter(row=>!priced.has(row.code) && !dailyCityCosts(row.code)),
    ];
  }, [locale, countryName]);
  const first = CITY_BENCHMARKS.find(row=>row.id === initialCity)?.code ?? "FR";
  const codes = selection ?? [first, first === "IT" ? "FR" : "IT"];
  const decimal = new Intl.NumberFormat(dateLocale, {maximumFractionDigits:1});
  const reportDate = new Intl.DateTimeFormat(dateLocale, {year:"numeric",month:"short",day:"numeric",timeZone:"UTC"});
  const values = codes.map(code => {
    const { cities, prices } = countryTripCosts(code,month,preferences,rate,extras);
    const normal = climateMonth(climate[code],month);
    const daily = dailyCityCosts(code);
    return {
      code, normal, prices, cities, daily,
      name: groups.flat().find(row=>row.code===code)?.name,
      price: prices ? prices.min === prices.max ? money.format(prices.min)
        : money.format(prices.min)+" – "+money.format(prices.max)
        : cities.length ? t("Eksik gider","Incomplete costs","Kosto të paplota","Costuri incomplete")
          : daily ? t("Kişisel tahmin yok","No custom estimate","Pa vlerësim personal","Fără estimare personalizată")
          : t("Fiyat verisi yok","No price data","Pa të dhëna çmimi","Fără date de preț"),
    };
  });
  const groupLabels = [
    t("Bütçe ve iklim","Budget and climate","Buxheti dhe klima","Buget și climă"),
    t("Günlük harcama ve iklim","Daily spending and climate","Shpenzimet ditore dhe klima","Cheltuieli zilnice și climă"),
    t("Yalnızca iklim","Climate only","Vetëm klima","Doar climă"),
  ];
  const metrics = [
    { icon:"wallet", label:t("Tahmini gezi bütçesi","Estimated trip cost","Kostoja e vlerësuar","Cost estimat al călătoriei"),
      cells:values.map(row=>row.price) },
    { icon:"sun", label:t("Ortalama sıcaklık","Mean temperature","Temperatura mesatare","Temperatura medie"),
      cells:values.map(row=>row.normal ? decimal.format(row.normal.temperature)+" °C" : "—") },
    { icon:"cloud", label:t("Aylık yağış","Monthly precipitation","Reshjet mujore","Precipitații lunare"),
      cells:values.map(row=>row.normal ? decimal.format(row.normal.precipitation)+" mm" : "—") },
  ] as const;
  return <div className="bc-content bc-countries">
    <label className="bc-month">{t("Gidiş ayı","Departure month","Muaji i nisjes","Luna plecării")}
      <select value={month} onChange={e=>setMonth({start:preferences.startDate,month:Number(e.currentTarget.value)})}>
        {months.map((name,i)=><option key={i} value={i+1}>{name}</option>)}
      </select>
    </label>
    <p>{t("Gün","Days","Ditë","Zile")} · {duration?.days} &nbsp; {t("Kişi","People","Persona","Persoane")} · {Number(preferences.adults)+Number(preferences.children)}
      {!!extras && <> · {t("Ortak giderler","Shared extras","Shtesa","Costuri comune")} {money.format(extras)}</>}</p>
    <table aria-label={groupLabels[0]}>
      <thead><tr>{values.map(({code,name},index)=><th key={index} scope="col">
        <label className="bc-country-select">
          <span aria-hidden="true"><CountryFlag code={code}/><Icon name="chevron" size={16}/></span>
          <strong>{name}</strong>
          <select aria-label={index ? t("İkinci ülke","Second country","Vendi i dytë","A doua țară") : t("İlk ülke","First country","Vendi i parë","Prima țară")}
            value={code} onChange={e=>select(index ? [codes[0],e.currentTarget.value] : [e.currentTarget.value,codes[1]])}>
            {groups.map((items,i)=><optgroup key={i} label={groupLabels[i]}>
              {items.map(item=><option key={item.code} value={item.code} disabled={item.code===codes[1-index]}>{item.name}</option>)}
            </optgroup>)}
          </select>
        </label>
      </th>)}</tr></thead>
      {metrics.map(({icon,label,cells})=><tbody key={icon} aria-live="polite">
        <tr><th scope="rowgroup" colSpan={2}><Icon name={icon} size={16}/> {label}</th></tr>
        <tr>{cells.map((value,i)=><td key={i} className={icon==="wallet" && !values[i].prices?"bc-price-gap":undefined}>{value}</td>)}</tr>
      </tbody>)}
      {values.some(row=>row.daily) && <tbody className="bc-daily" aria-live="polite">
        <tr><th scope="rowgroup" colSpan={2}>{t("Şehirlerde kişi başı günlük ortalama","Daily city average per person","Mesatarja ditore për person në qytet","Media zilnică pe persoană în oraș")} · USD</th></tr>
        <tr>{values.map(({code,daily})=><td key={code}>{daily
          ? daily.min === daily.max ? decimal.format(daily.min) : decimal.format(daily.min)+" – "+decimal.format(daily.max)
          : "—"}</td>)}</tr>
      </tbody>}
    </table>
    {codes.includes("AL") && <details className="bc-split bc-reports" onToggle={e=>e.stopPropagation()}>
      <summary>{t("Tiran’da uçuş ve konaklama hariç","Tirana excluding flights and accommodation","Tirana pa fluturime dhe akomodim","Tirana fără zboruri și cazare")}</summary>
      <p>{t(
        "Tiran’da kişi başı günlük medyan harcama 59 USD. Seyahatlerin ortadaki %50’sinde tutar 39–95 USD arasında. Bu rakamlar şehir ortalamalarına ve gezi bütçene eklenmez.",
        "Median daily spending in Tirana was USD 59 per person. The middle 50% of trips ranged from USD 39 to 95. These figures are separate from city averages and your trip budget.",
        "Mediana e shpenzimeve ditore në Tiranë ishte 59 USD për person. Për 50% të udhëtimeve në mes, shpenzimet ishin 39–95 USD. Shifrat nuk përfshihen në mesataret e qyteteve ose në buxhetin tënd.",
        "Mediana cheltuielilor zilnice în Tirana a fost de 59 USD de persoană. Jumătatea centrală a călătoriilor s-a încadrat între 39 și 95 USD. Sumele nu se includ în mediile orașelor sau în bugetul tău.",
      )}</p>
      <button type="button" onClick={()=>void openExternal("https://travel-spend.com/travel-costs/albania/")}>
        <span>TravelSpend · {t("306 seyahat","306 trips","306 udhëtime","306 călătorii")} · {t("Aralık 2026","December 2026","Dhjetor 2026","Decembrie 2026")}</span>
        <Icon name="external" size={14}/>
      </button>
    </details>}
    {values.some(row=>row.daily) && <details className="bc-split bc-reports" onToggle={e=>e.stopPropagation()}>
      <summary>{t("Şehir fiyatları ve tarihleri","City prices and dates","Çmimet e qyteteve dhe datat","Prețuri pe orașe și date")}</summary>
      <p>{t(
        "Budget Your Trip’te gezginlerin bildirdiği günlük harcama ortalamaları. Aralık, örnek şehirler arasındaki farkı gösterir. Tutarlar gezi bütçene eklenmez.",
        "Daily averages reported by travellers to Budget Your Trip. The range covers the sampled cities. These figures are separate from your trip budget.",
        "Mesataret ditore të raportuara nga udhëtarët te Budget Your Trip. Intervali mbulon qytetet e përfshira. Shifrat nuk i shtohen buxhetit tënd.",
        "Medii zilnice raportate de călători pe Budget Your Trip. Intervalul acoperă orașele incluse. Sumele nu se adaugă la bugetul călătoriei.",
      )}</p>
      {values.map(row=>row.daily?.cities.map(city=><button type="button" key={city.id} onClick={()=>void openExternal(city.source)}>
        <span>{budgetCityLabel(city,locale)} · {decimal.format(city.local)} {city.currency} · {decimal.format(city.usd)} USD
          <br/><time dateTime={city.updated}>{reportDate.format(new Date(city.updated))}</time></span>
        <Icon name="external" size={14}/>
      </button>))}
    </details>}
    <p>{t(
      "Bütçe, seçtiğin süre ve tercihlerle aşağıdaki şehirlerdeki gezi maliyetini gösterir. İklim değerleri 1991–2020 ülke ortalamalarıdır.",
      "Costs reflect your trip length and settings in the cities listed below. Climate figures are national averages for 1991–2020.",
      "Kostot bazohen në kohëzgjatjen dhe preferencat e tua për qytetet më poshtë. Klima tregon mesataret kombëtare të viteve 1991–2020.",
      "Costurile reflectă durata și opțiunile tale pentru orașele de mai jos. Valorile climatice sunt medii naționale din 1991–2020.",
    )}</p>
    {values.map(row=>!!row.cities.length && <p key={row.code} className="bc-coverage"><strong>{row.name}</strong> · {row.cities.map(city=>budgetCityLabel(city,locale)).join(", ")}</p>)}
    <details className="bc-split" onToggle={e=>e.stopPropagation()}>
      <summary>{t("Hesaplama ve kaynaklar","Method and sources","Llogaritja dhe burimet","Calcul și surse")}</summary>
      <p>{t(
        "Her şehir için aynı geziyi hesaplıyoruz. Aralık, en düşük ve en yüksek tahminleri gösterir. Ortak giderler bir kez eklenir. Şehre özel ek tutarlar hariçtir. Gidiş ayı otomatik sezonda konaklama tutarını etkiler.",
        "Each city uses the same trip. The range spans the lowest and highest estimates. Shared extras count once. City overrides are excluded. The departure month affects lodging in automatic season mode.",
        "I njëjti udhëtim llogaritet për çdo qytet. Intervali tregon vlerësimin më të ulët dhe më të lartë. Shtesat e përbashkëta numërohen një herë. Shtesat lokale përjashtohen. Muaji ndikon te akomodimi në sezonin automatik.",
        "Folosim aceeași călătorie în fiecare oraș. Intervalul arată estimările minimă și maximă. Costurile comune se adaugă o dată. Excludem sumele specifice orașelor. Luna influențează cazarea în modul automat.",
      )}</p>
      <button type="button" onClick={()=>void openExternal(CITY_PRICE_SOURCE)}>Post Office · {CITY_PRICE_MONTH} (PDF) <Icon name="external" size={14}/></button>
      <p>World Bank Group · Climate Change Knowledge Portal · CRU TS4.09 · Climatic Research Unit (University of East Anglia) and Met Office</p>
      <p>{t("Aylık değerler yuvarlanmıştır.","Monthly values are rounded.","Vlerat mujore janë të rrumbullakosura.","Valorile lunare sunt rotunjite.")}</p>
      <button type="button" onClick={()=>void openExternal("https://climateknowledgeportal.worldbank.org/download-data")}>CCKP · CC BY 4.0 <Icon name="external" size={14}/></button>
      <button type="button" onClick={()=>void openExternal("https://crudata.uea.ac.uk/cru/data/hrg/cru_ts_4.09/")}>CRU · Open Government Licence <Icon name="external" size={14}/></button>
    </details>
  </div>;
});
