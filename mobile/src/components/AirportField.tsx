import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Icon } from "./Icon";
import { airportTitle, searchAirports, type AirportOption } from "../lib/airports";
import { useI18n } from "../lib/i18n";
import { airportLifecycle } from "../../../lib/airport-lifecycle";
import "./airport-field.css";

// Mobil havalimanı seçici: kullanıcı şehir, ülke, havalimanı adı veya
// IATA koduyla arar; IATA bilmek zorunda değildir. Sonuç satırı ad,
// şehir, ülke ve IATA gösterir. Arama sunucudadır (ortak /api/airports).

type AirportFieldProps = {
  label: string;
  value: AirportOption | null;
  onChange: (option: AirportOption | null) => void;
  placeholder?: string;
  required?: boolean;
  error?: string;
};

// aria-activedescendant keeps focus on the input. Reveal its option without
// scrolling the entire form or interfering with a finger's drag.
function revealOption(list: HTMLElement) {
  const row = list.querySelector('[aria-selected="true"]');
  if (!row) return;
  const box = row.getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  if (box.top < bounds.top + 6) list.scrollTop += box.top - bounds.top - 6;
  else if (box.bottom > bounds.bottom - 6) list.scrollTop += box.bottom - bounds.bottom + 6;
}

// Keep the form stationary. Fit the popup on the side with room for results
// inside the keyboard's visual viewport and, when present, the editor sheet.
function positionOptions(field: HTMLElement, list: HTMLElement, keyboardMove: RefObject<boolean>) {
  const sheet = field.closest(".sheet-body");
  const viewport = window.visualViewport;
  const scrollRoot = sheet ?? window;
  const shell = !sheet ? field.closest(".app-shell") : null;
  const topBar = shell?.querySelector(".shared-topbar");
  const bottomBar = shell?.querySelector(".bottom-nav");
  const place = () => {
    const box = field.getBoundingClientRect();
    const bounds = sheet?.getBoundingClientRect();
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const nav = bottomBar?.getBoundingClientRect();
    const above = box.top - Math.max(top, bounds?.top ?? topBar?.getBoundingClientRect().bottom ?? top);
    const below = Math.min(bottom, bounds?.bottom ?? (nav?.height ? nav.top : bottom)) - box.bottom;
    const up = below < 180 && above > below;
    list.style.top = up ? "auto" : "";
    list.style.bottom = up ? "calc(100% + 6px)" : "";
    const height = `${Math.max(76, Math.min(300, Math.floor(up ? above : below) - 12))}px`;
    if (height !== list.style.maxHeight) {
      list.style.maxHeight = height;
      if (keyboardMove.current) revealOption(list);
    }
  };
  const resize = () => {
    // A rotation can leave the focused input entirely below the sheet.
    // Keep it reachable, but do not pull it back during manual scrolling.
    if (sheet && field.contains(document.activeElement)) {
      document.activeElement?.scrollIntoView({ block: "nearest" });
    }
    place();
    if (keyboardMove.current) revealOption(list);
  };
  place();
  if (window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
    list.animate?.([{ opacity: .65 }, { opacity: 1 }], { duration: 130, easing: "ease-out" });
  }
  scrollRoot.addEventListener("scroll", place, { passive: true });
  window.addEventListener("resize", resize);
  viewport?.addEventListener("resize", resize);
  viewport?.addEventListener("scroll", place);
  return () => {
    scrollRoot.removeEventListener("scroll", place);
    window.removeEventListener("resize", resize);
    viewport?.removeEventListener("resize", resize);
    viewport?.removeEventListener("scroll", place);
  };
}

export function AirportField({ label, value, onChange, placeholder, required = false, error }: AirportFieldProps) {
  const { copy } = useI18n();
  const lifecycleLabel = copy("Artık kapalı · tarihî havalimanı", "Now closed · historical airport", "Tani i mbyllur · aeroport historik");
  const selectedLifecycle = value ? airportLifecycle(value.iata, value.countryCode) : null;
  // Older flight records may only contain the airport code, repeated as its name.
  const selectedTitle = value ? airportTitle(value)?.trim() || value.iata : "";
  const selectedCode = value && selectedTitle.toUpperCase() !== value.iata ? value.iata : "";
  const selectedDetail = value ? [value.name, value.country]
    .map(part => part?.trim())
    .filter(part => part && part !== selectedTitle && part.toUpperCase() !== value.iata)
    .join(" · ") : "";
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; requestId: number; rows: AirportOption[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);
  const generation = useRef(0);
  const currentQuery = useRef("");
  const wantsOpen = useRef(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const keyboardMove = useRef(false);
  const inputId = useId();
  const listId = useId();
  const options = result?.query === query.trim() ? result.rows : [];

  useEffect(() => {
    if (open && wrapperRef.current && listRef.current) return positionOptions(wrapperRef.current, listRef.current, keyboardMove);
  }, [open]);

  useEffect(() => {
    if (keyboardMove.current && listRef.current) revealOption(listRef.current);
  }, [open, activeIndex]);

  useEffect(() => {
    // WebKit can deliver the first input before the mount effect runs.
    // An older (empty) render must not dismiss the newly typed query.
    const term = query.trim();
    if (!value && term !== currentQuery.current) return;
    // Alan temizlendiğinde veya seçim yapıldığında da önceki ağ cevabını
    // geçersiz kıl; geç gelen sonuç kapatılmış listeyi yeniden açmasın.
    const requestId = ++generation.current;
    if (value || term.length < 2) {
      if (value) {
        currentQuery.current = "";
        setQuery("");
      }
      setResult(null);
      wantsOpen.current = false;
      setOpen(false);
      setActiveIndex(-1);
      setLoading(false);
      setFailed(false);
      return;
    }
    setResult(null);
    setActiveIndex(-1);
    setOpen(wantsOpen.current);
    setLoading(true);
    setFailed(false);
    const timer = window.setTimeout(() => {
      searchAirports(term)
        .then((rows) => {
          if (requestId !== generation.current) return;
          setResult({ query: term, requestId, rows });
          setOpen(wantsOpen.current);
          setActiveIndex(wantsOpen.current && rows.length ? 0 : -1);
        })
        .catch(() => {
          if (requestId !== generation.current) return;
          setResult({ query: term, requestId, rows: [] });
          setFailed(true);
          setOpen(wantsOpen.current);
        })
        .finally(() => {
          if (requestId === generation.current) setLoading(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(timer);
      if (generation.current === requestId) generation.current += 1;
    };
  }, [query, value, retry]);

  useEffect(() => {
    const closeFromOutside = (event: PointerEvent | FocusEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        wantsOpen.current = false;
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("focusin", closeFromOutside);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("focusin", closeFromOutside);
    };
  }, []);

  const selectOption = (option: AirportOption) => {
    // Fence even a captured click/Enter closure from an earlier render. A→B→A
    // searches must not make a prior A result selectable again.
    if (!wantsOpen.current || !result || result.requestId !== generation.current
      || result.query !== currentQuery.current || !result.rows.includes(option)) return;
    generation.current += 1;
    wantsOpen.current = false;
    currentQuery.current = "";
    onChange(option);
    setOpen(false);
    setQuery("");
    setResult(null);
    setLoading(false);
    setFailed(false);
    setActiveIndex(-1);
  };

  const reopen = () => {
    keyboardMove.current = false;
    wantsOpen.current = query.trim().length >= 2;
    setOpen(wantsOpen.current);
    setActiveIndex(options.length ? 0 : -1);
  };

  const retrySearch = () => {
    if (!failed || loading || currentQuery.current !== query.trim()) return;
    wantsOpen.current = true;
    inputRef.current?.focus({ preventScroll: true });
    setFailed(false);
    setLoading(true);
    setRetry(attempt => attempt + 1);
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent?.isComposing) {
      if (event.key === "Escape") event.stopPropagation();
      return;
    }
    if (event.key === "Tab" && open && failed && !event.shiftKey) return;
    if (event.key === "Tab" || event.key === "Escape") {
      if (event.key === "Escape" && open) {
        event.preventDefault();
        event.stopPropagation?.();
      }
      wantsOpen.current = false;
      setOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (event.key === "Enter" && open && !options.length) {
      event.preventDefault();
      retrySearch();
      return;
    }
    if (!options.length || (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter")) return;
    if (event.key === "Enter") {
      if (open && activeIndex >= 0) {
        event.preventDefault();
        selectOption(options[activeIndex]);
        window.requestAnimationFrame(() => {
          const button = selectedRef.current;
          if (!button || document.activeElement !== document.body) return;
          button.focus({ preventScroll: true });
          button.scrollIntoView({ block: "nearest" });
        });
      }
      return;
    }
    event.preventDefault();
    keyboardMove.current = true;
    wantsOpen.current = true;
    setOpen(true);
    setActiveIndex((current) => event.key === "ArrowDown"
      ? current < options.length - 1 ? current + 1 : 0
      : current > 0 ? current - 1 : options.length - 1);
  };

  return (
    <div className={`airport-field${error ? " planner-invalid" : ""}`} ref={wrapperRef}>
      <label htmlFor={!value ? inputId : undefined}>
        <span>{label}{required && <em className="required-mark"> · {copy("zorunlu", "required")}</em>}</span>
        {value ? (
          <button
            ref={selectedRef}
            type="button"
            className="airport-field-selected"
            aria-invalid={!!error}
            aria-describedby={error ? `${inputId}-error` : undefined}
            onClick={() => {
              onChange(null);
              setQuery("");
              window.requestAnimationFrame(() => {
                if (document.activeElement === document.body) inputRef.current?.focus();
              });
            }}
            aria-label={`${label}. ${copy(`${selectedTitle} seçimini değiştir`, `Change ${selectedTitle} selection`, `Ndrysho zgjedhjen ${selectedTitle}`)}${selectedCode ? ` · ${selectedCode}` : ""}${selectedLifecycle ? `. ${lifecycleLabel}` : ""}`}
          >
            <span>
              <strong>{selectedTitle}{selectedCode && <em style={{ whiteSpace: "nowrap" }}>{selectedCode}</em>}</strong>
              {selectedDetail && <small>{selectedDetail}</small>}
              {selectedLifecycle && <small>{lifecycleLabel}</small>}
            </span>
            <Icon name="close" size={16} />
          </button>
        ) : (
          <input
            ref={inputRef}
            id={inputId}
            value={query}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
            aria-required={required}
            aria-invalid={!!error}
            aria-describedby={error ? `${inputId}-error` : undefined}
            required={required}
            inputMode="search"
            autoComplete="off"
            autoCorrect="off"
            placeholder={placeholder || copy("Şehir, ülke veya havalimanı yaz", "Type a city, country or airport")}
            onChange={(event) => {
              const next = event.target.value;
              if (next === query) return;
              keyboardMove.current = false;
              generation.current += 1;
              currentQuery.current = next.trim();
              wantsOpen.current = currentQuery.current.length >= 2;
              setQuery(next);
              setResult(null);
              setActiveIndex(-1);
              setOpen(wantsOpen.current);
              setLoading(wantsOpen.current);
              setFailed(false);
            }}
            onFocus={reopen}
            onClick={() => { if (!open) reopen(); }}
            onKeyDown={onInputKeyDown}
          />
        )}
      </label>
      {error && <p id={`${inputId}-error`} className="planner-field-error" role="alert">{error}</p>}
      {open && !value && (
        <div
          ref={listRef}
          className="airport-field-options"
          // Geometry has to settle before scrolling to the keyboard selection,
          // even with the app's reduced-motion transition-duration override.
          style={{ overscrollBehaviorY: "contain", transitionProperty: "none" }}
          onPointerDown={() => { keyboardMove.current = false; }}
          onWheel={() => { keyboardMove.current = false; }}
          id={listId}
          role={failed ? "group" : "listbox"}
          aria-busy={loading || undefined}
          aria-label={copy(`${label} sonuçları`, `${label} results`, `Rezultatet për ${label}`)}
        >
          {loading && !options.length && <p className="airport-field-note" role="status">{copy("Aranıyor…", "Searching…")}</p>}
          {failed && !loading && <>
            <p className="airport-field-note" role="status">{copy("Arama şu an yapılamadı. Bağlantını kontrol edip tekrar dene.", "Search is unavailable. Check your connection and try again.")}</p>
            <button type="button" className="airport-retry" onClick={retrySearch}
              onKeyDown={event => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                inputRef.current?.focus({ preventScroll: true });
                wantsOpen.current = false;
                setOpen(false);
              }}>
              {copy("Tekrar dene", "Try again", "Provo përsëri")}
            </button>
          </>}
          {!loading && !failed && !options.length && query.trim().length >= 2 && (
            <p className="airport-field-note" role="status">{copy("Sonuç yok. Şehir veya havalimanı adıyla dene.", "No results. Try a city or airport name.")}</p>
          )}
          {options.map((option, index) => (
            <button
              type="button"
              key={option.iata}
              id={`${listId}-option-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={activeIndex === index}
              className={activeIndex === index ? "active" : ""}
              onPointerMove={event => {
                if (event.pointerType !== "mouse" || event.buttons) return;
                keyboardMove.current = false;
                setActiveIndex(index);
              }}
              onClick={() => selectOption(option)}
            >
              <strong>{airportTitle(option)} <em style={{ whiteSpace: "nowrap" }}>{option.iata}</em></strong>
              <small>{option.name} · {option.country}</small>
              {airportLifecycle(option.iata, option.countryCode) && <small>{lifecycleLabel}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
