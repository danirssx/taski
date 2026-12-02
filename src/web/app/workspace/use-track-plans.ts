import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { TaskiClient, Track } from "../../../client/index.ts";

/**
 * Every track (configured areas and tracks created in Taski) with its plan and current label. A failed read hides plans
 * without blocking the list; selectors then fall back to the configured areas.
 * `place` changes reload them with the summary, so an edit starts from the version another session may have saved.
 */
export function useTrackPlans(client: TaskiClient, memberId: string | undefined, place = "") {
  const [tracks, setTracks] = useState<ReadonlyMap<string, Track>>(() => new Map());
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    const id = ++generation.current;
    if (!memberId) { setTracks(new Map()); return; }
    void client.listAreas().then((result) => {
      if (generation.current === id) setTracks(new Map(result.items.map((track) => [track.id, track])));
    }, () => { if (generation.current === id) setTracks(new Map()); });
    return () => { generation.current++; };
  }, [client, memberId, place, revision]);
  return { tracks, refresh };
}
export type TrackPlans = ReturnType<typeof useTrackPlans> & {
  client: TaskiClient; onExpired: () => void;
  /** Archive/delete menu for a track, when the workspace offers it. */
  renderActions?: (track: Track) => ReactNode;
  restore?: (track: Track) => void;
};
