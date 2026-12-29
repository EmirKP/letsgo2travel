import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Icon } from "../components/Icon";
import { PageHero } from "../components/PageHero";
import { destinationArtwork } from "../data/artwork";
import { randomRouteFor, routeByDestinationCode } from "../data/routes";
import { useI18n } from "../lib/i18n";
import { hapticSuccess } from "../lib/native";
import { usePassportPreference } from "../hooks/usePassportPreference";
import { plannerEntry, plannerPassportLabel } from "../../../lib/planner-passport";
import type { RouteSuggestion } from "../types";

type Budget = "economy" | "balanced" | "premium";
type Entry = "easy" | "all";
type Pace = "easy" | "balanced" | "adventure";

export function SurpriseScreen({ ownerId, initialRoute, onSelect, onBuildRoute, onNotice }: {
  ownerId?: string | null;
  initialRoute?: RouteSuggestion | null;
  onSelect: (route: RouteSuggestion) => void;
  onBuildRoute: (route: RouteSuggestion) => void;
  onNotice: (message: string) => void;
}) {
  const { copy, locale } = useI18n();
  const passport = usePassportPreference(ownerId);
  const selectedPassport = { passportCountry: passport.country, passportType: passport.type };
  const [rawRoute, setRoute] = useState<RouteSuggestion | null>(() => initialRoute || null);
  const route = rawRoute ? { ...rawRoute, ...plannerEntry(selectedPassport, rawRoute.country, locale) } : null;
  const [budget, setBudget] = useState<Budget>("balanced");
  const [entry, setEntry] = useState<Entry>("easy");
  const effectiveEntry = passport.country && passport.type ? entry : "all";
  const [pace, setPace] = useState<Pace>("balanced");
  const [spinning, setSpinning] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (initialRoute) setRoute(initialRoute);
  }, [initialRoute]);

  useEffect(() => {
    if (!route?.destinationCode) return;
    const localizedRoute = routeByDestinationCode(route.destinationCode, locale);
    if (localizedRoute) setRoute(localizedRoute);
  }, [locale, route?.destinationCode]);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  const surpriseMe = () => {
    if (spinning) return;
    setSpinning(true);
    timer.current = window.setTimeout(() => {
      const next = randomRouteFor({ budget, entry: effectiveEntry, pace, ...selectedPassport }, locale);
      if (!next) {
        setSpinning(false); timer.current = null;
        onNotice(copy("Bu seçimlere uygun doğrulanmış rota bulunamadı. Giriş tercihini veya diğer seçimlerini değiştir.", "No verified route matches these choices. Change your entry preference or other choices.", "Nuk u gjet itinerar i verifikuar për këto zgjedhje. Ndrysho preferencën e hyrjes ose zgjedhjet e tjera."));
        return;
      }
      setRoute(next);
      onSelect(next);
      setSpinning(false);
      timer.current = null;
      void hapticSuccess();
      onNotice(copy(`${next.name} tercihlerin için seçildi.`, `${next.name} was picked for your preferences.`, `${next.name} u zgjodh sipas preferencave të tua.`));
    }, 560);
  };

  const choice = <T extends Budget | Entry | Pace>(value: T, current: T, set: Dispatch<SetStateAction<T>>, tr: string, en: string, sq: string) => <button type="button" className={value === current ? "active" : ""} aria-pressed={value === current} onClick={() => set(value)}>{copy(tr, en, sq)}</button>;

  return <div className="screen surprise-screen surprise-v14">
    <PageHero scene="journey" title={copy("Beni Şaşırt", "Surprise Me")} subtitle={copy("Tercihlerini seç. Sıradaki rotanı birlikte bulalım.", "Choose your preferences. Find your next journey.")} />

    <p className="info-box">{plannerPassportLabel(selectedPassport, locale)}{!passport.country && <> · {copy("Girişe göre öneri için Profil → Pasaport tercihim bölümünden seçim yapabilirsin.", "For entry-based suggestions, choose a document in Profile → My passport preference.", "Për sugjerime sipas hyrjes, zgjidh dokumentin te Profili → Preferenca ime e pasaportës.")}</>}</p>

    <section className="surprise-preferences" aria-label={copy("Sürpriz rota tercihleri", "Surprise route preferences")}>
      <fieldset><legend><b>1</b><span><strong>{copy("Bütçe", "Budget")}</strong><small>{copy("Bu gezi ne kadar rahat olsun?", "How flexible should the spend be?")}</small></span></legend><div>{choice("economy", budget, setBudget, "Ekonomik", "Economy", "Ekonomik")}{choice("balanced", budget, setBudget, "Dengeli", "Balanced", "I ekuilibruar")}{choice("premium", budget, setBudget, "Rahat", "Premium", "Premium")}</div></fieldset>
      <fieldset><legend><b>2</b><span><strong>{copy("Giriş kolaylığı", "Entry preference")}</strong><small>{copy("Vize kolaylığı önceliğin mi?", "Is easy entry a priority?")}</small></span></legend><div>{passport.country && passport.type && choice("easy", effectiveEntry, setEntry, "Kolay giriş", "Easy entry", "Hyrje e lehtë")}{choice("all", effectiveEntry, setEntry, "Fark etmez", "Any", "Pa preferencë")}</div></fieldset>
      <fieldset><legend><b>3</b><span><strong>{copy("Tempo", "Pace")}</strong><small>{copy("Nasıl bir deneyim istiyorsun?", "What kind of experience do you want?")}</small></span></legend><div>{choice("easy", pace, setPace, "Sakin", "Easy", "I qetë")}{choice("balanced", pace, setPace, "Dengeli", "Balanced", "I ekuilibruar")}{choice("adventure", pace, setPace, "Macera", "Adventure", "Aventurë")}</div></fieldset>
      <button className={`surprise-main-action ${spinning ? "loading" : ""}`} type="button" onClick={surpriseMe} disabled={spinning}>{spinning ? <span className="button-loader" /> : <Icon name="sparkles" size={20} />}<span><strong>{spinning ? copy("Rotan seçiliyor…", "Picking your route…") : copy("Beni şaşırt", "Surprise me")}</strong><small>{copy("Tercihlerime uygun bir rota bul", "Find a route that fits my choices")}</small></span></button>
    </section>

    {!route && <section className="surprise-promise"><span><Icon name="shield" size={22} /></span><div><strong>{copy("Boş bir öneri değil", "More than a random suggestion")}</strong><p>{copy("Sonuçta süre, bütçe, giriş bilgisi, neden uygun olduğu ve rotaya dönüştürme adımı bulunacak.", "Your result includes duration, budget, entry information, why it fits and a direct way to build the route.")}</p></div></section>}

    {route && <article className="surprise-result-v14" aria-live="polite">
      <div className="surprise-result-image" style={{ backgroundImage: `url(${destinationArtwork(route.destinationCode)})` }} role="img" aria-label={`${route.name}, ${route.country}`} />
      <div className="surprise-result-content">
        <div className="surprise-result-label"><span><Icon name="check" size={15} />{copy("SANA UYGUN ROTA", "YOUR MATCH")}</span><em>{route.scores.overall}% {copy("uyum", "match")}</em></div>
        <h2>{route.name}</h2><p className="surprise-country">{route.country}</p>
        <p className="surprise-why">{route.why}</p>
        <div className="surprise-facts">
          <div><Icon name="wallet" size={18} /><span><small>{copy("Bütçe", "Budget")}</small><strong>{route.estimatedBudget}</strong></span></div>
          <div><Icon name="calendar" size={18} /><span><small>{copy("İdeal süre", "Ideal stay")}</small><strong>{route.idealDuration}</strong></span></div>
          <div><Icon name="passport" size={18} /><span><small>{copy("Giriş", "Entry")}</small><strong>{route.visaStatus}</strong></span></div>
        </div>
        <div className="surprise-result-actions"><button className="primary-wide" onClick={() => onBuildRoute(route)}><Icon name="route" size={19} /> {copy("Bu rotayı planla", "Plan this route")}</button><button className="secondary-wide" onClick={surpriseMe} disabled={spinning}><Icon name="refresh" size={18} /> {copy("Başka bir rota seç", "Pick another route")}</button></div>
      </div>
    </article>}
  </div>;
}
