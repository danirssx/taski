import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { CalendarTicketItem, ProjectResult, TaskiClient } from "../../../client/index.ts";
import { Button, StatusMessage } from "../../components.tsx";
import { WorkspaceIcon } from "../shared/marks.tsx";
import { Agenda } from "./calendar-agenda.tsx";
import { ChangeDate, CreateOnDay } from "./calendar-dialogs.tsx";
import { readHiddenTracks, saveHiddenTracks } from "./calendar-filters.ts";
import { FeedSettings } from "./feed-settings.tsx";
import { CalendarChip, MonthGrid, WeekView } from "./calendar-grid.tsx";
import { gridTarget, moveOffset, shortcutAllowed } from "./calendar-keys.ts";
import {
  addDays, addMonths, capitalized, longDay, monthGrid, monthTitle, moveDue, shortDay, viewRange, weekDays, weekTitle, weekdayShortDay,
} from "./dates.ts";
import type { CalendarMode } from "./dates.ts";
import { entriesByDay, overdueEntries } from "./entries.ts";
import type { Entry } from "./entries.ts";
import { useCalendar } from "./use-calendar.ts";
import type { MoveResult } from "./use-calendar.ts";
import { useCalendarDrag } from "./use-drag.ts";

const modes: { id: CalendarMode; label: string; key: string }[] = [
  { id: "month", label: "Mes", key: "m" }, { id: "week", label: "Semana", key: "s" }, { id: "agenda", label: "Agenda", key: "a" },
];

interface Toast { text: string; action?: { label: string; run: () => void }; tone?: "error" }
type Dialog = { kind: "create"; date: string; returnTo: HTMLElement | null } | { kind: "change"; entry: Entry; returnTo: HTMLElement | null }
  | { kind: "feeds"; returnTo: HTMLElement | null };

/** Today in the browser, only until the server answers with the installation's today. */
function browserToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function movedText(title: string, due: string | null, track = false): string {
  if (!due) return track ? `La fecha meta de ${title} se quitó.` : `«${title}» ya no tiene fecha.`;
  const day = weekdayShortDay(due.slice(0, 10));
  if (track) return `La fecha meta de ${title} pasó al ${day}.`;
  return `«${title}» pasó al ${day}${due.length > 10 ? `, ${due.slice(11)}` : ""}.`;
}

export function CalendarView({ client, memberId, project, mode, date, revision, fallbackToday, compact, onPlace, onOpenTicket, onOpenTrack, onCreated, onExpired }: {
  client: TaskiClient; memberId: string; project: ProjectResult["project"];
  mode: CalendarMode; date: string | undefined; revision: number; fallbackToday: string | undefined; compact: boolean;
  onPlace: (next: { mode: CalendarMode; date?: string }, replace?: boolean) => void;
  onOpenTicket: (key: string) => void; onOpenTrack: (areaId: string) => void; onCreated: () => void; onExpired: () => void;
}) {
  const [today, setToday] = useState(fallbackToday ?? browserToday());
  const focus = date ?? today;
  const anchor = mode === "agenda" ? today : focus;
  const range = viewRange(mode, anchor);
  const model = useCalendar(client, memberId, range.from, range.to, revision, onExpired);
  const calendar = model.calendar;
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(readHiddenTracks()));
  const [toast, setToast] = useState<Toast>();
  const [dialog, setDialog] = useState<Dialog>();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => { if (calendar && calendar.today !== today) setToday(calendar.today); }, [calendar, today]);

  const current = calendar && calendar.from === range.from && calendar.to === range.to ? calendar : undefined;
  const days = useMemo(() => current ? entriesByDay(current, model.moves, hidden) : new Map<string, Entry[]>(), [current, model.moves, hidden]);
  const overdue = useMemo(() => calendar ? overdueEntries(calendar, model.moves, hidden) : [], [calendar, model.moves, hidden]);
  const tracks = calendar?.tracks ?? [];
  const all = useMemo(() => [...days.values()].flat(), [days]);
  const statusLabel = (item: CalendarTicketItem) => project?.statusLabels[item.status] ?? item.status;

  const go = (next: string, replace = true) => onPlace({ mode, date: next }, replace);
  const toggleTrack = (id: string) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id); else next.add(id);
    setHidden(next);
    saveHiddenTracks([...next]);
  };

  function report(result: MoveResult, entry: Entry, undo: (version: number, before: string | null) => void) {
    if (!result.ok) { setToast({ text: result.message, tone: "error" }); return; }
    const before = result.before;
    setToast({ text: movedText(entry.item.kind === "track" ? entry.track : entry.title, result.after, entry.item.kind === "track"),
      action: { label: "Deshacer", run: () => { setToast(undefined); undo(result.version, before); } } });
  }

  async function moveEntry(entry: Entry, due: string | null) {
    if (entry.item.kind === "ticket") {
      const item = entry.item;
      const result = await model.moveTicket(item, due);
      report(result, entry, (version, before) => void model.moveTicket({ ...item, due: due ?? item.due }, before, version).then((back) => {
        if (!back.ok) setToast({ text: back.message, tone: "error" });
      }));
    } else {
      const item = entry.item;
      const result = await model.moveTrack(item, due);
      report(result, entry, (version, before) => void model.moveTrack({ ...item, date: due ?? item.date }, before, version).then((back) => {
        if (!back.ok) setToast({ text: back.message, tone: "error" });
      }));
    }
  }
  const moveToDay = (entry: Entry, day: string) => {
    if (day === entry.date) return;
    void moveEntry(entry, entry.item.kind === "ticket" ? moveDue(entry.due ?? day, day) : day);
  };

  const byId = (id: string) => all.find((entry) => entry.id === id) ?? overdue.find((entry) => entry.id === id);
  const { drag, start } = useCalendarDrag((id, day) => { const entry = byId(id); if (entry) moveToDay(entry, day); });

  const onMoveKey = (entry: Entry, event: KeyboardEvent<HTMLElement>) => {
    const offset = moveOffset(event.key);
    if (offset === undefined) return;
    event.preventDefault();
    moveToDay(entry, addDays(entry.date, offset));
  };
  const onGridKey = (event: KeyboardEvent<HTMLElement>, day: string) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      document.getElementById("calendar-day")?.focus();
      return;
    }
    const next = gridTarget(event.key, day, mode);
    if (!next) return;
    event.preventDefault();
    go(next);
  };

  // T today, M/S/A views, N new task on the focused day. Arrows move between days once a day has focus.
  const keys = useRef<(event: globalThis.KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (!shortcutAllowed(event) || dialog) return;
    const key = event.key.toLowerCase();
    const target = modes.find((entry) => entry.key === key);
    if (key === "t") { event.preventDefault(); go(today, false); }
    else if (target) { event.preventDefault(); onPlace({ mode: target.id, ...(date ? { date } : {}) }, false); }
    else if (key === "n") { event.preventDefault(); setDialog({ kind: "create", date: focus < today && mode === "agenda" ? today : focus, returnTo: document.activeElement as HTMLElement | null }); }
  };
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => keys.current(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  useEffect(() => {
    if (!toast || toast.tone === "error") return;
    const timer = setTimeout(() => setToast(undefined), 8000);
    return () => clearTimeout(timer);
  }, [toast]);

  const step = (direction: 1 | -1) => go(mode === "month" ? addMonths(focus, direction) : addDays(focus, 7 * direction), false);
  const title = mode === "month" ? monthTitle(focus) : mode === "week" ? weekTitle(focus) : "Próximas cinco semanas";
  const selectedEntries = days.get(focus) ?? [];
  const metas = tracks.filter((track) => track.targetDate && track.state === "active" && !hidden.has(track.id))
    .sort((a, b) => a.targetDate!.localeCompare(b.targetDate!));
  const openEntry = (entry: Entry) => { if (entry.item.kind === "ticket") onOpenTicket(entry.item.key); else onOpenTrack(entry.item.areaId); };
  const gridProps = { focus, today, entries: days, drag, start, onFocusDate: (day: string) => go(day), onKey: onGridKey, onOpen: openEntry, onMoveKey };

  return <div className="calendar" ref={root} data-mode={mode} data-dragging={drag ? true : undefined}>
    <div className="cal-toolbar">
      {mode !== "agenda" && <div className="cal-nav">
        <Button variant="secondary" aria-label={mode === "month" ? "Mes anterior" : "Semana anterior"} onClick={() => step(-1)}>‹</Button>
        <Button variant="secondary" aria-label={mode === "month" ? "Mes siguiente" : "Semana siguiente"} onClick={() => step(1)}>›</Button>
        <Button variant="secondary" aria-keyshortcuts="T" onClick={() => go(today, false)}>Hoy</Button>
      </div>}
      <h2 className="cal-title" aria-live="polite">{title}</h2>
      <div className="presentation-control cal-modes" role="group" aria-label="Vista del calendario">
        {modes.map((entry) => <Button key={entry.id} aria-pressed={mode === entry.id} aria-keyshortcuts={entry.key.toUpperCase()}
          onClick={() => onPlace({ mode: entry.id, ...(date ? { date } : {}) }, false)}>{entry.label}</Button>)}
      </div>
      <Button variant="secondary" className="cal-subscribe" onClick={(event) => setDialog({ kind: "feeds", returnTo: event.currentTarget })}>
        <WorkspaceIcon name="calendar" />Suscribirse
      </Button>
      {!compact && <Button variant="primary" aria-keyshortcuts="N"
        onClick={(event) => setDialog({ kind: "create", date: mode === "agenda" ? today : focus, returnTo: event.currentTarget })}>
        <WorkspaceIcon name="plus" />Nueva tarea
      </Button>}
    </div>

    {tracks.length > 0 && <div className="cal-filters" role="group" aria-label="Tracks visibles">
      {tracks.filter((track) => track.state === "active").map((track) => <button key={track.id} type="button" className="cal-filter"
        data-tone={track.tone} aria-pressed={!hidden.has(track.id)} onClick={() => toggleTrack(track.id)}>
        <span className="cal-chip__dot" aria-hidden="true" />{track.label}
      </button>)}
      {hidden.size > 0 && <Button variant="quiet" onClick={() => { setHidden(new Set()); saveHiddenTracks([]); }}>Mostrar todos</Button>}
    </div>}

    {model.error && <StatusMessage tone="error" title={model.error}><Button variant="secondary" onClick={model.refresh}>Reintentar</Button></StatusMessage>}
    {!calendar && model.loading && <StatusMessage tone="loading" title="Cargando calendario…" />}
    {calendar?.truncated && <StatusMessage title="Hay demasiadas entradas en estas fechas; se muestran las primeras." />}

    {calendar && <div className="cal-body">
      <div className="cal-main" aria-busy={model.loading || undefined}>
        {mode === "month" && <MonthGrid {...gridProps} days={monthGrid(focus)} month={focus.slice(0, 7)} />}
        {mode === "week" && <WeekView {...gridProps} days={weekDays(focus)} />}
        {mode === "agenda" && <Agenda today={today} days={days} overdue={overdue} onOpen={openEntry}
          onChangeDate={(entry, trigger) => setDialog({ kind: "change", entry, returnTo: trigger })} />}
      </div>
      {mode !== "agenda" && <aside className="cal-side" aria-label="Día seleccionado">
        <section id="calendar-day" tabIndex={-1} aria-labelledby="calendar-day-title" className="cal-day">
          <h2 id="calendar-day-title">{capitalized(longDay(focus))}{focus === today && <span className="cal-today-badge">Hoy</span>}</h2>
          {selectedEntries.length === 0 ? <p className="cal-empty">Nada con fecha este día.</p>
            : <ul>{selectedEntries.map((entry) => <DayRow key={entry.id} entry={entry} statusLabel={statusLabel} drag={drag} start={start}
              onOpen={openEntry} onMoveKey={onMoveKey} onChange={(trigger) => setDialog({ kind: "change", entry, returnTo: trigger })} />)}</ul>}
          <Button variant="secondary" onClick={(event) => setDialog({ kind: "create", date: focus, returnTo: event.currentTarget })}>
            <WorkspaceIcon name="plus" />Nueva tarea el {shortDay(focus)}
          </Button>
        </section>
        <section aria-labelledby="calendar-late" className="cal-late">
          <h2 id="calendar-late">Atrasado · {overdue.length}</h2>
          {overdue.length === 0 ? <p className="cal-empty">Nada atrasado.</p>
            : <ul>{overdue.map((entry) => <DayRow key={entry.id} entry={entry} statusLabel={statusLabel} drag={drag} start={start} showDay
              onOpen={openEntry} onMoveKey={onMoveKey} onChange={(trigger) => setDialog({ kind: "change", entry, returnTo: trigger })} />)}</ul>}
        </section>
        {metas.length > 0 && <section aria-labelledby="calendar-metas" className="cal-metas">
          <h2 id="calendar-metas">Fechas meta de tracks</h2>
          <ul>{metas.map((track) => <li key={track.id} data-tone={track.tone}>
            <span className="cal-chip__meta" aria-hidden="true">◆</span><span>{track.label}</span>
            <button type="button" className="cal-link" onClick={() => go(track.targetDate!, false)}>{shortDay(track.targetDate!)}</button>
          </li>)}</ul>
        </section>}
      </aside>}
    </div>}

    {mode !== "agenda" && <p className="cal-hints" aria-hidden="true">
      <span><kbd>T</kbd> hoy</span><span><kbd>M</kbd> <kbd>S</kbd> <kbd>A</kbd> vistas</span>
      <span><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> días</span><span><kbd>N</kbd> nueva en el día</span>
      <span><kbd>Alt</kbd> + <kbd>←</kbd>/<kbd>→</kbd> mueve un día · <kbd>Alt</kbd> + <kbd>↑</kbd>/<kbd>↓</kbd> una semana · «Cambiar fecha…»</span>
    </p>}

    {compact && <Button variant="primary" className="cal-fab" onClick={(event) => setDialog({ kind: "create", date: mode === "agenda" ? today : focus, returnTo: event.currentTarget })}>
      <WorkspaceIcon name="plus" />Nueva tarea
    </Button>}

    {drag && <div className="cal-ghost" data-tone={drag.tone} style={{ left: drag.x, top: drag.y }} aria-hidden="true">
      <span className="cal-chip__dot" />{drag.label}
    </div>}
    <div className="cal-toast" role="status" aria-live="polite" data-tone={toast?.tone}>
      {toast && <>
        <span>{toast.text}</span>
        {toast.action && <Button variant="secondary" onClick={toast.action.run}>{toast.action.label}</Button>}
        <Button variant="quiet" aria-label="Cerrar aviso" onClick={() => setToast(undefined)}>×</Button>
      </>}
    </div>

    {dialog?.kind === "create" && <CreateOnDay client={client} date={dialog.date} tracks={tracks} returnTo={dialog.returnTo}
      defaultArea={project?.defaultAreaId} onExpired={onExpired} onClose={() => setDialog(undefined)}
      onCreated={(key, created) => {
        setDialog(undefined);
        model.refresh();
        onCreated();
        setToast({ text: `«${created}» creada para el ${weekdayShortDay(dialog.date)}.`, action: { label: "Abrir", run: () => { setToast(undefined); onOpenTicket(key); } } });
      }} />}
    {dialog?.kind === "feeds" && <FeedSettings client={client} returnTo={dialog.returnTo} onClose={() => setDialog(undefined)} onExpired={onExpired} />}
    {dialog?.kind === "change" && <ChangeDate entry={dialog.entry} returnTo={dialog.returnTo} onClose={() => setDialog(undefined)}
      onSave={(due) => { const entry = dialog.entry; setDialog(undefined); void moveEntry(entry, due); }} />}
  </div>;
}

function DayRow({ entry, statusLabel, drag, start, onOpen, onMoveKey, onChange, showDay = false }: {
  entry: Entry; statusLabel: (item: CalendarTicketItem) => string; showDay?: boolean;
  drag: ReturnType<typeof useCalendarDrag>["drag"]; start: ReturnType<typeof useCalendarDrag>["start"];
  onOpen: (entry: Entry) => void; onMoveKey: (entry: Entry, event: KeyboardEvent<HTMLElement>) => void; onChange: (trigger: HTMLElement) => void;
}) {
  const item = entry.item;
  return <li className="cal-day__row" data-tone={entry.tone}>
    <CalendarChip entry={entry} drag={drag} start={start} onOpen={onOpen} onMoveKey={onMoveKey} focusable />
    <span className="cal-day__meta">
      <span className="cal-day__track">{entry.track}</span>
      {item.kind === "ticket" ? <> · {item.key} · {showDay ? `${shortDay(entry.date)} · ` : ""}{entry.time ?? "todo el día"} · {statusLabel(item)}</>
        : <> · fecha meta</>}
    </span>
    <button type="button" className="cal-link" aria-label={`Cambiar fecha de ${item.kind === "track" ? `la fecha meta de ${entry.track}` : entry.title}`}
      onClick={(event) => onChange(event.currentTarget)}>Cambiar fecha…</button>
  </li>;
}
