import { addDays, calendarRange, compareEntries, dueDate, dueTime, trackTone } from "../domain/calendar.ts";
import { localDate } from "../domain/summary.ts";
import { TaskiError, canonical, record, text } from "../domain/ticket.ts";
import type { TicketStatus, TicketType } from "../domain/ticket.ts";
import type { AreaPlanService, Track } from "./areas.ts";
import type { Runtime } from "./tickets.ts";

/** A dated ticket as the calendar reads it. */
export interface DatedTicket {
  number: number; key: string; title: string; status: TicketStatus; type: TicketType; areaId: string;
  assigneeId: string | null; highlighted: boolean; due: string; version: number;
}
export interface DatedQuery {
  /** Inclusive lower bound on the due string; omitted for overdue work. */
  from?: string;
  /** Exclusive upper bound: the day after the last day of the range. */
  before: string;
  areaIds: readonly string[];
  /** Excludes finished tickets. */
  open?: boolean;
  limit: number;
}
export interface CalendarRepository {
  /** Visible tickets with a due inside the bounds, earliest first. */
  dated(query: DatedQuery): Promise<DatedTicket[]>;
  /** Latest ticket and track audit sequences; any write moves one of them. */
  revision(): Promise<{ tickets: number; tracks: number }>;
}
export interface CalendarContext {
  readonly timezone?: string;
  readonly configVersion: number;
}

export interface CalendarTrack { id: string; label: string; state: "active" | "archived"; tone: number; targetDate: string | null; version: number }
export interface TicketItem {
  kind: "ticket"; key: string; title: string; status: TicketStatus; type: TicketType; areaId: string;
  assigneeId: string | null; highlighted: boolean; due: string; date: string; time: string | null; version: number;
}
export interface TrackItem { kind: "track"; areaId: string; label: string; date: string; version: number }
export type CalendarItem = TicketItem | TrackItem;
export interface Calendar {
  today: string; timezone: string; from: string; to: string;
  tracks: CalendarTrack[];
  items: CalendarItem[];
  /** Unfinished tickets due before today, oldest first, whatever the range. */
  overdue: TicketItem[];
  /** True when the range or the overdue list held more than the returned items. */
  truncated: boolean;
}
export interface CalendarQuery { from: string; to: string; areaId?: string; includeArchived: boolean }
/** Compact dated work for the project recap. */
export interface AgendaEntry { key: string; title: string; areaId: string; status: TicketStatus; due: string }

export const maxItems = 500;
export const maxOverdue = 50;
export const upcomingDays = 14;
export const agendaLimit = 10;

function ticketItem(ticket: DatedTicket): TicketItem {
  const { number: _number, ...rest } = ticket;
  return { kind: "ticket", ...rest, date: dueDate(ticket.due), time: dueTime(ticket.due) };
}
function agendaEntry(ticket: DatedTicket): AgendaEntry {
  return { key: ticket.key, title: ticket.title, areaId: ticket.areaId, status: ticket.status, due: ticket.due };
}

/**
 * Tickets with `due` plus track target dates, by local day. Tracks come from `AreaPlanService` so their labels and
 * states follow wherever tracks are stored. Archived tracks are hidden unless asked for; deleted tracks never appear.
 */
export class CalendarService {
  readonly repository: CalendarRepository;
  readonly areas: AreaPlanService;
  readonly context: CalendarContext;
  readonly runtime: Runtime;
  constructor(repository: CalendarRepository, areas: AreaPlanService, context: CalendarContext, runtime: Runtime) {
    this.repository = repository; this.areas = areas; this.context = context; this.runtime = runtime;
  }

  get timezone(): string { return this.context.timezone ?? "UTC"; }
  today(): string { return localDate(this.runtime.now(), this.timezone); }

  /** Validates HTTP query input: `from`, `to`, optional `areaId` and `includeArchived` (`true`). */
  query(input: unknown): CalendarQuery {
    const source = record(input, ["from", "to", "areaId", "includeArchived"]);
    const range = calendarRange(source.from, source.to);
    const includeArchived = source.includeArchived === undefined ? false
      : source.includeArchived === true || source.includeArchived === "true" ? true
        : source.includeArchived === false || source.includeArchived === "false" ? false : undefined;
    if (includeArchived === undefined) throw new TaskiError("INVALID_INPUT", "Invalid includeArchived: use true or false");
    return { ...range, includeArchived, ...(source.areaId === undefined ? {} : { areaId: text(source.areaId, "areaId", 64) }) };
  }

  /** A string that changes whenever the response could change: data, configuration, today and the query. */
  async revision(query: CalendarQuery): Promise<string> {
    const { tickets, tracks } = await this.repository.revision();
    return canonical({ tickets, tracks, config: this.context.configVersion, today: this.today(), timezone: this.timezone, query });
  }

  private async visible(query: { areaId?: string; includeArchived: boolean }): Promise<{ all: Track[]; shown: Track[]; areaIds: string[] }> {
    const all = await this.areas.list();
    const shown = all.filter((track) => query.includeArchived || track.state === "active" || track.areaId === query.areaId);
    if (query.areaId !== undefined && !all.some((track) => track.areaId === query.areaId)) throw new TaskiError("UNKNOWN_AREA");
    const areaIds = query.areaId !== undefined ? [query.areaId] : shown.map((track) => track.areaId);
    return { all, shown, areaIds };
  }

  async calendar(query: CalendarQuery): Promise<Calendar> {
    const today = this.today();
    const { all, shown, areaIds } = await this.visible(query);
    const tone = new Map(all.map((track, index) => [track.areaId, trackTone(index)]));
    const order = new Map(all.map((track, index) => [track.areaId, index]));
    const [dated, late] = await Promise.all([
      this.repository.dated({ from: query.from, before: addDays(query.to, 1), areaIds, limit: maxItems + 1 }),
      this.repository.dated({ before: today, areaIds, open: true, limit: maxOverdue + 1 }),
    ]);
    const targets = all.filter((track) => areaIds.includes(track.areaId) && track.state !== "deleted"
      && track.targetDate !== null && track.targetDate >= query.from && track.targetDate <= query.to);
    const entries = [
      ...targets.map((track) => ({ entry: { date: track.targetDate!, time: null, kind: "track" as const, order: order.get(track.areaId)! },
        item: { kind: "track", areaId: track.areaId, label: track.label, date: track.targetDate!, version: track.version } as CalendarItem })),
      ...dated.slice(0, maxItems).map((ticket) => {
        const item = ticketItem(ticket);
        return { entry: { date: item.date, time: item.time, kind: "ticket" as const, order: ticket.number }, item: item as CalendarItem };
      }),
    ].sort((a, b) => compareEntries(a.entry, b.entry));
    return {
      today, timezone: this.timezone, from: query.from, to: query.to,
      tracks: shown.map((track) => ({ id: track.areaId, label: track.label, state: track.state === "archived" ? "archived" : "active",
        tone: tone.get(track.areaId)!, targetDate: track.targetDate, version: track.version })),
      items: entries.map(({ item }) => item), overdue: late.slice(0, maxOverdue).map(ticketItem),
      truncated: dated.length > maxItems || late.length > maxOverdue,
    };
  }

  /** Unfinished tickets of the given tracks: due in the next 14 days (today included) and overdue, ten each. */
  async agenda(areaIds: readonly string[], today = this.today()): Promise<{ upcoming: AgendaEntry[]; overdue: AgendaEntry[] }> {
    const [upcoming, overdue] = await Promise.all([
      this.repository.dated({ from: today, before: addDays(today, upcomingDays), areaIds, open: true, limit: agendaLimit }),
      this.repository.dated({ before: today, areaIds, open: true, limit: agendaLimit }),
    ]);
    return { upcoming: upcoming.map(agendaEntry), overdue: overdue.map(agendaEntry) };
  }
}
