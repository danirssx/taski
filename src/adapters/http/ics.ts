import type { Calendar, CalendarTrack, TicketItem, TrackItem } from "../../application/calendar.ts";

/** What an ICS feed needs besides the calendar itself. `now` is an ISO instant used for DTSTAMP. */
export interface IcsContext { name: string; baseUrl: string; host: string; now: string; statusLabels: Readonly<Record<string, string>> }

const encoder = new TextEncoder();

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and line breaks. */
export function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}

/** Folds a content line at 75 octets without splitting a UTF-8 character; continuation lines start with a space. */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = "", size = 0, limit = 75;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > limit) { out.push(current); current = ""; size = 0; limit = 74; }
    current += char; size += bytes;
  }
  out.push(current);
  return out.join("\r\n ");
}

function compact(date: string): string { return date.replaceAll("-", ""); }
function addDay(date: string): string { return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10); }
function utcStamp(instant: number): string { return new Date(instant).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z"); }

/** Offset in milliseconds of `timeZone` from UTC at `instant`. */
function offset(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(instant));
  const value = (type: string) => Number(parts.find((part) => part.type === type)!.value);
  return Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second")) - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant of a local wall time in `timeZone`. A time skipped by daylight saving moves forward, like calendars do. */
export function zonedInstant(date: string, time: string, timeZone: string): number {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const first = offset(wall, timeZone);
  const second = offset(wall - first, timeZone);
  if (second === first) return wall - first;
  if (offset(wall - second, timeZone) === second) return wall - second;
  // Neither offset gives back this wall time: it was skipped. The offset before the jump moves it forward.
  return wall - Math.min(first, second);
}

/** A due with a time lasts 30 minutes in calendars, so it is visible at its hour; an all-day due is a date event. */
const timedMinutes = 30;

function ticketEvent(item: TicketItem, track: CalendarTrack | undefined, context: IcsContext, timeZone: string): string[] {
  const done = item.status === "done";
  const when = item.time
    ? [`DTSTART:${utcStamp(zonedInstant(item.date, item.time, timeZone))}`,
      `DTEND:${utcStamp(zonedInstant(item.date, item.time, timeZone) + timedMinutes * 60_000)}`]
    : [`DTSTART;VALUE=DATE:${compact(item.date)}`, `DTEND;VALUE=DATE:${compact(addDay(item.date))}`];
  const url = `${context.baseUrl}/t/${item.key}`;
  const description = [track?.label ?? item.areaId, context.statusLabels[item.status] ?? item.status, url].join(" · ");
  return [
    "BEGIN:VEVENT", `UID:${item.key}@${context.host}`, `SEQUENCE:${item.version}`, `DTSTAMP:${utcStamp(Date.parse(context.now))}`, ...when,
    `SUMMARY:${escapeText(`${done ? "✓ " : ""}${item.title} · ${item.key}`)}`, `DESCRIPTION:${escapeText(description)}`,
    `URL:${url}`, `CATEGORIES:${escapeText(track?.label ?? item.areaId)}`, "TRANSP:TRANSPARENT",
    ...(done ? ["STATUS:CANCELLED"] : []), "END:VEVENT",
  ];
}

function trackEvent(item: TrackItem, context: IcsContext): string[] {
  return [
    "BEGIN:VEVENT", `UID:track-${item.areaId}@${context.host}`, `SEQUENCE:${item.version}`, `DTSTAMP:${utcStamp(Date.parse(context.now))}`,
    `DTSTART;VALUE=DATE:${compact(item.date)}`, `DTEND;VALUE=DATE:${compact(addDay(item.date))}`,
    `SUMMARY:${escapeText(`◆ ${item.label} · fecha meta`)}`, `URL:${context.baseUrl}/track/${encodeURIComponent(item.areaId)}`,
    `CATEGORIES:${escapeText(item.label)}`, "TRANSP:TRANSPARENT", "END:VEVENT",
  ];
}

/**
 * Serializes a calendar as iCalendar (RFC 5545): CRLF line ends, lines folded at 75 octets, escaped text. Local dues
 * with a time become UTC instants of the installation's time zone; all-day dues and target dates are DATE values.
 */
export function toIcs(calendar: Calendar, context: IcsContext): string {
  const tracks = new Map(calendar.tracks.map((track) => [track.id, track]));
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Taski//Calendario//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(context.name)}`, `X-WR-TIMEZONE:${calendar.timezone}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    ...calendar.items.flatMap((item) => item.kind === "ticket" ? ticketEvent(item, tracks.get(item.areaId), context, calendar.timezone) : trackEvent(item, context)),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
