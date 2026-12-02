import { addDays, addMonths, weekStart } from "./dates.ts";
import type { CalendarMode } from "./dates.ts";

/** WAI-ARIA grid keys over days: arrows, Home/End (week edges) and PageUp/PageDown (month, or week in the week view). */
export function gridTarget(key: string, date: string, mode: CalendarMode): string | undefined {
  switch (key) {
    case "ArrowLeft": return addDays(date, -1);
    case "ArrowRight": return addDays(date, 1);
    case "ArrowUp": return addDays(date, -7);
    case "ArrowDown": return addDays(date, 7);
    case "Home": return weekStart(date);
    case "End": return addDays(weekStart(date), 6);
    case "PageUp": return mode === "week" ? addDays(date, -7) : addMonths(date, -1);
    case "PageDown": return mode === "week" ? addDays(date, 7) : addMonths(date, 1);
    default: return undefined;
  }
}

/** Alt + arrows move an item: a day sideways, a week up or down. */
export function moveOffset(key: string): number | undefined {
  return ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[key];
}

/** Single-letter shortcuts act only outside text fields and dialogs. */
export function shortcutAllowed(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target as HTMLElement | null;
  if (target?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return false;
  return !document.querySelector("dialog[open], [aria-modal='true']");
}
