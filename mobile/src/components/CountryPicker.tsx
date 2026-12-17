import { useCallback, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { CountryFlag } from "./CountryFlag";
import { useI18n } from "../lib/i18n";
import { normalizeSearchText } from "../lib/searchText";
import "./country-picker-search.css";

export type CountryPickerOption = {
  code: string;
  name: string;
  meta?: string;
  flagCode?: string;
};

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
    terms: normalizeSearchText(`${option.name} ${option.meta || ""} ${option.code}`),
    row: <button type="button" role="option" aria-selected={value === option.code} className={value === option.code ? "selected" : ""} key={option.code} onClick={() => choose(option.code)}>
      <CountryFlag code={option.flagCode || option.code} label={option.name} />
      <span><strong>{option.name}</strong>{option.meta && <small>{option.meta}</small>}</span>
      {value === option.code && <Icon name="check" size={19} />}
    </button>,
  })) : [], [open, options, value, choose]);
  const filtered = normalizedQuery ? entries.filter(item => item.terms.includes(normalizedQuery)) : entries;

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
          <input ref={input} data-autofocus type="search" autoComplete="off" value={query} onChange={(event) => search(event.target.value)} aria-label={searchPlaceholder || copy("Ülke ara", "Search countries")} placeholder={searchPlaceholder || copy("Ülke ara", "Search countries")} />
          {query && <button type="button" onClick={clearSearch} aria-label={copy("Aramayı temizle", "Clear search")}><Icon name="close" size={17} /></button>}
        </label>
        <p className="country-picker-result-count" role="status">{filtered.length === 1
          ? copy("1 ülke", "1 country", "1 shtet")
          : copy(`${filtered.length} ülke`, `${filtered.length} countries`, `${filtered.length} shtete`)}</p>
        <div ref={list} className="country-picker-options" role="listbox" aria-label={label}>
          {includeWorldwide && !normalizedQuery && <button type="button" role="option" aria-selected={!value} className={!value ? "selected" : ""} onClick={() => choose("")}><span className="country-picker-world"><Icon name="globe" size={20} /></span><span><strong>{copy("Tüm dünya", "Worldwide")}</strong><small>{copy("Ülke filtresi olmadan ara", "Search without a country filter")}</small></span>{!value && <Icon name="check" size={19} />}</button>}
          {filtered.map(item => item.row)}
          {!filtered.length && <div className="country-picker-empty"><Icon name="search" size={23} /><strong>{copy("Eşleşen ülke bulunamadı", "No matching country")}</strong><small>{copy("Ülke adını veya ülke kodunu dene.", "Try a country name or country code.")}</small>{query && <button type="button" className="secondary-button" onClick={clearSearch}>{copy("Aramayı temizle", "Clear search")}</button>}</div>}
        </div>
      </div>
    </Sheet>
  </>;
}
