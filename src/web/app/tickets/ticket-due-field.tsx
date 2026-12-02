import { dueParts, joinDue } from "../shared/due.ts";

/**
 * "Entrega": a local date and an optional time, in the installation's time zone. Clearing the date removes the
 * ticket from the calendar; the time is kept when the date changes.
 */
export function TicketDueField({ value, onChange }: { value: string | null; onChange: (due: string | null) => void }) {
  const { date, time } = dueParts(value);
  return <fieldset className="editor-due">
    <legend>Entrega</legend>
    <div className="editor-due__inputs">
      <label htmlFor="ticket-due-date" className="visually-hidden">Fecha de entrega</label>
      <input id="ticket-due-date" type="date" value={date} onChange={(event) => onChange(joinDue(event.target.value, time))} />
      <label htmlFor="ticket-due-time" className="visually-hidden">Hora de entrega (opcional)</label>
      <input id="ticket-due-time" type="time" value={time} disabled={!date} onChange={(event) => onChange(joinDue(date, event.target.value))} />
      {date && <button type="button" className="editor-due__clear" onClick={() => onChange(null)}>Quitar fecha</button>}
    </div>
    <p className="editor-due__hint">{date ? time ? "Vence a esa hora." : "Todo el día. La hora es opcional." : "Sin fecha: no aparece en el calendario."}</p>
  </fieldset>;
}
