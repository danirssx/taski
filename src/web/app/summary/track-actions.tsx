import { useEffect, useId, useRef, useState } from "react";
import { TaskiClientError } from "../../../client/index.ts";
import type { TaskiClient, Track } from "../../../client/index.ts";
import { Button } from "../../components.tsx";
import { operationError } from "../access/use-team-session.ts";
import { mutationKey } from "../shared/mutation-key.ts";

export interface TrackNotice { text: string; action?: { label: string; run: () => void } }

/**
 * Archive, restore and delete tracks from a web session. A retry of the same action on the same track
 * reuses its idempotency key, so a lost response never archives or deletes twice.
 */
export function useTrackActions(client: TaskiClient, options: {
  defaultAreaId: string | undefined; onChanged: () => void; onNotice: (notice: TrackNotice) => void;
  onDeleted: (areaId: string) => void; onExpired: () => void;
}) {
  const keys = useRef(new Map<string, string>());
  const [busy, setBusy] = useState<string>();
  const key = (signature: string) => {
    if (!keys.current.has(signature)) keys.current.set(signature, mutationKey());
    return keys.current.get(signature)!;
  };
  function message(failure: unknown): string {
    if (failure instanceof TaskiClientError) {
      if (failure.status === 409) return "El track cambió en otra sesión. Actualiza y vuelve a intentarlo.";
      if (failure.code === "DEFAULT_AREA") return "El track predeterminado no se puede archivar ni eliminar.";
      if (failure.status === 403) return "Solo una persona del equipo puede archivar o eliminar tracks.";
    }
    return operationError(failure, options.onExpired);
  }
  async function run(signature: string, action: () => Promise<unknown>, done: () => void) {
    setBusy(signature);
    try {
      await action();
      keys.current.delete(signature);
      options.onChanged();
      done();
    } catch (failure) {
      if (failure instanceof TaskiClientError && failure.status >= 400 && failure.status < 500) keys.current.delete(signature);
      options.onNotice({ text: message(failure) });
    } finally { setBusy(undefined); }
  }
  function restore(track: Pick<Track, "id" | "label" | "version">) {
    const signature = `restore:${track.id}:${track.version}`;
    void run(signature, () => client.restoreArea(track.id, { expectedVersion: track.version, idempotencyKey: key(signature) }),
      () => options.onNotice({ text: `Track «${track.label}» restaurado.` }));
  }
  function archive(track: Pick<Track, "id" | "label" | "version">) {
    const signature = `archive:${track.id}:${track.version}`;
    void run(signature, () => client.archiveArea(track.id, { expectedVersion: track.version, idempotencyKey: key(signature) }),
      () => options.onNotice({ text: `Track «${track.label}» archivado. Sus tickets siguen en él.`,
        action: { label: "Deshacer", run: () => restore({ ...track, version: track.version + 1 }) } }));
  }
  function remove(track: Pick<Track, "id" | "label" | "version">, moveTo: { id: string; label: string }) {
    const signature = `delete:${track.id}:${track.version}:${moveTo.id}`;
    void run(signature, () => client.deleteArea(track.id, { expectedVersion: track.version, idempotencyKey: key(signature), moveTo: moveTo.id }),
      () => { options.onDeleted(track.id); options.onNotice({ text: `Track «${track.label}» eliminado. Sus tickets están ahora en «${moveTo.label}».` }); });
  }
  return { busy, archive, restore, remove, defaultAreaId: options.defaultAreaId };
}
export type TrackActions = ReturnType<typeof useTrackActions>;

/** "⋯" menu with archive/restore and delete, plus the delete confirmation that asks where the tickets go. */
export function TrackMenu({ track, tracks, actions }: {
  track: Track; tracks: readonly Track[]; actions: TrackActions;
}) {
  const id = useId();
  const menu = useRef<HTMLDetailsElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const targets = tracks.filter((entry) => entry.id !== track.id && entry.state === "active");
  const [moveTo, setMoveTo] = useState("");
  const isDefault = track.id === actions.defaultAreaId;
  const working = actions.busy?.includes(`:${track.id}:`) ?? false;

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  function openDelete() {
    if (menu.current) menu.current.open = false;
    setMoveTo(targets.find((entry) => entry.id === actions.defaultAreaId)?.id ?? targets[0]?.id ?? "");
    dialog.current?.showModal();
    cancel.current?.focus();
  }
  if (isDefault) return null;
  const target = targets.find((entry) => entry.id === moveTo);
  return <>
    <details ref={menu} className="track-menu" onKeyDown={(event) => {
      if (event.key === "Escape" && menu.current?.open) { event.preventDefault(); menu.current.open = false; menu.current.querySelector("summary")?.focus(); }
    }}>
      <summary aria-label={`Acciones de ${track.label}`} title="Archivar o eliminar">⋯</summary>
      <div className="track-menu__items">
        {track.state === "archived"
          ? <Button disabled={working} onClick={() => { if (menu.current) menu.current.open = false; actions.restore(track); }}>Restaurar track</Button>
          : <Button disabled={working} onClick={() => { if (menu.current) menu.current.open = false; actions.archive(track); }}>Archivar track</Button>}
        <Button className="track-menu__danger" disabled={working || !targets.length} aria-haspopup="dialog" onClick={openDelete}>Eliminar track…</Button>
      </div>
    </details>
    <dialog ref={dialog} className="ticket-delete-dialog" role="alertdialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}>
      <h3 id={`${id}-title`}>¿Eliminar el track «{track.label}»?</h3>
      <p id={`${id}-body`}>Para no perder nada, sus tareas y feedback se mueven a otro track. Si solo quieres sacarlo de la vista, mejor archívalo.</p>
      <label htmlFor={`${id}-target`} className="track-menu__label">Mover sus tickets a</label>
      <select id={`${id}-target`} value={moveTo} onChange={(event) => setMoveTo(event.target.value)}>
        {targets.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
      </select>
      <div className="ticket-delete-actions">
        <Button ref={cancel} variant="secondary" onClick={() => dialog.current?.close()}>Cancelar</Button>
        <Button variant="primary" className="ticket-delete-confirm" disabled={!target || working}
          onClick={() => { if (target) { dialog.current?.close(); actions.remove(track, target); } }}>Eliminar y mover</Button>
      </div>
    </dialog>
  </>;
}
