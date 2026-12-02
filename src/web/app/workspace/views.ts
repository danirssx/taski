import type { Access } from "../access/use-team-session.ts";
import { compactWidth } from "../shared/layout.ts";
import { isDate } from "../calendar/dates.ts";
import type { CalendarMode } from "../calendar/dates.ts";

/** Views shown in the navigation. A track view is reached from the track list, the summary or `/track/:areaId`. */
export const views = [
  { id: "summary", label: "Resumen", heading: "Resumen" },
  { id: "team", label: "Todo el equipo", heading: "Trabajo del equipo" },
  { id: "mine", label: "Mis tickets", heading: "Mis tickets" },
  { id: "feedback", label: "Feedback", heading: "Feedback" },
  { id: "review", label: "Por revisar", heading: "Por revisar" },
  { id: "horizon", label: "Horizonte", heading: "Horizonte" },
  { id: "calendar", label: "Calendario", heading: "Calendario" },
] as const;

export type NavigationView = typeof views[number]["id"];
export type View = NavigationView | "track";
/** A calendar view and its day; missing values fall back to the device's default view and the server's today. */
export interface CalendarPlace { mode?: CalendarMode; date?: string }
/** `trackId` for a track view; `docId` for an open Horizonte document; `calendar` for the calendar. */
export interface Place { view: View; trackId: string; docId?: string; calendar?: CalendarPlace }
const viewKey = "taski.view";

export function trackPath(trackId: string): string { return `/track/${encodeURIComponent(trackId)}`; }

export function horizonPath(docId?: string): string { return docId ? `/horizonte/${encodeURIComponent(docId)}` : "/horizonte"; }

/** `/horizonte` → the list (""), `/horizonte/:id` → that document, anything else → undefined. */
export function horizonFromPath(pathname: string): string | undefined {
  if (pathname === "/horizonte") return "";
  const match = /^\/horizonte\/([^/]+)$/.exec(pathname);
  if (!match) return undefined;
  try { return decodeURIComponent(match[1]!); } catch { return undefined; }
}

const modeNames: Record<CalendarMode, string> = { month: "mes", week: "semana", agenda: "agenda" };

/** `/calendario?vista=mes|semana|agenda&fecha=YYYY-MM-DD`; both parameters are optional. */
export function calendarPath(place: CalendarPlace = {}): string {
  const query = new URLSearchParams();
  if (place.mode) query.set("vista", modeNames[place.mode]);
  if (place.date) query.set("fecha", place.date);
  const search = query.toString();
  return search ? `/calendario?${search}` : "/calendario";
}

/** The calendar place of an address, or undefined when it is not the calendar. Unknown values are ignored. */
export function calendarFromPath(pathname: string, search: string): CalendarPlace | undefined {
  if (pathname !== "/calendario") return undefined;
  const query = new URLSearchParams(search);
  const mode = (Object.entries(modeNames).find(([, name]) => name === query.get("vista"))?.[0]) as CalendarMode | undefined;
  const date = query.get("fecha");
  return { ...(mode ? { mode } : {}), ...(isDate(date) ? { date } : {}) };
}

/** The address a place should show when no ticket panel is open. */
export function placePath(place: Place): string {
  if (place.view === "track") return trackPath(place.trackId);
  if (place.view === "horizon") return horizonPath(place.docId);
  if (place.view === "calendar") return calendarPath(place.calendar);
  return "/";
}

export function trackFromPath(pathname: string): string | undefined {
  const match = /^\/track\/([^/]+)$/.exec(pathname);
  if (!match) return undefined;
  try { return decodeURIComponent(match[1]!); } catch { return undefined; }
}

/** The address bar wins, then the place chosen in this tab (it survives reloads), then the member's default. */
export function initialPlace(memberId: string, access: Access | undefined): Place {
  const fromPath = trackFromPath(location.pathname);
  if (fromPath) return { view: "track", trackId: fromPath };
  const doc = horizonFromPath(location.pathname);
  if (doc !== undefined) return { view: "horizon", trackId: "", ...(doc ? { docId: doc } : {}) };
  const calendar = calendarFromPath(location.pathname, location.search);
  if (calendar) return { view: "calendar", trackId: "", calendar };
  try {
    const stored = JSON.parse(sessionStorage.getItem(viewKey) ?? "null") as { memberId?: string; view?: string; trackId?: string; docId?: string; calendar?: CalendarPlace } | null;
    if (stored?.memberId === memberId) {
      if (stored.view === "track" && stored.trackId) return { view: "track", trackId: stored.trackId };
      if (stored.view === "horizon") return { view: "horizon", trackId: "", ...(stored.docId ? { docId: stored.docId } : {}) };
      if (stored.view === "calendar") {
        const mode = stored.calendar?.mode;
        return { view: "calendar", trackId: "", calendar: mode && mode in modeNames ? { mode } : {} };
      }
      const match = views.find(({ id }) => id === stored.view);
      if (match) return { view: match.id, trackId: "" };
    }
  } catch { /* Storage may be restricted or hold an old value. */ }
  const feedbackFirst = matchMedia(`(max-width: ${compactWidth}px)`).matches
    || access?.members.find((member) => member.id === memberId)?.defaultView === "feedback";
  return { view: feedbackFirst ? "feedback" : "summary", trackId: "" };
}

export function savePlace(memberId: string, place: Place): void {
  try { sessionStorage.setItem(viewKey, JSON.stringify({ memberId, ...place })); }
  catch { /* The choice still applies until the tab reloads. */ }
}
