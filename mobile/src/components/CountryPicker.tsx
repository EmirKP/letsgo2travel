import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { CountryFlag } from "./CountryFlag";
import { ISO_3166 } from "../data/countries";
import { useI18n } from "../lib/i18n";
import { appRegionName } from "../lib/localeFormatting";
import { normalizeSearchText } from "../lib/searchText";
import "./country-picker-search.css";

export type CountryPickerOption = {
  code: string;
  name: string;
  meta?: string;
  flagCode?: string;
};

// Forms persist either ISO-2 or ISO-3. Index the local names once on first
// open, without changing the codes or the set of choices supplied by the form.
const aliases = new Map<string, string[]>();
function countryAliases(code: string) {
  if (!aliases.size) {
    for (const country of ISO_3166) {
      const terms = [country.alpha2, country.alpha3, country.name,
        ...(["tr", "en", "sq", "ro"] as const).map(locale => appRegionName(country.alpha2, locale, country.name)),
      ].map(normalizeSearchText);
      aliases.set(country.alpha2, terms);
      aliases.set(country.alpha3, terms);
    }
  }
  return aliases.get(code.toUpperCase()) || [];
}

function makeTabStop(container: HTMLElement, option: HTMLElement) {
  const previous = container.querySelector<HTMLElement>('[role="option"][tabindex="0"]');
  if (previous && previous !== option) previous.tabIndex = -1;
  option.tabIndex = 0;
}

export function CountryPicker({ value, options, onChange, label, placeholder, searchPlaceholder, includeWorldwide = false, disabled = false }: {
  value: string;
  options: CountryPickerOption[];
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  searchPlaceholder?: string;
  includeWorldwide?: boolean;
  disabled?: boolean;
}) {
  const { copy } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  function search(text: string) {
    if (list.current) list.current.scrollTop = 0;
    setQuery(text);
  }
  function clearSearch() {
    search("");
    input.current?.focus({ preventScroll: true });
  }
  const selected = options.find((option) => option.code === value);
  const normalizedQuery = normalizeSearchText(query);
  const choose = useCallback((code: string) => {
    onChange(code);
    setOpen(false);
    setQuery("");
  }, [onChange]);

  // Reuse the rows that remain visible while the query changes. Closed pickers
  // need only the trigger, even when the parent re-renders on every keystroke.
  const entries = useMemo(() => open ? options.map(option => ({
    code: option.code,
    exact: [normalizeSearchText(option.name), normalizeSearchText(option.code), ...countryAliases(option.code)],
    terms: normalizeSearchText(`${option.name} ${option.meta || ""} ${option.code}`),
    row: <button type="button" role="option" tabIndex={-1} aria-label={[option.name, option.meta].filter(Boolean).join(", ")} aria-selected={value === option.code} className={value === option.code ? "selected" : ""} key={option.code} onClick={() => choose(option.code)}>
      <CountryFlag code={option.flagCode || option.code} label={option.name} />
      <span><strong>{option.name}</strong>{option.meta && <small>{option.meta}</small>}</span>
      {value === option.code && <Icon name="check" size={19} />}
    </button>,
  })) : [], [open, options, value, choose]);
  const filtered = useMemo(() => {
    if (!normalizedQuery) return entries;
    const exact = [], partial = [];
    for (const item of entries) {
      if (item.exact.includes(normalizedQuery)) exact.push(item);
      else if (item.terms.includes(normalizedQuery) || item.exact.some(term => term.includes(normalizedQuery))) partial.push(item);
    }
    return [...exact, ...partial];
  }, [entries, normalizedQuery]);
  const showWorldwide = includeWorldwide && !normalizedQuery;

  // The list is a single Tab stop, even with 250 countries. Arrow navigation
  // moves real focus, so the browser also scrolls the focused row into view.
  useEffect(() => {
    const container = list.current;
    if (!open || !container) return;
    const target = container.querySelector<HTMLElement>('[role="option"]:focus') || container.querySelector<HTMLElement>('[role="option"]');
    if (target) makeTabStop(container, target);
  }, [filtered, open, showWorldwide]);

  function navigateOptions(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const fromSearch = event.target === input.current;
    const key = event.key;
    if (fromSearch && key === "Enter") {
      event.preventDefault();
      if (!normalizedQuery || !filtered.length) return;
      const [first, second] = filtered;
      if (!second || (first.exact.includes(normalizedQuery) && !second.exact.includes(normalizedQuery))) choose(first.code);
      else list.current?.querySelector<HTMLElement>('[role="option"]')?.focus();
      return;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp" && (fromSearch || (key !== "Home" && key !== "End"))) return;
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="option"]') || []);
    if (!rows.length) return;
    event.preventDefault();
    const index = rows.indexOf(event.target as HTMLElement);
    if (key === "Home") rows[0].focus();
    else if (key === "End" || (fromSearch && key === "ArrowUp")) rows[rows.length - 1].focus();
    else if (key === "ArrowUp" && index <= 0) input.current?.focus({ preventScroll: true });
    else rows[Math.min(rows.length - 1, index + (key === "ArrowDown" ? 1 : -1))].focus();
  }

  return <>
    <label className="country-picker-field">
      <span>{label}</span>
      <button type="button" className={`country-picker-trigger ${selected?.meta ? "has-meta" : ""}`.trim()} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {selected ? <CountryFlag code={selected.flagCode || selected.code} label={selected.name} /> : <Icon name="globe" size={20} />}
        <strong>{selected?.name || placeholder}</strong>
        {selected?.meta && <small>{selected.meta}</small>}
        <Icon name="chevron" size={18} />
      </button>
    </label>
    <Sheet open={open} title={label} onClose={() => { setOpen(false); setQuery(""); }} size="large" className="country-picker-dialog">
      <div className="country-picker-sheet">
        <label className="country-picker-search">
          <Icon name="search" size={18} />
          <input ref={input} data-autofocus type="search" autoComplete="off" value={query} onKeyDown={navigateOptions} onChange={(event) => search(event.target.value)} aria-label={searchPlaceholder || copy("Ülke ara", "Search countries")} placeholder={searchPlaceholder || copy("Ülke ara", "Search countries")} />
          {query && <button type="button" onClick={clearSearch} aria-label={copy("Aramayı temizle", "Clear search")}><Icon name="close" size={17} /></button>}
        </label>
        <p className="country-picker-result-count" role="status">{filtered.length === 1
          ? copy("1 ülke", "1 country", "1 shtet")
          : copy(`${filtered.length} ülke`, `${filtered.length} countries`, `${filtered.length} shtete`)}</p>
        <div ref={list} className="country-picker-options" role="listbox" aria-label={label} onKeyDown={navigateOptions}
          onFocus={event => { if (event.target.matches('[role="option"]')) makeTabStop(event.currentTarget, event.target); }}>
          {showWorldwide && <button type="button" role="option" tabIndex={-1} aria-selected={!value} className={!value ? "selected" : ""} onClick={() => choose("")}><span className="country-picker-world"><Icon name="globe" size={20} /></span><span><strong>{copy("Tüm dünya", "Worldwide")}</strong><small>{copy("Ülke filtresi olmadan ara", "Search without a country filter")}</small></span>{!value && <Icon name="check" size={19} />}</button>}
          {filtered.map(item => item.row)}
          {!filtered.length && <div className="country-picker-empty"><Icon name="search" size={23} /><strong>{copy("Eşleşen ülke bulunamadı", "No matching country")}</strong><small>{copy("Ülke adını veya ülke kodunu dene.", "Try a country name or country code.")}</small>{query && <button type="button" className="secondary-button" onClick={clearSearch}>{copy("Aramayı temizle", "Clear search")}</button>}</div>}
        </div>
      </div>
    </Sheet>
  </>;
}
