import { addDays, shortDay, weekStart, weekdayDay, weekdayShortDay } from "./dates.ts";
import type { Entry } from "./entries.ts";

interface Section { id: string; title: string; entries: Entry[] }

/** Agenda sections relative to today: overdue, today, the rest of this week and later. */
export function agendaSections(today: string, days: ReadonlyMap<string, Entry[]>, overdue: readonly Entry[]): Section[] {
  const weekEnd = addDays(weekStart(today), 6);
  const all = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([, list]) => list);
  const future = all.filter((entry) => entry.date >= today);
  return [
    { id: "late", title: `Atrasado · ${overdue.length}`, entries: [...overdue] },
    { id: "today", title: `Hoy · ${weekdayDay(today)} ${shortDay(today).split(" ")[1]}`, entries: future.filter((entry) => entry.date === today) },
    { id: "week", title: "Esta semana", entries: future.filter((entry) => entry.date > today && entry.date <= weekEnd) },
    { id: "later", title: "Más adelante", entries: future.filter((entry) => entry.date > weekEnd) },
  ].filter((section) => section.entries.length > 0 || section.id === "today");
}

function when(entry: Entry, today: string): string {
  const day = entry.date === today ? "Hoy" : weekdayShortDay(entry.date);
  if (entry.item.kind === "track") return `${day} · fecha meta`;
  return entry.time ? `${day} · ${entry.time}` : `${day} · todo el día`;
}

export function Agenda({ today, days, overdue, onOpen, onChangeDate }: {
  today: string; days: ReadonlyMap<string, Entry[]>; overdue: readonly Entry[];
  onOpen: (entry: Entry) => void; onChangeDate: (entry: Entry, trigger: HTMLElement) => void;
}) {
  const sections = agendaSections(today, days, overdue);
  return <div className="cal-agenda">
    {sections.map((section) => <section key={section.id} aria-labelledby={`agenda-${section.id}`} data-section={section.id}>
      <h2 id={`agenda-${section.id}`}>{section.title}</h2>
      {section.entries.length === 0 ? <p className="cal-empty">Nada para hoy.</p>
        : <ul>{section.entries.map((entry) => <li key={entry.id} className="cal-agenda__row" data-tone={entry.tone}
          data-late={entry.late || undefined} data-done={entry.done || undefined} data-kind={entry.item.kind}>
          <button type="button" className="cal-agenda__open" onClick={() => onOpen(entry)}>
            {entry.item.kind === "track" ? <span className="cal-chip__meta" aria-hidden="true">◆</span>
              : <span className="cal-chip__dot" aria-hidden="true" />}
            <span className="cal-agenda__title">{entry.item.kind === "track" ? `Fecha meta · ${entry.track}` : entry.title}</span>
            <span className="cal-agenda__meta">{entry.item.kind === "ticket" ? `${entry.track} · ${entry.item.key}` : entry.track}
              <span className="cal-agenda__when"> · {when(entry, today)}</span></span>
          </button>
          <button type="button" className="button button--quiet cal-agenda__change" aria-label={`Cambiar fecha de ${entry.title}`}
            onClick={(event) => onChangeDate(entry, event.currentTarget)}>Fecha…</button>
        </li>)}</ul>}
    </section>)}
  </div>;
}
