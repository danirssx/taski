import type { Calendar, CalendarItem, CalendarTicketItem, CalendarTrack } from "../../../client/index.ts";
import { shownDate, shownDue } from "./use-calendar.ts";

/** One item as the views draw it: on its shown day, with its track's tone and name. */
export interface Entry {
  id: string; item: CalendarItem; date: string; time: string | null; due: string | null;
  title: string; tone: number; track: string; code: string; late: boolean; done: boolean;
}

/** A short track code for tight cells: initials of several words (`Arquitectura Empresarial` → `AE`) or three letters (`WEB`). */
export function trackCode(label: string): string {
  const words = label.normalize("NFD").replace(/\p{Diacritic}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length > 1) return words.slice(0, 3).map((word) => word[0]).join("").toLocaleUpperCase("es");
  return (words[0] ?? label).slice(0, 3).toLocaleUpperCase("es");
}

export function entryId(item: CalendarItem): string { return item.kind === "ticket" ? item.key : `track:${item.areaId}`; }

function trackOf(tracks: readonly CalendarTrack[], areaId: string): CalendarTrack | undefined {
  return tracks.find((track) => track.id === areaId);
}

export function toEntry(item: CalendarItem, calendar: Calendar, moves: ReadonlyMap<string, string | null>): Entry | undefined {
  const date = shownDate(item, moves);
  if (!date) return undefined;
  const track = trackOf(calendar.tracks, item.areaId);
  if (item.kind === "track") {
    return { id: entryId(item), item, date, time: null, due: null, title: item.label, tone: track?.tone ?? 7, track: item.label, code: trackCode(item.label), late: false, done: false };
  }
  const due = shownDue(item, moves);
  const time = due && due.length > 10 ? due.slice(11) : null;
  const done = item.status === "done";
  return {
    id: item.key, item, date, time, due, title: item.title, tone: track?.tone ?? 7, track: track?.label ?? item.areaId,
    code: trackCode(track?.label ?? item.areaId),
    late: !done && date < calendar.today, done,
  };
}

const rank = (entry: Entry) => entry.item.kind === "track" ? 0 : entry.time ? 2 : 1;

/** Same order as the server: track target dates, all-day tickets, then by time; ticket number breaks ties. */
export function compareEntries(a: Entry, b: Entry): number {
  return a.date.localeCompare(b.date) || rank(a) - rank(b) || (a.time ?? "").localeCompare(b.time ?? "")
    || a.id.localeCompare(b.id, "es", { numeric: true });
}

/** Visible entries grouped by day. Hidden tracks are left out; a move can bring in or take out an entry. */
export function entriesByDay(calendar: Calendar, moves: ReadonlyMap<string, string | null>, hidden: ReadonlySet<string>): Map<string, Entry[]> {
  const days = new Map<string, Entry[]>();
  for (const item of calendar.items) {
    if (hidden.has(item.areaId)) continue;
    const entry = toEntry(item, calendar, moves);
    if (!entry || entry.date < calendar.from || entry.date > calendar.to) continue;
    const list = days.get(entry.date) ?? [];
    list.push(entry);
    days.set(entry.date, list);
  }
  for (const list of days.values()) list.sort(compareEntries);
  return days;
}

export function overdueEntries(calendar: Calendar, moves: ReadonlyMap<string, string | null>, hidden: ReadonlySet<string>): Entry[] {
  return calendar.overdue.filter((item) => !hidden.has(item.areaId))
    .map((item) => toEntry(item, calendar, moves)).filter((entry): entry is Entry => !!entry && entry.date < calendar.today);
}

/** Readable name of an entry for buttons and announcements, track included because colour alone is not enough. */
export function entryLabel(entry: Entry, statusLabel?: (item: CalendarTicketItem) => string): string {
  if (entry.item.kind === "track") return `Fecha meta de ${entry.track}`;
  const parts = [entry.item.key, entry.title, entry.track, entry.time ?? "todo el día"];
  if (entry.done) parts.push("terminada");
  else if (entry.late) parts.push("atrasada");
  else if (statusLabel) parts.push(statusLabel(entry.item));
  return parts.join(" · ");
}
