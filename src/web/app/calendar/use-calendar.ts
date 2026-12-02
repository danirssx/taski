import { useCallback, useEffect, useRef, useState } from "react";
import { TaskiClientError } from "../../../client/index.ts";
import type { Calendar, CalendarTicketItem, CalendarTrackItem, TaskiClient } from "../../../client/index.ts";
import { operationError } from "../access/use-team-session.ts";
import { mutationKey } from "../shared/mutation-key.ts";

export type MoveResult =
  | { ok: true; before: string | null; after: string | null; version: number }
  | { ok: false; conflict: boolean; message: string };
type Moves = ReadonlyMap<string, string | null>;

/**
 * Loads one range of the calendar. A reload sends the last ETag, so returning to the tab or refreshing after a
 * change costs a 304 when nothing shown changed. `moves` shows a moved item on its new day until the server answers.
 */
export function useCalendar(client: TaskiClient, memberId: string | undefined, from: string, to: string, revision: number, onExpired: () => void) {
  const [calendar, setCalendar] = useState<Calendar>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [own, setOwn] = useState(0);
  const [moves, setMoves] = useState<Moves>(new Map());
  const etag = useRef<{ key: string; value: string } | undefined>(undefined);
  const generation = useRef(0);
  const refresh = useCallback(() => setOwn((value) => value + 1), []);

  useEffect(() => {
    const id = ++generation.current;
    if (!memberId) { setCalendar(undefined); return; }
    const key = `${from}/${to}`;
    const known = etag.current?.key === key ? etag.current.value : undefined;
    setLoading(true);
    void client.getCalendar({ from, to }, known).then((result) => {
      if (generation.current !== id) return;
      setError("");
      if (!result.notModified) {
        etag.current = result.etag ? { key, value: result.etag } : undefined;
        setCalendar(result.calendar);
      }
      setMoves(new Map());
    }, (failure) => {
      if (generation.current === id) setError(operationError(failure, onExpired));
    }).finally(() => { if (generation.current === id) setLoading(false); });
    return () => { generation.current++; };
  }, [client, memberId, from, to, revision, own, onExpired]);

  // Coming back to the tab revalidates; nothing is downloaded if the ETag still matches.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const forget = (key: string) => setMoves((current) => { const next = new Map(current); next.delete(key); return next; });
  const failed = (failure: unknown, message: string): MoveResult => {
    refresh();
    const conflict = failure instanceof TaskiClientError && failure.status === 409;
    return { ok: false, conflict, message: conflict ? message : operationError(failure, onExpired) };
  };

  /** Sets (or with null, clears) a ticket's due with its known version. A 409 means someone changed it meanwhile. */
  const moveTicket = useCallback(async (item: CalendarTicketItem, due: string | null, version = item.version): Promise<MoveResult> => {
    setMoves((current) => new Map(current).set(item.key, due));
    try {
      const receipt = await client.updateTicket(item.key, { expectedVersion: version, idempotencyKey: mutationKey(), changes: { due } });
      refresh();
      return { ok: true, before: item.due, after: due, version: receipt.version };
    } catch (failure) {
      forget(item.key);
      return failed(failure, `«${item.title}» cambió mientras lo movías. Se muestra la versión actual.`);
    }
  }, [client, refresh, onExpired]);

  const moveTrack = useCallback(async (item: CalendarTrackItem, date: string | null, version = item.version): Promise<MoveResult> => {
    const key = `track:${item.areaId}`;
    setMoves((current) => new Map(current).set(key, date));
    try {
      const receipt = await client.updateArea(item.areaId, { expectedVersion: version, idempotencyKey: mutationKey(), targetDate: date });
      refresh();
      return { ok: true, before: item.date, after: date, version: receipt.version };
    } catch (failure) {
      forget(key);
      return failed(failure, `La fecha meta de ${item.label} cambió mientras la movías. Se muestra la versión actual.`);
    }
  }, [client, refresh, onExpired]);

  return { calendar, loading, error, refresh, moves, moveTicket, moveTrack };
}
export type CalendarModel = ReturnType<typeof useCalendar>;

/** The day an item shows on after an unconfirmed move, or null when it left the calendar. */
export function shownDate(item: CalendarTicketItem | CalendarTrackItem, moves: Moves): string | null {
  const key = item.kind === "ticket" ? item.key : `track:${item.areaId}`;
  if (!moves.has(key)) return item.date;
  return moves.get(key)?.slice(0, 10) ?? null;
}
export function shownDue(item: CalendarTicketItem, moves: Moves): string | null {
  return moves.has(item.key) ? moves.get(item.key) ?? null : item.due;
}
