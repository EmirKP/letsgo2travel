import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "../lib/i18n";
import { appTools, type AppShortcutId } from "../lib/appTools";
import { DEFAULT_HOME_SHORTCUTS, HOME_SHORTCUT_LIMIT } from "../lib/homeShortcuts";
import { Sheet } from "./Sheet";
import { Icon } from "./Icon";
import { TravelToolArtwork } from "./TravelToolArtwork";
import "./home-shortcuts.css";

// Moving the captured button in the DOM can end a drag after the first swap.
// Preview with transforms, then commit the order once on pointerup.
function beginReorder(event: ReactPointerEvent<HTMLButtonElement>, list: HTMLOListElement, from: number, commit: (to: number) => void) {
  const handle = event.currentTarget;
  if (!list.parentElement || list.children.length < 2) return;
  const scroller = list.parentElement;
  const rows = Array.from(list.children) as HTMLElement[];
  const boxes = rows.map(row => row.getBoundingClientRect());
  const active = boxes[from];
  const gap = boxes[1].top - boxes[0].bottom;
  const bounds = scroller.getBoundingClientRect();
  const { pointerId, clientY } = event;
  const initialScroll = scroller.scrollTop;
  let y = clientY, frame = 0, target = from, last = event.timeStamp, stopped = false;

  function paint(time: number) {
    frame = 0;
    // Scroll only while approaching a clipped row. Keep speed independent
    // of display refresh rate and stop requesting frames at either edge.
    const scroll = scroller.scrollTop - initialScroll;
    const end = boxes[boxes.length - 1].bottom;
    const speed = y > bounds.bottom - 30 ? Math.min(1, (y - bounds.bottom + 30) / 30)
      : y < bounds.top + 30 ? Math.max(-1, (y - bounds.top - 30) / 30) : 0;
    if (time > last && ((speed > 0 && end - scroll > bounds.bottom) || (speed < 0 && boxes[0].top - scroll < bounds.top))) {
      const step = Math.max(1, Math.abs(speed) * Math.min(32, time - last) * .48);
      const before = scroller.scrollTop;
      scroller.scrollTop += Math.sign(speed) * step;
      if (scroller.scrollTop !== before) frame = window.requestAnimationFrame(paint);
    }
    last = time;
    const shift = Math.max(boxes[0].top - active.top, Math.min(end - active.bottom, y - clientY + scroller.scrollTop - initialScroll));
    rows[from].style.transform = `translateY(${shift}px)`;
    const previous = target;
    target = from;
    while (target < boxes.length - 1 && active.bottom + shift > boxes[target + 1].top + boxes[target + 1].height / 2) target++;
    while (target > 0 && active.top + shift < boxes[target - 1].top + boxes[target - 1].height / 2) target--;
    if (previous === target) return;
    const stride = active.height + gap;
    rows.forEach((row, i) => {
      if (i === from) return;
      if (i > from && i <= target) row.style.transform = `translateY(${-stride}px)`;
      else if (i < from && i >= target) row.style.transform = `translateY(${stride}px)`;
      else row.style.transform = "";
    });
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    y = e.clientY;
    if (!frame) frame = window.requestAnimationFrame(paint);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    window.cancelAnimationFrame(frame);
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", drop);
    handle.removeEventListener("pointercancel", stop);
    handle.removeEventListener("lostpointercapture", stop);
    window.removeEventListener("blur", stop);
    window.removeEventListener("resize", stop);
    document.removeEventListener("visibilitychange", stop);
    rows[from].classList.remove("is-dragging");
    rows.forEach(row => { row.style.transform = ""; });
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
  }
  function drop(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    window.cancelAnimationFrame(frame);
    y = e.clientY;
    paint(last);
    stop();
    if (target !== from) commit(target);
  }

  handle.setPointerCapture(pointerId);
  rows[from].classList.add("is-dragging");
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", drop);
  handle.addEventListener("pointercancel", stop);
  handle.addEventListener("lostpointercapture", stop);
  window.addEventListener("blur", stop);
  window.addEventListener("resize", stop);
  document.addEventListener("visibilitychange", stop);
  return stop;
}

export function HomeShortcutPicker({ views, onSave, onClose }: {
  views: readonly AppShortcutId[]; onSave: (views: readonly AppShortcutId[]) => boolean; onClose: () => void;
}) {
  const { copy, locale } = useI18n();
  const [draft, setDraft] = useState([...views]);
  const [failed, setFailed] = useState(false);
  const cancelDrag = useRef<(() => void) | undefined>(undefined);
  const pendingFocus = useRef<{ index: number; option?: boolean } | null>(null);
  const add = useRef<HTMLDetailsElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const tools = appTools(locale);
  useEffect(() => () => cancelDrag.current?.(), [draft]);
  useEffect(() => {
    const focus = pendingFocus.current;
    if (!focus || !list.current) return;
    pendingFocus.current = null;
    const choices = focus.option ? add.current?.querySelectorAll<HTMLButtonElement>(".home-shortcut-options button") : null;
    const target = choices
      ? choices[Math.min(focus.index, choices.length - 1)]
      : list.current.children[focus.index]?.querySelector<HTMLButtonElement>(".shortcut-drag") ?? add.current?.querySelector("summary");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [draft]);
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= draft.length) return;
    pendingFocus.current = { index: to };
    const next = [...draft];
    next.splice(to, 0, next.splice(from, 1)[0]);
    setDraft(next);
  };
  const choose = (id: AppShortcutId, optionIndex?: number) => {
    setFailed(false);
    if (optionIndex !== undefined) {
      if (draft.length >= HOME_SHORTCUT_LIMIT || draft.includes(id)) return;
      const full = draft.length + 1 === HOME_SHORTCUT_LIMIT;
      pendingFocus.current = full ? { index: draft.length } : { index: optionIndex, option: true };
      if (full && add.current) add.current.open = false;
      setDraft([...draft, id]);
    } else {
      pendingFocus.current = { index: Math.min(draft.indexOf(id), draft.length - 2) };
      setDraft(draft.filter(item => item !== id));
    }
  };
  return <Sheet open title={copy("Kısayolları düzenle", "Edit shortcuts", "Ndrysho shkurtoret")} onClose={onClose} size="large" className="home-shortcut-sheet">
    <div className="home-shortcut-picker">
      <div className="home-shortcut-scroll">
        <p>{copy("Tutamacı sürükleyerek sırala. Ana sayfana en fazla 5 araç ekleyebilirsin.", "Drag the handle to reorder. Add up to 5 tools to your home screen.", "Tërhiq dorezën për t’i renditur. Shto deri në 5 mjete në faqen kryesore.")}</p>
        <p className="home-shortcut-count" role="status">{copy(`${draft.length}/5 seçildi`, `${draft.length}/5 selected`, `${draft.length}/5 të zgjedhura`)}</p>
        <ol ref={list} aria-label={copy("Kısayol sırası", "Shortcut order", "Rendi i shkurtoreve")}>{draft.map((id, index) => {
          const tool = tools.find(item => item.id === id);
          if (!tool) return null;
          return <li key={id} data-shortcut-id={id}>
            <button type="button" className="shortcut-drag" aria-label={copy(`${tool.label}: sürükle veya yukarı/aşağı oklarıyla sırala`, `${tool.label}: drag or use up/down arrow keys to reorder`, `${tool.label}: tërhiq ose përdor shigjetat lart/poshtë`)}
              onKeyDown={event => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); move(index, index + (event.key === "ArrowUp" ? -1 : 1)); } }}
              onPointerDown={event => {
                if (event.button !== 0 || !event.isPrimary || !list.current || draft.length < 2) return;
                cancelDrag.current?.();
                cancelDrag.current = beginReorder(event, list.current, index, to => move(index, to));
              }}><span aria-hidden="true">⠿</span></button>
            <TravelToolArtwork kind={tool.icon} size={34}/><span><small>{index + 1}</small> {tool.label}</span>
            <button type="button" className="shortcut-remove" aria-label={copy(`${tool.label} kaldır`, `Remove ${tool.label}`, `Hiq ${tool.label}`)} onClick={() => choose(id)}><span aria-hidden="true">−</span></button>
          </li>;
        })}</ol>
        <details ref={add} className="home-shortcut-add" onToggle={event => {
          const group = event.currentTarget;
          if (!group.open) return;
          const first = group.querySelector("button");
          if (first && group.parentElement && first.getBoundingClientRect().bottom > group.parentElement.getBoundingClientRect().bottom) {
            group.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
          }
        }}>
          <summary><Icon name="plus" size={18}/>{copy("Kısayol ekle", "Add shortcut", "Shto shkurtore")}</summary>
          {draft.length >= HOME_SHORTCUT_LIMIT && <p>{copy("Yeni bir araç eklemek için önce birini kaldır.", "Remove one tool to add another.", "Hiq një mjet për të shtuar një tjetër.")}</p>}
          <div className="home-shortcut-options">{tools.filter(tool => !draft.includes(tool.id)).map((tool, index) => <button type="button" key={tool.id} disabled={draft.length >= HOME_SHORTCUT_LIMIT} onClick={() => choose(tool.id, index)}><TravelToolArtwork kind={tool.icon} size={32}/><span><strong>{tool.label}</strong><small>{tool.text}</small></span><Icon name="plus" size={18}/></button>)}</div>
        </details>
      </div>
      {failed && <p className="home-shortcut-error" role="alert">{copy("Seçimin kaydedilemedi. Cihaz depolamasını kontrol edip yeniden dene.", "Your choice could not be saved. Check device storage and try again.", "Zgjedhja nuk u ruajt. Kontrollo hapësirën e pajisjes dhe provo sërish.")}</p>}
      <div className="home-shortcut-actions">
        <button type="button" onClick={() => {
          if (add.current) add.current.open = false;
          pendingFocus.current = { index: 0 };
          setDraft([...DEFAULT_HOME_SHORTCUTS]);
          setFailed(false);
        }}>{copy("Varsayılana dön", "Reset to default", "Rikthe parazgjedhjet")}</button>
        <button type="button" disabled={draft.length === 0} onClick={() => { if (onSave(draft)) onClose(); else setFailed(true); }}>{copy("Kaydet", "Save", "Ruaj")}</button>
      </div>
    </div>
  </Sheet>;
}
