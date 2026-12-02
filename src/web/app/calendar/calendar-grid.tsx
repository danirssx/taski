import { useEffect, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { longDay, weekdayDay, weekdayHeadings } from "./dates.ts";
import { entryLabel } from "./entries.ts";
import type { Entry } from "./entries.ts";
import type { DragState } from "./use-drag.ts";

type DragStart = (id: string, label: string, tone: number, from: string) => object;

export interface GridProps {
  days: readonly string[]; focus: string; today: string; month?: string;
  entries: ReadonlyMap<string, Entry[]>; drag: DragState | undefined; start: DragStart;
  onFocusDate: (date: string) => void; onKey: (event: KeyboardEvent<HTMLElement>, date: string) => void;
  onOpen: (entry: Entry) => void; onMoveKey: (entry: Entry, event: KeyboardEvent<HTMLElement>) => void;
}

/** A ticket or track target date. Clicks open it; it can be dragged to another day or moved with Alt + arrows. */
export function CalendarChip({ entry, drag, start, onOpen, onMoveKey, focusable = false }: {
  entry: Entry; drag: DragState | undefined; start: DragStart; onOpen: (entry: Entry) => void;
  onMoveKey: (entry: Entry, event: KeyboardEvent<HTMLElement>) => void; focusable?: boolean;
}) {
  const track = entry.item.kind === "track";
  return <button type="button" className="cal-chip" data-tone={entry.tone} data-kind={entry.item.kind}
    data-late={entry.late || undefined} data-done={entry.done || undefined} data-dragging={drag?.id === entry.id || undefined}
    tabIndex={focusable ? 0 : -1} aria-label={entryLabel(entry)} title={`${entry.title} · ${entry.track}`}
    {...start(entry.id, entry.title, entry.tone, entry.date)}
    onClick={(event) => { event.stopPropagation(); onOpen(entry); }}
    onKeyDown={(event) => { if (event.altKey) onMoveKey(entry, event); }}>
    {track ? <span className="cal-chip__meta" aria-hidden="true">◆</span> : <span className="cal-chip__dot" aria-hidden="true" />}
    {entry.time && <time className="cal-chip__time">{entry.time}</time>}
    <span className="cal-chip__title">{track ? `Meta · ${entry.title}` : <><span className="cal-chip__code">{entry.code} · </span>{entry.title}</>}</span>
  </button>;
}

/** Moves keyboard focus to the focused day when it changes from the keyboard. */
function useCellFocus(focus: string) {
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = grid.current;
    if (!element || !element.contains(document.activeElement) || (document.activeElement as HTMLElement | null)?.dataset.date === focus) return;
    if ((document.activeElement as HTMLElement | null)?.closest(".cal-chip")) return;
    element.querySelector<HTMLElement>(`[data-date="${focus}"]`)?.focus();
  }, [focus]);
  return grid;
}

function dayLabel(date: string, today: string, count: number): string {
  return `${longDay(date)}${date === today ? ", hoy" : ""}, ${count === 0 ? "sin entradas" : count === 1 ? "1 entrada" : `${count} entradas`}`;
}

function Cell({ date, props, children, className }: { date: string; props: GridProps; children: ReactNode; className: string }) {
  const count = props.entries.get(date)?.length ?? 0;
  return <div role="gridcell" className={className} data-date={date} tabIndex={date === props.focus ? 0 : -1}
    aria-selected={date === props.focus} aria-label={dayLabel(date, props.today, count)}
    data-today={date === props.today || undefined} data-outside={props.month && !date.startsWith(props.month) || undefined}
    data-over={props.drag?.over === date || undefined}
    onClick={() => props.onFocusDate(date)} onKeyDown={(event) => { if (event.target === event.currentTarget) props.onKey(event, date); }}>
    {children}
  </div>;
}

const shownPerDay = 3;

export function MonthGrid(props: GridProps) {
  const grid = useCellFocus(props.focus);
  const weeks = Array.from({ length: 6 }, (_, row) => props.days.slice(row * 7, row * 7 + 7));
  return <div ref={grid} role="grid" className="cal-month" aria-label="Mes" aria-readonly="true">
    <div role="row" className="cal-month__head">
      {weekdayHeadings.map((name) => <span role="columnheader" key={name}>{name}</span>)}
    </div>
    {weeks.map((week) => <div role="row" className="cal-month__row" key={week[0]}>
      {week.map((date) => {
        const list = props.entries.get(date) ?? [];
        const more = list.length - shownPerDay;
        return <Cell key={date} date={date} props={props} className="cal-cell">
          <span className="cal-cell__day" aria-hidden="true">{Number(date.slice(8, 10))}</span>
          <div className="cal-cell__items">
            {list.slice(0, more > 0 ? shownPerDay - 1 : shownPerDay).map((entry) => <CalendarChip key={entry.id} entry={entry}
              drag={props.drag} start={props.start} onOpen={props.onOpen} onMoveKey={props.onMoveKey} />)}
            {more > 0 && <span className="cal-cell__more" aria-hidden="true">+{more + 1} más</span>}
          </div>
        </Cell>;
      })}
    </div>)}
  </div>;
}

export function WeekView(props: GridProps) {
  const grid = useCellFocus(props.focus);
  const allDay = (date: string) => (props.entries.get(date) ?? []).filter((entry) => !entry.time);
  const rows = Math.max(1, ...props.days.map((date) => allDay(date).length));
  return <div ref={grid} role="grid" className="cal-week" aria-label="Semana" aria-readonly="true"
    style={{ "--allday-rows": rows } as React.CSSProperties}>
    <div role="row" className="cal-week__row">
      <div className="cal-week__legend" aria-hidden="true"><span>Todo el día</span><span>Con hora</span></div>
      {props.days.map((date) => {
        const list = props.entries.get(date) ?? [];
        return <Cell key={date} date={date} props={props} className="cal-week__day">
          <span className="cal-week__head" aria-hidden="true">{weekdayDay(date)}</span>
          <div className="cal-week__allday">
            {list.filter((entry) => !entry.time).map((entry) => <CalendarChip key={entry.id} entry={entry}
              drag={props.drag} start={props.start} onOpen={props.onOpen} onMoveKey={props.onMoveKey} />)}
          </div>
          <div className="cal-week__timed">
            {list.filter((entry) => entry.time).map((entry) => <CalendarChip key={entry.id} entry={entry}
              drag={props.drag} start={props.start} onOpen={props.onOpen} onMoveKey={props.onMoveKey} />)}
          </div>
        </Cell>;
      })}
    </div>
  </div>;
}
