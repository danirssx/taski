import { TaskiError, existingDate } from "./ticket.ts";

/**
 * Pure calendar rules. Dates are local calendar days of the installation (`YYYY-MM-DD`), never UTC instants.
 * Weeks start on Monday; a month view shows six full weeks (42 days).
 */
export const maxRangeDays = 92;
export const monthGridDays = 42;
/** Tracks take one of eight tones by their position; a tone is always shown with the track name. */
export const trackTones = 8;

const dayMs = 86_400_000;
const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayNumber(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year!, month! - 1, day!) / dayMs;
}
function fromDayNumber(value: number): string {
  return new Date(value * dayMs).toISOString().slice(0, 10);
}

export function isDate(value: unknown): value is string {
  const match = typeof value === "string" ? datePattern.exec(value) : null;
  return !!match && existingDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** Validates an existing `YYYY-MM-DD` date. */
export function calendarDate(value: unknown, field: string): string {
  if (!isDate(value)) throw new TaskiError("INVALID_INPUT", `Invalid ${field}: expected an existing YYYY-MM-DD date`);
  return value;
}

export function addDays(date: string, days: number): string {
  return fromDayNumber(dayNumber(date) + days);
}

/** Inclusive number of days from `from` to `to`. */
export function rangeDays(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from) + 1;
}

/** 0 for Monday … 6 for Sunday. */
export function weekday(date: string): number {
  return (new Date(dayNumber(date) * dayMs).getUTCDay() + 6) % 7;
}

export function weekStart(date: string): string {
  return addDays(date, -weekday(date));
}

/** Monday to Sunday of the week that contains `date`. */
export function weekRange(date: string): { from: string; to: string } {
  const from = weekStart(date);
  return { from, to: addDays(from, 6) };
}

/** The 42 days of a month view: six weeks from the Monday on or before the first day of `date`'s month. */
export function monthGrid(date: string): string[] {
  const start = weekStart(`${date.slice(0, 8)}01`);
  return Array.from({ length: monthGridDays }, (_, index) => addDays(start, index));
}

/** A validated inclusive range of at most 92 days. */
export function calendarRange(from: unknown, to: unknown): { from: string; to: string } {
  const start = calendarDate(from, "from");
  const end = calendarDate(to, "to");
  const days = rangeDays(start, end);
  if (days < 1) throw new TaskiError("INVALID_INPUT", "Invalid range: to must be on or after from");
  if (days > maxRangeDays) throw new TaskiError("INVALID_INPUT", `Invalid range: at most ${maxRangeDays} days`);
  return { from: start, to: end };
}

/** The local day of a due value. */
export function dueDate(due: string): string { return due.slice(0, 10); }
/** `HH:MM`, or null for an all-day due. */
export function dueTime(due: string): string | null { return due.length > 10 ? due.slice(11, 16) : null; }

/** Moves a due value to another day and keeps its time, as when dragging it in the calendar. */
export function moveDue(due: string, date: string): string {
  const time = dueTime(due);
  return time ? `${date}T${time}` : date;
}

export function trackTone(index: number): number {
  return ((index % trackTones) + trackTones) % trackTones;
}

/** Unfinished work whose day already passed. Timed items earlier today still count as today. */
export function isOverdue(due: string, status: string, today: string): boolean {
  return status !== "done" && dueDate(due) < today;
}

export interface CalendarEntry { date: string; time: string | null; kind: "ticket" | "track"; order: number }

/** Within a day: track target dates first, then all-day tickets, then timed tickets by time; ties keep their order. */
export function compareEntries(a: CalendarEntry, b: CalendarEntry): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.kind !== b.kind) return a.kind === "track" ? -1 : 1;
  if (a.time !== b.time) return a.time === null ? -1 : b.time === null ? 1 : a.time < b.time ? -1 : 1;
  return a.order - b.order;
}
