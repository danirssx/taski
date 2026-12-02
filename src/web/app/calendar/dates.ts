/**
 * Local calendar days (`YYYY-MM-DD`) for the web. Same rules as the core: weeks start on Monday and a month view
 * shows 42 days. Arithmetic runs in UTC so daylight saving never shifts a day; "today" comes from the server.
 */
export type CalendarMode = "month" | "week" | "agenda";

const dayMs = 86_400_000;
export const monthNames = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const monthShort = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const weekdayNames = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const weekdayShort = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
export const weekdayHeadings = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function dayNumber(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / dayMs;
}
function fromDayNumber(value: number): string { return new Date(value * dayMs).toISOString().slice(0, 10); }

export function isDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return fromDayNumber(dayNumber(value)) === value;
}
export function addDays(date: string, days: number): string { return fromDayNumber(dayNumber(date) + days); }
export function daysBetween(from: string, to: string): number { return dayNumber(to) - dayNumber(from); }
/** 0 for Monday … 6 for Sunday. */
export function weekday(date: string): number { return (new Date(dayNumber(date) * dayMs).getUTCDay() + 6) % 7; }
export function weekStart(date: string): string { return addDays(date, -weekday(date)); }
export function monthStart(date: string): string { return `${date.slice(0, 8)}01`; }
export function addMonths(date: string, months: number): string {
  const year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7)) - 1 + months;
  const first = new Date(Date.UTC(year, month, 1));
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(Number(date.slice(8, 10)), last);
  return `${first.toISOString().slice(0, 8)}${String(day).padStart(2, "0")}`;
}
export function monthGrid(date: string): string[] {
  const start = weekStart(monthStart(date));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}
export function weekDays(date: string): string[] {
  const start = weekStart(date);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/** Days the agenda shows from today on; earlier open tickets appear as overdue. */
export const agendaDays = 35;

/** The range a view reads. The agenda starts on `date` (today). */
export function viewRange(mode: CalendarMode, date: string): { from: string; to: string } {
  if (mode === "month") { const grid = monthGrid(date); return { from: grid[0]!, to: grid[41]! }; }
  if (mode === "week") { const start = weekStart(date); return { from: start, to: addDays(start, 6) }; }
  return { from: date, to: addDays(date, agendaDays - 1) };
}

/** `diciembre 2026` → `Diciembre 2026`. */
export function monthTitle(date: string): string {
  const name = monthNames[Number(date.slice(5, 7)) - 1]!;
  return `${name[0]!.toUpperCase()}${name.slice(1)} ${date.slice(0, 4)}`;
}
/** `30 nov – 6 dic 2026`. */
export function weekTitle(date: string): string {
  const from = weekStart(date), to = addDays(from, 6);
  return `${shortDay(from)} – ${shortDay(to)} ${to.slice(0, 4)}`;
}
/** `4 dic`. */
export function shortDay(date: string): string { return `${Number(date.slice(8, 10))} ${monthShort[Number(date.slice(5, 7)) - 1]}`; }
/** `vie 4`. */
export function weekdayDay(date: string): string { return `${weekdayShort[weekday(date)]} ${Number(date.slice(8, 10))}`; }
/** `viernes 4 dic`. */
export function weekdayShortDay(date: string): string { return `${weekdayNames[weekday(date)]} ${shortDay(date)}`; }
/** `viernes 4 de diciembre`. */
export function longDay(date: string): string {
  return `${weekdayNames[weekday(date)]} ${Number(date.slice(8, 10))} de ${monthNames[Number(date.slice(5, 7)) - 1]}`;
}
export function capitalized(text: string): string { return text ? `${text[0]!.toUpperCase()}${text.slice(1)}` : text; }

/** Moves a due value to another day and keeps its time. */
export function moveDue(due: string, date: string): string { return due.length > 10 ? `${date}${due.slice(10)}` : date; }
