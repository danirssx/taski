import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { TaskiClientError } from "../../../client/index.ts";
import type { CalendarTrack, TaskiClient } from "../../../client/index.ts";
import { Button } from "../../components.tsx";
import { operationError } from "../access/use-team-session.ts";
import { mutationKey } from "../shared/mutation-key.ts";
import { isDate, longDay } from "./dates.ts";
import type { Entry } from "./entries.ts";

/** A modal dialog that opens on mount and returns focus to the element that opened it. */
function Modal({ title, onClose, children, returnTo }: { title: string; onClose: () => void; children: ReactNode; returnTo: HTMLElement | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { returnTo?.focus(); };
  }, [returnTo]);
  return <dialog ref={dialog} className="cal-dialog" aria-labelledby={id} onClose={onClose}
    onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
    <h2 id={id}>{title}</h2>
    {children}
  </dialog>;
}

const createErrors: Record<string, string> = {
  AREA_ARCHIVED: "Ese track está archivado. Elige otro.",
  UNKNOWN_AREA: "Ese track ya no existe. Elige otro.",
  INVALID_INPUT: "Revisa el título y la hora.",
};

/** "Nueva tarea" on a day: title, track and an optional time. The retry key stays the same while the dialog is open. */
export function CreateOnDay({ client, date, tracks, defaultArea, returnTo, onClose, onCreated, onExpired }: {
  client: TaskiClient; date: string; tracks: readonly CalendarTrack[]; defaultArea: string | undefined;
  returnTo: HTMLElement | null; onClose: () => void; onCreated: (key: string, title: string) => void; onExpired: () => void;
}) {
  const active = tracks.filter((track) => track.state === "active");
  const [title, setTitle] = useState("");
  const [area, setArea] = useState(active.find((track) => track.id === defaultArea)?.id ?? active[0]?.id ?? "");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = useRef(mutationKey());
  const id = useId();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) { setError("Escribe un título."); return; }
    setBusy(true); setError("");
    try {
      const receipt = await client.createTicket({ title: title.trim(), idempotencyKey: key.current, type: "task",
        ...(area ? { areaId: area } : {}), due: time ? `${date}T${time}` : date });
      onCreated(receipt.key, title.trim());
    } catch (failure) {
      setError(failure instanceof TaskiClientError && createErrors[failure.code] || operationError(failure, onExpired));
      if (failure instanceof TaskiClientError && failure.status < 500) key.current = mutationKey();
    } finally { setBusy(false); }
  }
  return <Modal title={`Nueva tarea · ${longDay(date)}`} onClose={onClose} returnTo={returnTo}>
    <form onSubmit={(event) => void submit(event)} className="cal-form">
      <label htmlFor={`${id}-title`}>Título</label>
      <input id={`${id}-title`} autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
      <label htmlFor={`${id}-area`}>Track</label>
      <select id={`${id}-area`} value={area} onChange={(event) => setArea(event.target.value)}>
        {active.map((track) => <option key={track.id} value={track.id}>{track.label}</option>)}
      </select>
      <label htmlFor={`${id}-time`}>Hora (opcional)</label>
      <input id={`${id}-time`} type="time" value={time} onChange={(event) => setTime(event.target.value)} />
      {error && <p className="cal-form__error" role="alert">{error}</p>}
      <div className="cal-form__actions">
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button variant="primary" type="submit" disabled={busy}>{busy ? "Creando…" : "Crear tarea"}</Button>
      </div>
    </form>
  </Modal>;
}

/** "Cambiar fecha…": the accessible alternative to dragging. Tickets keep or change their time; tracks only have a day. */
export function ChangeDate({ entry, returnTo, onClose, onSave }: {
  entry: Entry; returnTo: HTMLElement | null; onClose: () => void; onSave: (due: string | null) => void;
}) {
  const ticket = entry.item.kind === "ticket";
  const [date, setDate] = useState(entry.date);
  const [time, setTime] = useState(entry.time ?? "");
  const id = useId();
  const valid = isDate(date);
  return <Modal title={ticket ? `Cambiar fecha · ${entry.title}` : `Cambiar fecha meta · ${entry.track}`} onClose={onClose} returnTo={returnTo}>
    <form className="cal-form" onSubmit={(event) => { event.preventDefault(); if (valid) onSave(ticket && time ? `${date}T${time}` : date); }}>
      <label htmlFor={`${id}-date`}>{ticket ? "Fecha de entrega" : "Fecha meta"}</label>
      <input id={`${id}-date`} type="date" autoFocus required value={date} onChange={(event) => setDate(event.target.value)} />
      {ticket && <>
        <label htmlFor={`${id}-time`}>Hora (opcional)</label>
        <input id={`${id}-time`} type="time" value={time} onChange={(event) => setTime(event.target.value)} />
      </>}
      <div className="cal-form__actions">
        <Button variant="quiet" onClick={() => onSave(null)}>{ticket ? "Quitar fecha" : "Quitar fecha meta"}</Button>
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button variant="primary" type="submit" disabled={!valid}>Guardar</Button>
      </div>
    </form>
  </Modal>;
}
