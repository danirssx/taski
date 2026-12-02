import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

export interface DragState { id: string; label: string; tone: number; x: number; y: number; over: string | null }

/** Mouse drags start after a few pixels; touch and pen after a short press, so a quick swipe still scrolls. */
const mouseThreshold = 4;
const pressDelay = 260;
const pressSlack = 8;

/**
 * Pointer-event drag between days. Any element with `data-date` is a drop target. `onDrop` runs only when the
 * day changes; Escape or a cancelled pointer leaves everything where it was. The click that ends a drag is swallowed.
 */
export function useCalendarDrag(onDrop: (id: string, date: string) => void) {
  const [drag, setDrag] = useState<DragState>();
  const pending = useRef<{ id: string; label: string; tone: number; from: string; x: number; y: number; pointer: number; mouse: boolean; timer?: number; active: boolean }>(undefined);
  const swallowClick = useRef(false);
  const drop = useRef(onDrop);
  drop.current = onDrop;

  const end = useCallback(() => {
    const current = pending.current;
    if (current?.timer) clearTimeout(current.timer);
    pending.current = undefined;
    setDrag(undefined);
  }, []);

  useEffect(() => {
    function target(x: number, y: number): string | null {
      const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-date]");
      return element?.dataset.date ?? null;
    }
    function activate(x: number, y: number) {
      const current = pending.current!;
      current.active = true;
      setDrag({ id: current.id, label: current.label, tone: current.tone, x, y, over: target(x, y) });
    }
    function move(event: PointerEvent) {
      const current = pending.current;
      if (!current || event.pointerId !== current.pointer) return;
      const distance = Math.hypot(event.clientX - current.x, event.clientY - current.y);
      if (!current.active) {
        if (current.mouse && distance > mouseThreshold) activate(event.clientX, event.clientY);
        else if (!current.mouse && distance > pressSlack) end();
        return;
      }
      event.preventDefault();
      setDrag((state) => state && { ...state, x: event.clientX, y: event.clientY, over: target(event.clientX, event.clientY) });
    }
    function up(event: PointerEvent) {
      const current = pending.current;
      if (!current || event.pointerId !== current.pointer) return;
      if (current.active) {
        swallowClick.current = true;
        setTimeout(() => { swallowClick.current = false; }, 0);
        const over = target(event.clientX, event.clientY);
        if (over && over !== current.from) drop.current(current.id, over);
      }
      end();
    }
    function cancel(event: PointerEvent) { if (pending.current?.pointer === event.pointerId) end(); }
    function key(event: KeyboardEvent) { if (event.key === "Escape" && pending.current?.active) { event.preventDefault(); end(); } }
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [end]);

  /** Spread on a draggable chip: `{...start(id, label, tone, date)}`. */
  const start = useCallback((id: string, label: string, tone: number, from: string) => ({
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      const mouse = event.pointerType === "mouse";
      pending.current = { id, label, tone, from, x: event.clientX, y: event.clientY, pointer: event.pointerId, mouse, active: false };
      if (!mouse) {
        const x = event.clientX, y = event.clientY;
        pending.current.timer = window.setTimeout(() => { if (pending.current?.id === id) activate(x, y); }, pressDelay);
      }
      function activate(x: number, y: number) {
        pending.current!.active = true;
        setDrag({ id, label, tone, x, y, over: from });
      }
    },
    onClickCapture(event: { preventDefault(): void; stopPropagation(): void }) {
      if (swallowClick.current) { event.preventDefault(); event.stopPropagation(); }
    },
  }), []);

  return { drag, start };
}
