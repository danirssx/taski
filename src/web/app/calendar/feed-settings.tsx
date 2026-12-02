import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { CalendarFeed, CreatedCalendarFeed, TaskiClient } from "../../../client/index.ts";
import { Button } from "../../components.tsx";
import { operationError } from "../access/use-team-session.ts";

function usedText(feed: CalendarFeed): string {
  if (!feed.lastUsedAt) return "Sin usar todavía";
  const date = new Date(feed.lastUsedAt);
  return `Último uso: ${date.toLocaleDateString("es", { day: "numeric", month: "short" })}`;
}

/**
 * "Suscribirse": secret ICS links for Apple Calendar, Google Calendar or any app that reads iCalendar. A new link is
 * shown only once; the list shows active links by name so a lost phone's link can be revoked.
 */
export function FeedSettings({ client, returnTo, onClose, onExpired }: {
  client: TaskiClient; returnTo: HTMLElement | null; onClose: () => void; onExpired: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [items, setItems] = useState<CalendarFeed[]>();
  const [created, setCreated] = useState<CreatedCalendarFeed>();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { returnTo?.focus(); };
  }, [returnTo]);
  useEffect(() => {
    let current = true;
    client.listCalendarFeeds().then((list) => { if (current) setItems(list.items); },
      (failure) => { if (current) setError(operationError(failure, onExpired)); });
    return () => { current = false; };
  }, [client, onExpired]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setCopied(false);
    try {
      const result = await client.createCalendarFeed(label.trim() || undefined);
      setCreated(result);
      setItems((current) => [result.feed, ...(current ?? [])]);
      setLabel("");
    } catch (failure) { setError(operationError(failure, onExpired)); }
    finally { setBusy(false); }
  }
  async function revoke(feed: CalendarFeed) {
    setError("");
    try {
      await client.revokeCalendarFeed(feed.id);
      setItems((current) => current?.filter((entry) => entry.id !== feed.id));
      if (created?.feed.id === feed.id) setCreated(undefined);
    } catch (failure) { setError(operationError(failure, onExpired)); }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch { setError("No se pudo copiar. Selecciona el enlace y cópialo a mano."); }
  }

  const google = created && `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(created.webcal)}`;
  return <dialog ref={dialog} className="cal-dialog cal-feeds" aria-labelledby={`${id}-title`} onClose={onClose}
    onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
    <h2 id={`${id}-title`}>Ver Taski en tu calendario</h2>
    <p className="cal-feeds__intro">Tus tareas con fecha y las fechas meta de los tracks, desde 7 días atrás hasta 60 días adelante. Tu calendario las actualiza solo, normalmente cada hora o menos.</p>

    {created ? <section className="cal-feeds__new" aria-labelledby={`${id}-new`}>
      <h3 id={`${id}-new`}>Enlace nuevo · se muestra solo esta vez</h3>
      <label className="visually-hidden" htmlFor={`${id}-url`}>Enlace de suscripción</label>
      <input id={`${id}-url`} readOnly value={created.webcal} onFocus={(event) => event.currentTarget.select()} />
      <div className="cal-feeds__actions">
        <Button variant="secondary" onClick={() => void copy(created.webcal)}>{copied ? "Copiado" : "Copiar"}</Button>
        <a className="button button--secondary" href={created.webcal}>Abrir en Apple Calendar</a>
        <a className="button button--secondary" href={google} target="_blank" rel="noreferrer noopener">Añadir a Google Calendar</a>
      </div>
      <p className="cal-feeds__warning">Quien tenga este enlace verá los títulos y las fechas sin entrar en Taski. No lo compartas; si se filtra, revócalo.</p>
    </section> : <form className="cal-form" onSubmit={(event) => void create(event)}>
      <label htmlFor={`${id}-label`}>Nombre del dispositivo (opcional)</label>
      <input id={`${id}-label`} value={label} maxLength={60} placeholder="Por ejemplo, iPhone" onChange={(event) => setLabel(event.target.value)} />
      <div className="cal-form__actions">
        <Button variant="primary" type="submit" disabled={busy}>{busy ? "Creando…" : "Crear enlace"}</Button>
      </div>
    </form>}

    {error && <p className="cal-form__error" role="alert">{error}</p>}

    <section aria-labelledby={`${id}-active`} className="cal-feeds__list">
      <h3 id={`${id}-active`}>Enlaces activos</h3>
      {!items ? <p className="cal-empty">Cargando…</p> : items.length === 0 ? <p className="cal-empty">Todavía no hay enlaces.</p>
        : <ul>{items.map((feed) => <li key={feed.id}>
          <span><strong>{feed.label}</strong><small>{usedText(feed)}</small></span>
          <Button variant="secondary" aria-label={`Revocar ${feed.label}`} onClick={() => void revoke(feed)}>Revocar</Button>
        </li>)}</ul>}
      <p className="cal-feeds__note">Cambiar el código del equipo revoca todos los enlaces.</p>
    </section>
    <div className="cal-form__actions">
      <Button variant="secondary" onClick={() => dialog.current?.close()}>Cerrar</Button>
    </div>
  </dialog>;
}
