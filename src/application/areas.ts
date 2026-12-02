import { priority, targetDate, trackId, trackLabel, unplanned } from "../domain/area.ts";
import type { AreaPlan, AreaPlanChanges, AreaReceipt, TrackState } from "../domain/area.ts";
import { TaskiError, canonical, record, text } from "../domain/ticket.ts";
import type { Actor } from "../domain/ticket.ts";
import { trustedActor } from "./actor.ts";
import type { Runtime } from "./tickets.ts";

export interface AreaContext {
  readonly members: readonly { readonly id: string; readonly name: string }[];
  readonly areas: readonly { readonly id: string; readonly label: string }[];
  /** New tickets land here; it can be neither archived nor deleted. */
  readonly defaultAreaId?: string;
}
export interface AreaMutation {
  operation: string; idempotencyKey: string; fingerprint: string; actor: Actor;
  expectedVersion: number; plan: AreaPlan; changes: Record<string, unknown>; at: string;
  /** Deleting a track moves every ticket of the area to this track in the same transaction. */
  moveTo?: string;
}
export interface AreaPlanRepository {
  /** Every stored plan, in creation order. */
  plans(): Promise<AreaPlan[]>;
  replay(actorId: string, operation: string, key: string, fingerprint: string): Promise<AreaReceipt | null>;
  commit(mutation: AreaMutation): Promise<AreaReceipt>;
}
export type Track = Omit<AreaPlan, "label"> & { label: string };

const operation = "update_area";
/** Tracks created in Taski, counting deleted ones, so an agent loop cannot grow the list without bound. */
export const createdTrackLimit = 50;

export class AreaPlanService {
  readonly repository: AreaPlanRepository;
  readonly context: AreaContext;
  readonly runtime: Runtime;
  constructor(repository: AreaPlanRepository, context: AreaContext, runtime: Runtime) {
    this.repository = repository; this.context = context; this.runtime = runtime;
  }

  /**
   * Configured areas in configuration order (a stored label renames them), then tracks created in Taski in creation order.
   * Deleted tracks are left out; stored plans of areas removed from the configuration without a label are ignored.
   */
  async list(): Promise<Track[]> {
    return (await this.all()).filter((track) => track.state !== "deleted");
  }
  private async all(stored?: AreaPlan[]): Promise<Track[]> {
    const plans = stored ?? await this.repository.plans();
    const byId = new Map(plans.map((plan) => [plan.areaId, plan]));
    const configured = new Set(this.context.areas.map(({ id }) => id));
    const track = (plan: AreaPlan, fallback: string): Track => ({ ...plan, label: plan.label ?? fallback });
    return [
      ...this.context.areas.map(({ id, label }) => track(byId.get(id) ?? unplanned(id), label)),
      ...plans.filter((plan) => !configured.has(plan.areaId) && plan.label !== null).map((plan) => track(plan, plan.areaId)),
    ];
  }
  /** State of every track, including deleted ones, for rules that must not assign work to an archived or deleted track. */
  async states(): Promise<ReadonlyMap<string, TrackState>> {
    return new Map((await this.all()).map((track) => [track.areaId, track.state]));
  }

  /** Archive, restore or delete. Only a person may do it, and never on the default track. */
  async changeState(action: "archive" | "restore" | "delete", input: unknown, actorInput: Actor): Promise<AreaReceipt> {
    if (actorInput.kind !== "person") throw new TaskiError("ACCESS_DENIED");
    const source = record(input, action === "delete" ? ["areaId", "expectedVersion", "idempotencyKey", "moveTo"] : ["areaId", "expectedVersion", "idempotencyKey"]);
    const areaId = text(source.areaId, "areaId", 64);
    if (areaId === this.context.defaultAreaId) throw new TaskiError("DEFAULT_AREA", "The default track can be neither archived nor deleted");
    const expectedVersion = source.expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new TaskiError("INVALID_INPUT", "Invalid expectedVersion");
    const actor = trustedActor(this.context.members, actorInput);
    const idempotencyKey = text(source.idempotencyKey, "idempotencyKey", 128);
    const operation = `${action}_area`;
    const fingerprint = await this.runtime.hash(canonical({ operation, args: source, actorId: actor.memberId }));
    const cached = await this.repository.replay(actor.memberId, operation, idempotencyKey, fingerprint);
    if (cached) return cached;
    const stored = await this.repository.plans();
    const tracks = await this.all(stored);
    const before = tracks.find((track) => track.areaId === areaId);
    if (!before || before.state === "deleted") throw new TaskiError("UNKNOWN_AREA");
    if (before.version !== expectedVersion) throw new TaskiError("VERSION_CONFLICT");
    const state: TrackState = action === "archive" ? "archived" : action === "restore" ? "active" : "deleted";
    if (action === "archive" && before.state !== "active") throw new TaskiError("INVALID_STATE", "Only an active track can be archived");
    if (action === "restore" && before.state !== "archived") throw new TaskiError("INVALID_STATE", "Only an archived track can be restored");
    let moveTo: string | undefined;
    if (action === "delete") {
      moveTo = text(source.moveTo, "moveTo", 64);
      const target = tracks.find((track) => track.areaId === moveTo);
      if (!target || target.state === "deleted" || moveTo === areaId) throw new TaskiError("UNKNOWN_AREA", "moveTo must be another track");
      if (target.state !== "active") throw new TaskiError("AREA_ARCHIVED", "Move the tickets to an active track");
    }
    const at = this.runtime.now();
    const plan = { ...before, label: stored.find((row) => row.areaId === areaId)?.label ?? null };
    return this.repository.commit({ operation, idempotencyKey, fingerprint, actor, expectedVersion, at,
      changes: { state: { before: before.state, after: state }, ...(moveTo ? { tickets: { movedTo: moveTo } } : {}) },
      plan: { ...plan, state, version: before.version + 1, updatedBy: actor.memberId, updatedAt: at }, ...(moveTo ? { moveTo } : {}) });
  }

  /**
   * Change priority, target date and/or label. With `create: true`, expectedVersion 0, an ID that is not a track yet and a label,
   * it creates the track; the explicit flag keeps a create from renaming an unedited configured area (also version 0).
   * People and agents can do both; every change is audited.
   */
  async update(input: unknown, actorInput: Actor): Promise<AreaReceipt> {
    const source = record(input, ["areaId", "expectedVersion", "idempotencyKey", "priority", "targetDate", "label", "create"]);
    if ("create" in source && source.create !== true) throw new TaskiError("INVALID_INPUT", "create must be true when present");
    const creating = source.create === true;
    const areaId = text(source.areaId, "areaId", 64);
    const expectedVersion = source.expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new TaskiError("INVALID_INPUT", "Invalid expectedVersion");
    }
    const changes: AreaPlanChanges = {};
    if ("priority" in source) changes.priority = priority(source.priority);
    if ("targetDate" in source) changes.targetDate = targetDate(source.targetDate);
    if ("label" in source) changes.label = trackLabel(source.label);
    const actor = trustedActor(this.context.members, actorInput);
    const idempotencyKey = text(source.idempotencyKey, "idempotencyKey", 128);
    if (creating && (expectedVersion !== 0 || changes.label === undefined)) {
      throw new TaskiError("INVALID_INPUT", "To create a track send expectedVersion 0 and a label");
    }
    const args = { areaId, expectedVersion, idempotencyKey, ...changes, ...(creating ? { create: true } : {}) };
    const fingerprint = await this.runtime.hash(canonical({ operation, args, actorId: actor.memberId }));
    const cached = await this.repository.replay(actor.memberId, operation, idempotencyKey, fingerprint);
    if (cached) return cached;
    const stored = await this.repository.plans();
    const before = (await this.all(stored)).find((track) => track.areaId === areaId);
    const at = this.runtime.now();
    if (creating) {
      if (before || stored.some((plan) => plan.areaId === areaId)) {
        throw new TaskiError("AREA_EXISTS", "This track ID is taken (also by deleted tracks); read list_areas to edit it or choose another ID");
      }
      trackId(areaId);
      const configured = new Set(this.context.areas.map(({ id }) => id));
      if (stored.filter((plan) => !configured.has(plan.areaId) && plan.label !== null).length >= createdTrackLimit) {
        throw new TaskiError("AREA_LIMIT", `At most ${createdTrackLimit} tracks can be created in Taski`);
      }
      const plan = { ...unplanned(areaId), ...changes, version: 1, updatedBy: actor.memberId, updatedAt: at };
      const delta = Object.fromEntries((["label", "priority", "targetDate"] as const).filter((key) => key in changes)
        .map((key) => [key, { before: null, after: plan[key] }]));
      return this.repository.commit({ operation, idempotencyKey, fingerprint, actor, expectedVersion, at,
        changes: { created: true, ...delta }, plan });
    }
    if (!before || before.state === "deleted") throw new TaskiError("UNKNOWN_AREA", "Unknown track; to create it send create true, expectedVersion 0 and a label");
    if (before.version !== expectedVersion) throw new TaskiError("VERSION_CONFLICT");
    const delta: Record<string, unknown> = {};
    for (const key of ["label", "priority", "targetDate"] as const) {
      if (key in changes && changes[key] !== before[key]) delta[key] = { before: before[key], after: changes[key] };
    }
    if (!Object.keys(delta).length) throw new TaskiError("EMPTY_UPDATE");
    const storedLabel = stored.find((plan) => plan.areaId === areaId)?.label ?? null;
    return this.repository.commit({ operation, idempotencyKey, fingerprint, actor, expectedVersion, changes: delta, at,
      plan: { ...before, label: storedLabel, ...changes, version: before.version + 1, updatedBy: actor.memberId, updatedAt: at } });
  }
}
