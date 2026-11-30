import { priority, targetDate, unplanned } from "../domain/area.ts";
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
  plans(): Promise<AreaPlan[]>;
  replay(actorId: string, operation: string, key: string, fingerprint: string): Promise<AreaReceipt | null>;
  commit(mutation: AreaMutation): Promise<AreaReceipt>;
}
export type Track = AreaPlan & { label: string };

const operation = "update_area";

export class AreaPlanService {
  readonly repository: AreaPlanRepository;
  readonly context: AreaContext;
  readonly runtime: Runtime;
  constructor(repository: AreaPlanRepository, context: AreaContext, runtime: Runtime) {
    this.repository = repository; this.context = context; this.runtime = runtime;
  }

  /** Configured areas in configuration order, without deleted tracks; stored plans for removed areas are ignored. */
  async list(): Promise<Track[]> {
    return (await this.all()).filter((track) => track.state !== "deleted");
  }
  private async all(): Promise<Track[]> {
    const stored = new Map((await this.repository.plans()).map((plan) => [plan.areaId, plan]));
    return this.context.areas.map(({ id, label }) => ({ ...(stored.get(id) ?? unplanned(id)), label }));
  }
  /** State of every configured track, for rules that must not assign work to an archived or deleted track. */
  async states(): Promise<ReadonlyMap<string, TrackState>> {
    return new Map((await this.all()).map((track) => [track.areaId, track.state]));
  }

  /** Archive, restore or delete. Only a person may do it, and never on the default track. */
  async changeState(action: "archive" | "restore" | "delete", input: unknown, actorInput: Actor): Promise<AreaReceipt> {
    if (actorInput.kind !== "person") throw new TaskiError("ACCESS_DENIED");
    const source = record(input, action === "delete" ? ["areaId", "expectedVersion", "idempotencyKey", "moveTo"] : ["areaId", "expectedVersion", "idempotencyKey"]);
    const areaId = text(source.areaId, "areaId", 64);
    if (!this.context.areas.some((area) => area.id === areaId)) throw new TaskiError("UNKNOWN_AREA");
    if (areaId === this.context.defaultAreaId) throw new TaskiError("DEFAULT_AREA", "The default track can be neither archived nor deleted");
    const expectedVersion = source.expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new TaskiError("INVALID_INPUT", "Invalid expectedVersion");
    const actor = trustedActor(this.context.members, actorInput);
    const idempotencyKey = text(source.idempotencyKey, "idempotencyKey", 128);
    const operation = `${action}_area`;
    const fingerprint = await this.runtime.hash(canonical({ operation, args: source, actorId: actor.memberId }));
    const cached = await this.repository.replay(actor.memberId, operation, idempotencyKey, fingerprint);
    if (cached) return cached;
    const tracks = await this.all();
    const before = tracks.find((track) => track.areaId === areaId)!;
    if (before.state === "deleted") throw new TaskiError("UNKNOWN_AREA");
    if (before.version !== expectedVersion) throw new TaskiError("VERSION_CONFLICT");
    const state: TrackState = action === "archive" ? "archived" : action === "restore" ? "active" : "deleted";
    if (action === "archive" && before.state !== "active") throw new TaskiError("INVALID_STATE", "Only an active track can be archived");
    if (action === "restore" && before.state !== "archived") throw new TaskiError("INVALID_STATE", "Only an archived track can be restored");
    let moveTo: string | undefined;
    if (action === "delete") {
      moveTo = text(source.moveTo, "moveTo", 64);
      const target = tracks.find((track) => track.areaId === moveTo);
      if (!target || moveTo === areaId) throw new TaskiError("UNKNOWN_AREA", "moveTo must be another configured track");
      if (target.state !== "active") throw new TaskiError("AREA_ARCHIVED", "Move the tickets to an active track");
    }
    const at = this.runtime.now();
    const { label: _label, ...plan } = before;
    return this.repository.commit({ operation, idempotencyKey, fingerprint, actor, expectedVersion, at,
      changes: { state: { before: before.state, after: state }, ...(moveTo ? { tickets: { movedTo: moveTo } } : {}) },
      plan: { ...plan, state, version: before.version + 1, updatedBy: actor.memberId, updatedAt: at }, ...(moveTo ? { moveTo } : {}) });
  }

  async update(input: unknown, actorInput: Actor): Promise<AreaReceipt> {
    const source = record(input, ["areaId", "expectedVersion", "idempotencyKey", "priority", "targetDate"]);
    const areaId = text(source.areaId, "areaId", 64);
    if (!this.context.areas.some((area) => area.id === areaId)) throw new TaskiError("UNKNOWN_AREA");
    const expectedVersion = source.expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new TaskiError("INVALID_INPUT", "Invalid expectedVersion");
    }
    const changes: AreaPlanChanges = {};
    if ("priority" in source) changes.priority = priority(source.priority);
    if ("targetDate" in source) changes.targetDate = targetDate(source.targetDate);
    const actor = trustedActor(this.context.members, actorInput);
    const idempotencyKey = text(source.idempotencyKey, "idempotencyKey", 128);
    const args = { areaId, expectedVersion, idempotencyKey, ...changes };
    const fingerprint = await this.runtime.hash(canonical({ operation, args, actorId: actor.memberId }));
    const cached = await this.repository.replay(actor.memberId, operation, idempotencyKey, fingerprint);
    if (cached) return cached;
    const before = (await this.repository.plans()).find((plan) => plan.areaId === areaId) ?? unplanned(areaId);
    if (before.state === "deleted") throw new TaskiError("UNKNOWN_AREA");
    if (before.version !== expectedVersion) throw new TaskiError("VERSION_CONFLICT");
    const delta: Record<string, unknown> = {};
    for (const key of ["priority", "targetDate"] as const) {
      if (key in changes && changes[key] !== before[key]) delta[key] = { before: before[key], after: changes[key] };
    }
    if (!Object.keys(delta).length) throw new TaskiError("EMPTY_UPDATE");
    const at = this.runtime.now();
    return this.repository.commit({ operation, idempotencyKey, fingerprint, actor, expectedVersion, changes: delta, at,
      plan: { ...before, ...changes, version: before.version + 1, updatedBy: actor.memberId, updatedAt: at } });
  }
}
