import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { TaskiClientError } from "../../../client/index.ts";
import type { TaskiClient, UpdateTrack } from "../../../client/index.ts";
import { Button, Field } from "../../components.tsx";
import { operationError } from "../access/use-team-session.ts";
import { WorkspaceIcon } from "../shared/marks.tsx";
import { mutationKey } from "../shared/mutation-key.ts";

const idRule = /^[a-z][a-z0-9_-]{0,47}$/;

/** Stable track ID from a name: "Pagos de diciembre" → "pagos-de-diciembre". Same rule as configured area IDs. */
export function trackSlug(name: string): string {
  const slug = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const start = /^[a-z]/.test(slug) ? slug : slug ? `t-${slug}` : "";
  return start.slice(0, 48).replace(/-+$/, "");
}

/**
 * "Nuevo track" button and form. The track is created with `updateArea`, `create: true` and `expectedVersion: 0`;
 * a retry after a lost response reuses the same idempotency key, so it never creates two tracks.
 */
export function NewTrack({ client, taken, className = "", onCreated, onExpired }: {
  client: TaskiClient;
  /** IDs of the tracks already listed, checked before sending; the server still answers AREA_EXISTS for any taken ID. */
  taken: ReadonlySet<string>;
  className?: string; onCreated: (id: string, label: string) => void; onExpired: () => void;
}) {
  const formId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [idEdited, setIdEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ id: string; input: UpdateTrack } | undefined>(undefined);
  const trackId = idEdited ? id : trackSlug(name);

  function open() {
    setName(""); setId(""); setIdEdited(false); setError(""); attempt.current = undefined;
    dialog.current?.showModal();
  }
  function close() { if (!busy) dialog.current?.close(); }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const label = name.trim();
    if (!label) { setError("Escribe un nombre para el track."); return; }
    if (!idRule.test(trackId)) { setError("El ID empieza con una letra y usa minúsculas, números, - o _ (máximo 48)."); return; }
    if (taken.has(trackId)) { setError("Ya existe un track con ese ID. Elige otro."); return; }
    if (!attempt.current || attempt.current.id !== trackId || attempt.current.input.label !== label) {
      attempt.current = { id: trackId, input: { create: true, expectedVersion: 0, idempotencyKey: mutationKey(), label } };
    }
    setBusy(true); setError("");
    try {
      await client.updateArea(trackId, attempt.current.input);
      attempt.current = undefined;
      dialog.current?.close();
      onCreated(trackId, label);
    } catch (failure) {
      const explicit = failure instanceof TaskiClientError && failure.status >= 400 && failure.status < 500 && failure.status !== 401;
      if (explicit) attempt.current = undefined;
      if (failure instanceof TaskiClientError && failure.code === "AREA_EXISTS") setError("Ya existe un track con ese ID. Elige otro.");
      else if (explicit) setError("Revisa el nombre y el ID del track.");
      else setError(`${operationError(failure, onExpired)} Crear reintenta el mismo cambio.`);
    } finally { setBusy(false); }
  }

  return <>
    <Button className={`new-track ${className}`} aria-haspopup="dialog" onClick={open}><WorkspaceIcon name="plus" />Nuevo track</Button>
    <dialog ref={dialog} className="ticket-delete-dialog new-track-dialog" aria-labelledby={`${formId}-title`}
      onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <form onSubmit={(event) => void create(event)}>
        <h3 id={`${formId}-title`}>Nuevo track</h3>
        <Field label="Nombre" value={name} maxLength={64} autoFocus required disabled={busy}
          onChange={(event) => setName(event.target.value)} />
        <Field label="ID" value={trackId} maxLength={48} disabled={busy} spellCheck={false} autoCapitalize="none" autoComplete="off"
          hint="Se usa en los enlaces y no cambia después." onChange={(event) => { setIdEdited(true); setId(event.target.value); }} />
        {error && <p className="new-track-dialog__error" role="alert">{error}</p>}
        <div className="ticket-delete-actions">
          <Button variant="secondary" disabled={busy} onClick={close}>Cancelar</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "Creando…" : "Crear track"}</Button>
        </div>
      </form>
    </dialog>
  </>;
}
