import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isTopSheet, registerSheet, subscribeSheetStack, unregisterSheet } from "../lib/sheetStack";
import { Icon } from "./Icon";
import { useI18n } from "../lib/i18n";

let openSheetCount = 0;
let rootWasInert = false;
let rootAriaHidden: string | null = null;
// A Suspense placeholder can be replaced by the actual sheet in the same
// commit. Hand the opener to its replacement until the next paint.
let pendingReturn: HTMLElement | null = null;

function lockBodyScroll() {
  openSheetCount += 1;
  document.body.classList.add("sheet-open");
  if (openSheetCount !== 1) return;
  const root = document.getElementById("root");
  if (!root) return;
  rootWasInert = root.inert;
  rootAriaHidden = root.getAttribute("aria-hidden");
  root.inert = true;
  root.setAttribute("aria-hidden", "true");
}

function unlockBodyScroll() {
  openSheetCount = Math.max(0, openSheetCount - 1);
  if (openSheetCount !== 0) return;
  document.body.classList.remove("sheet-open");
  const root = document.getElementById("root");
  if (!root) return;
  root.inert = rootWasInert;
  if (rootAriaHidden === null) root.removeAttribute("aria-hidden");
  else root.setAttribute("aria-hidden", rootAriaHidden);
}

function isTabStop(element: HTMLElement) {
  if (element.tabIndex < 0 || element.matches(':disabled, input[type="hidden"]') || element.closest("[hidden], [inert]")) return false;
  if (!element.getClientRects().length || ["hidden", "collapse"].includes(window.getComputedStyle(element).visibility)) return false;
  if (element.tagName === "SUMMARY" && !element.hasAttribute("tabindex")) {
    const parent = element.parentElement;
    if (parent?.tagName !== "DETAILS" || Array.from(parent.children).find(child => child.tagName === "SUMMARY") !== element) return false;
  }
  // Some browsers report rectangles for closed-details descendants even
  // though they cannot accept focus. Only the first summary stays active.
  for (let ancestor: HTMLElement | null = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.tagName === "DETAILS" && !ancestor.hasAttribute("open")) {
      const summary = Array.from(ancestor.children).find(child => child.tagName === "SUMMARY");
      if (!summary?.contains(element)) return false;
    }
  }
  return true;
}

function sheetTabBounds(sheet: HTMLElement) {
  // Native Tab handles the middle. Only the endpoints need visibility and
  // geometry reads, even for long country or airport lists.
  const candidates = Array.from(sheet.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], summary, [tabindex]"));
  if (candidates.some(element => element.tabIndex > 0)) {
    candidates.sort((first, second) => {
      const firstOrder = first.tabIndex > 0 ? first.tabIndex : Number.MAX_SAFE_INTEGER;
      const secondOrder = second.tabIndex > 0 ? second.tabIndex : Number.MAX_SAFE_INTEGER;
      return firstOrder - secondOrder;
    });
  }
  const first = candidates.find(isTabStop);
  return first ? { first, last: candidates.reverse().find(isTabStop) ?? first } : null;
}

export function Sheet({ open, title, onClose, children, size = "normal", step, dismissible = true, className = "", renderHeader, role = "dialog" }: {
  open: boolean;
  role?: "dialog" | "alertdialog";
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: "normal" | "large";
  step?: string;
  dismissible?: boolean;
  className?: string;
  renderHeader?: (close: () => void) => ReactNode;
}) {
  const { copy } = useI18n();
  const sheetRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  const sheetToken = useRef(Symbol("sheet"));
  const previousStep = useRef(step);
  const titleId = useId();
  const [topSheet, setTopSheet] = useState(open);
  const requestClose = useCallback(() => {
    if (!dismissible) return;
    // Resolve this sheet by its unique accessible title. The callback can also
    // be supplied to a custom header without exposing refs during rendering.
    const sheet = document.getElementById(titleId)?.closest('.sheet');
    if (sheet && !sheet.dispatchEvent(new Event("sheet:before-close", { cancelable: true }))) return;
    onClose();
  }, [onClose, dismissible, titleId]);
  useLayoutEffect(() => { onCloseRef.current = requestClose; }, [requestClose]);

  // Commit stacking and inert changes before the focus frame runs. Otherwise
  // an opening or just-uncovered sheet can still be inert when focus is sent.
  useLayoutEffect(() => {
    if (!open) return;
    const token = sheetToken.current;
    const container = sheetRef.current;
    const active = document.activeElement;
    // React may reconnect this effect with focus already inside the dialog.
    // Its own close button can never be the opener we should return to.
    const previousFocus = active instanceof HTMLElement && active !== document.body && active.isConnected && !container?.contains(active)
      ? active : pendingReturn;
    pendingReturn = null;
    const updateTopSheet = () => setTopSheet(isTopSheet(token));
    const unsubscribe = subscribeSheetStack(updateTopSheet);
    registerSheet(token, () => onCloseRef.current());
    updateTopSheet();
    const onKey = (event: KeyboardEvent) => {
      if (!isTopSheet(token)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !sheetRef.current) return;
      const bounds = sheetTabBounds(sheetRef.current);
      if (!bounds) return;
      const { first, last } = bounds;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    lockBodyScroll();
    const focusFrame = window.requestAnimationFrame(() => {
      const sheet = sheetRef.current;
      if (!sheet || !isTopSheet(token)) return;
      // Keep focus if the user already tapped a field while the sheet opened.
      if (document.activeElement && sheet.contains(document.activeElement)) return;
      const preferred = sheet.querySelector<HTMLElement>("[data-autofocus]")
        || sheet.querySelector<HTMLElement>(".sheet-header button:not([disabled])")
        || sheet.querySelector<HTMLElement>("button:not([disabled]), a[href]");
      preferred?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", onKey);
      const wasTopSheet = isTopSheet(token);
      unsubscribe();
      unregisterSheet(token);
      unlockBodyScroll();
      if (wasTopSheet && previousFocus?.isConnected) {
        pendingReturn = previousFocus;
        window.requestAnimationFrame(() => {
          if (pendingReturn !== previousFocus) return;
          pendingReturn = null;
          const focused = document.activeElement;
          if (focused && focused !== document.body && focused.isConnected && !container?.contains(focused)) return;
          if (previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
        });
      }
    };
  }, [open]);

  // A new form step starts at the top. Keep the sheet mounted so focus,
  // scroll lock and the original return target survive the change.
  useLayoutEffect(() => {
    const changed = previousStep.current !== step;
    previousStep.current = step;
    const sheet = sheetRef.current;
    if (!open || !changed || !step || !sheet || !isTopSheet(sheetToken.current)) return;
    const body = sheet.querySelector<HTMLElement>(":scope > .sheet-body");
    if (body) {
      body.scrollTop = 0;
      // Only an in-place step change animates the form. Opening the
      // dialog already has its own transition.
      body.dataset.step = step;
    }
    sheet.querySelector<HTMLElement>(":scope > .sheet-header h2")?.focus({ preventScroll: true });
  }, [open, step]);

  if (!open) return null;
  return createPortal(
    <div className="sheet-layer" role="presentation" style={{ zIndex: topSheet ? 131 : 130 }} inert={!topSheet || undefined} aria-hidden={!topSheet || undefined} onMouseDown={(event) => {
      if (event.currentTarget === event.target) onCloseRef.current();
    }}>
      <section ref={sheetRef} className={`sheet ${size === "large" ? "sheet-large" : ""} ${className}`} role={role} aria-modal={topSheet || undefined} aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 key={step} id={titleId} tabIndex={step ? -1 : undefined} className={renderHeader ? "sr-only" : undefined}>{title}</h2>
          {renderHeader ? renderHeader(requestClose) : <button className="icon-button compact" disabled={!dismissible} onClick={requestClose} aria-label={copy("Kapat", "Close")}><Icon name="close" size={20} /></button>}
        </header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
