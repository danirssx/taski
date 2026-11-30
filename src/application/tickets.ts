import { TaskiError, canonical, integer, record, statuses, text } from "../domain/ticket.ts";
import type { Activity, Actor, Comment, Receipt, Ticket, TicketChanges, TicketDraft, TicketSummary } from "../domain/ticket.ts";
import { trustedActor } from "./actor.ts";

export interface ProjectContext {
  readonly project: { readonly id: string; readonly prefix: string; readonly baseUrl: string };
  readonly members: readonly { readonly id: string; readonly name: string }[];
  readonly areas: readonly { readonly id: string }[];
  readonly defaultAreaId: string;
  readonly policy: { readonly agentsCanComplete: boolean };
}
export interface Runtime { id(): string; now(): string; hash(value: string): Promise<string> }
/** Server-verified evidence that the ticket's GitHub PR is merged; recorded with the completing mutation. */
export interface MergedPullRequest {
  /** Short audit reference for the actor snapshot, e.g. `github-pr:owner/repo#12` (at most 128 characters). */
  readonly reference: string;
  readonly evidence: {
    readonly kind: "github_merged_pr"; readonly prUrl: string; readonly repository: string; readonly number: number;
    readonly baseBranch: string; readonly mergeCommitSha: string; readonly mergedAt: string; readonly mergedBy: string;
  };
}
/**
 * Server-side port that lets an agent complete a ticket whose linked PR is merged. Implementations fail closed:
 * any doubt (no PR, not merged, repository or base branch outside the configured list, GitHub unavailable)
 * rejects with REVIEW_REQUIRED and a message saying why. Absent when the installation has not configured it.
 */
export interface MergedPullRequestVerifier { verify(prUrl: string | null): Promise<MergedPullRequest> }
export interface ListQuery {
  limit: number; afterNumber: number; afterCreatedAt?: string; order?: "recent";
  status?: string; assigneeId?: string | null; areaId?: string; type?: string;
  /** Excludes finished tickets; combine with type to list open feedback. */
  open?: true;
  /** Case-insensitive (ASCII) substring of the code or title, across every page. */
  query?: string;
}
export interface Mutation {
  create: boolean; operation: string; idempotencyKey: string; fingerprint: string;
  deleted?: true;
  actor: Actor; ticket: TicketDraft; expectedVersion: number | null;
  changes: Record<string, unknown>; comment: { id: string; body: string } | null; at: string;
}
export interface TicketRepository {
  initialize(project: ProjectContext["project"]): Promise<void>;
  get(reference: string): Promise<Ticket | null>;
  list(query: ListQuery): Promise<TicketSummary[]>;
  replay(actorId: string, operation: string, key: string, fingerprint: string): Promise<Receipt | null>;
  commit(mutation: Mutation): Promise<Receipt>;
  comments(ticketId: string, beforeVersion: number, limit: number): Promise<Comment[]>;
  activity(after: number, limit: number, ticketId?: string): Promise<Activity[]>;
  position(): Promise<{ epoch: string; sequence: number }>;
}

const editable = ["title", "description", "status", "assigneeId", "areaId", "type", "highlighted", "prUrl"] as const;

export class TicketService {
  readonly repository: TicketRepository;
  readonly context: ProjectContext;
  readonly runtime: Runtime;
  /** Track states (archived/deleted) when the installation tracks them; absent in plain ticket tests. */
  readonly trackStates: (() => Promise<ReadonlyMap<string, string>>) | undefined;
  /** Merged-PR completion rule configured on the server; absent means agents complete only through policy or grants. */
  readonly mergedPullRequests: MergedPullRequestVerifier | undefined;
  constructor(repository: TicketRepository, context: ProjectContext, runtime: Runtime, trackStates?: () => Promise<ReadonlyMap<string, string>>,
    mergedPullRequests?: MergedPullRequestVerifier) {
    this.repository = repository; this.context = context; this.runtime = runtime; this.trackStates = trackStates;
    this.mergedPullRequests = mergedPullRequests;
  }

  /** New work never goes to an archived or deleted track; tickets already there keep their area. */
  private async activeArea(areaId: string | undefined): Promise<void> {
    if (areaId === undefined || !this.trackStates) return;
    const state = (await this.trackStates()).get(areaId);
    if (state === "deleted") throw new TaskiError("UNKNOWN_AREA");
    if (state === "archived") throw new TaskiError("AREA_ARCHIVED", "This track is archived; restore it or choose another track");
  }

  private actor(actor: Actor): Actor {
    return trustedActor(this.context.members, actor);
  }

  private changes(input: unknown): TicketChanges {
    const source = record(input, editable);
    const changes: TicketChanges = {};
    if ("title" in source) changes.title = text(source.title, "title").trim();
    if ("description" in source) changes.description = text(source.description, "description", 100000, true);
    if ("status" in source) {
      if (!(statuses as readonly unknown[]).includes(source.status)) throw new TaskiError("INVALID_INPUT", "Invalid status");
      changes.status = source.status as Ticket["status"];
    }
    if ("assigneeId" in source) {
      if (source.assigneeId !== null && !this.context.members.some((m) => m.id === source.assigneeId)) throw new TaskiError("UNKNOWN_MEMBER");
      changes.assigneeId = source.assigneeId as string | null;
    }
    if ("areaId" in source) {
      if (!this.context.areas.some((a) => a.id === source.areaId)) throw new TaskiError("UNKNOWN_AREA");
      changes.areaId = source.areaId as string;
    }
    if ("type" in source) {
      if (source.type !== "task" && source.type !== "feedback") throw new TaskiError("INVALID_INPUT", "Invalid type");
      changes.type = source.type;
    }
    if ("highlighted" in source) {
      if (typeof source.highlighted !== "boolean") throw new TaskiError("INVALID_INPUT", "Invalid highlighted");
      changes.highlighted = source.highlighted;
    }
    if ("prUrl" in source) {
      changes.prUrl = null;
      if (source.prUrl !== null) {
        const value = text(source.prUrl, "prUrl", 1000).trim();
        const match = /^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(\/[^\s?#\\]*)?$/i.exec(value);
        if (!match || (match[2] && (+match[2] < 1 || +match[2] > 65535))) {
          throw new TaskiError("INVALID_INPUT", "Invalid HTTPS PR URL");
        }
        const port = match[2] ? Number(match[2]) : 443;
        changes.prUrl = `https://${match[1]!.toLowerCase()}${port === 443 ? "" : `:${port}`}${match[3] ?? ""}`;
      }
    }
    return changes;
  }

  /** Returns "merged_pr" when only a server-verified merged PR can still authorize an agent's completion. */
  private completion(status: string, actor: Actor, key?: string): "allowed" | "merged_pr" {
    if (status !== "done" || actor.kind !== "agent" || this.context.policy.agentsCanComplete
        || (key && actor.completionFor?.includes(key))) return "allowed";
    if (key && this.mergedPullRequests) return "merged_pr";
    throw new TaskiError("REVIEW_REQUIRED");
  }

  private async request(operation: string, args: Record<string, unknown>, actorInput: Actor) {
    const actor = this.actor(actorInput);
    const idempotencyKey = text(args.idempotencyKey, "idempotencyKey", 128);
    // Presentation names, client versions and policy grants are not request parameters.
    const fingerprint = await this.runtime.hash(canonical({ operation, args, actorId: actor.memberId }));
    await this.repository.initialize(this.context.project);
    const cached = await this.repository.replay(actor.memberId, operation, idempotencyKey, fingerprint);
    return { actor, idempotencyKey, fingerprint, cached };
  }

  async get(reference: string): Promise<Ticket> {
    text(reference, "ticket reference", 200);
    await this.repository.initialize(this.context.project);
    const ticket = await this.repository.get(reference);
    if (!ticket) throw new TaskiError("NOT_FOUND");
    return ticket;
  }

  async list(query: ListQuery): Promise<TicketSummary[]> {
    // One extra internal row detects a continuation; public adapters cap pages at 50.
    integer(query.limit, "limit", 51);
    if (!Number.isSafeInteger(query.afterNumber) || query.afterNumber < 0) throw new TaskiError("INVALID_INPUT", "Invalid position");
    const { limit: _limit, afterNumber, afterCreatedAt, order, open, query: search, ...filters } = query;
    if (search !== undefined && (typeof search !== "string" || !search.trim() || search.length > 100)) {
      throw new TaskiError("INVALID_INPUT", "Invalid query: expected 1–100 characters");
    }
    if (open !== undefined && open !== true) throw new TaskiError("INVALID_INPUT", "Invalid open filter: use true or omit it");
    if (open && filters.status === "done") throw new TaskiError("INVALID_INPUT", "The open filter excludes done tickets");
    if (order !== undefined && order !== "recent") throw new TaskiError("INVALID_INPUT", "Invalid list order");
    if ((order === "recent" && afterNumber > 0) !== (afterCreatedAt !== undefined)
        || (afterCreatedAt !== undefined && !Number.isFinite(Date.parse(afterCreatedAt)))) {
      throw new TaskiError("INVALID_CURSOR", "Invalid position for the selected list order");
    }
    this.changes(filters);
    await this.repository.initialize(this.context.project);
    return this.repository.list(query);
  }

  async create(input: unknown, actorInput: Actor): Promise<Receipt> {
    const source = record(input, [...editable, "idempotencyKey"]);
    const changes = this.changes(Object.fromEntries(Object.entries(source).filter(([key]) => key !== "idempotencyKey")));
    if (!changes.title) throw new TaskiError("INVALID_INPUT", "Title is required");
    const args = { ...changes, idempotencyKey: source.idempotencyKey };
    const request = await this.request("create_ticket", args, actorInput);
    if (request.cached) return request.cached;
    const at = this.runtime.now();
    const ticket: TicketDraft = { id: this.runtime.id(), prefix: this.context.project.prefix, baseUrl: this.context.project.baseUrl,
      title: changes.title, description: "", status: "todo", assigneeId: null, areaId: this.context.defaultAreaId,
      type: "task", highlighted: false, prUrl: null, ...changes, version: 1, createdBy: request.actor.memberId, createdAt: at, updatedAt: at };
    this.completion(ticket.status, request.actor);
    await this.activeArea(changes.areaId);
    const delta = Object.fromEntries(editable.map((key) => [key, { before: null, after: ticket[key] }]));
    return this.repository.commit({ ...request, create: true, operation: "create_ticket", ticket,
      expectedVersion: null, changes: delta, comment: null, at });
  }

  async update(input: unknown, actorInput: Actor, operation = "update_ticket"): Promise<Receipt> {
    const source = record(input, ["key", "expectedVersion", "idempotencyKey", "changes", "descriptionPatch", "comment"]);
    const key = text(source.key, "key", 200);
    const expectedVersion = integer(source.expectedVersion, "expectedVersion");
    const changes = this.changes(source.changes ?? {});
    let patch: { find: string; replace: string } | undefined;
    if (source.descriptionPatch !== undefined) {
      const p = record(source.descriptionPatch, ["find", "replace"]);
      patch = { find: text(p.find, "patch.find", 100000), replace: text(p.replace, "patch.replace", 100000, true) };
      if ("description" in changes) throw new TaskiError("PATCH_CONFLICT");
    }
    const comment = source.comment === undefined ? null : text(source.comment, "comment", 20000);
    const args: Record<string, unknown> = { key, expectedVersion, idempotencyKey: source.idempotencyKey, changes };
    if (patch) args.descriptionPatch = patch;
    if (comment) args.comment = comment;
    const request = await this.request(operation, args, actorInput);
    if (request.cached) return request.cached;
    const before = await this.get(key);
    if (before.version !== expectedVersion) throw new TaskiError("VERSION_CONFLICT");
    if (patch) {
      if (before.description.split(patch.find).length !== 2) throw new TaskiError("PATCH_CONFLICT");
      changes.description = before.description.replace(patch.find, patch.replace);
      text(changes.description, "description", 100000, true);
    }
    const needsMergedPr = changes.status !== undefined && this.completion(changes.status, request.actor, before.key) === "merged_pr";
    if (changes.areaId !== before.areaId) await this.activeArea(changes.areaId);
    const delta: Record<string, unknown> = {};
    for (const key of editable) if (key in changes && before[key] !== changes[key]) delta[key] = { before: before[key], after: changes[key] };
    if (patch && "description" in delta) delta.description = { patch };
    const commentEntry = comment ? { id: this.runtime.id(), body: comment } : null;
    if (commentEntry) delta.commentAdded = commentEntry;
    if (!Object.keys(delta).length) throw new TaskiError("EMPTY_UPDATE");
    let actor = request.actor;
    if (needsMergedPr) {
      // Verified last, after every local check, and before anything is written: a rejection saves nothing.
      const merged = await this.mergedPullRequests!.verify("prUrl" in changes ? changes.prUrl ?? null : before.prUrl);
      actor = { ...actor, authorizationRef: text(merged.reference, "authorizationRef", 128) };
      delta.completionAuthorization = merged.evidence;
    }
    const at = this.runtime.now();
    return this.repository.commit({ ...request, actor, create: false, operation, expectedVersion,
      ticket: { ...before, ...changes, version: before.version + 1, updatedAt: at }, changes: delta, comment: commentEntry, at });
  }

  async addComment(input: unknown, actor: Actor): Promise<Receipt> {
    const args = record(input, ["key", "expectedVersion", "idempotencyKey", "body"]);
    return this.update({ key: args.key, expectedVersion: args.expectedVersion, idempotencyKey: args.idempotencyKey, comment: args.body }, actor, "add_comment");
  }
  async delete(input: unknown, actor: Actor): Promise<Receipt> {
    if (actor.kind !== "person") throw new TaskiError("ACCESS_DENIED");
    const source = record(input, ["key", "expectedVersion", "idempotencyKey"]);
    const key = text(source.key, "key", 200);
    const expectedVersion = integer(source.expectedVersion, "expectedVersion");
    const operation = "delete_ticket";
    const request = await this.request(operation, { key, expectedVersion, idempotencyKey: source.idempotencyKey }, actor);
    if (request.cached) return request.cached;
    const before = await this.get(key);
    if (before.version !== expectedVersion) throw new TaskiError("VERSION_CONFLICT");
    const at = this.runtime.now();
    return this.repository.commit({ ...request, create: false, deleted: true, operation, expectedVersion,
      ticket: { ...before, version: before.version + 1, updatedAt: at }, changes: { deleted: { before: false, after: true } }, comment: null, at });
  }

  async linkPullRequest(input: unknown, actor: Actor): Promise<Receipt> {
    const args = record(input, ["key", "expectedVersion", "idempotencyKey", "url"]);
    return this.update({ key: args.key, expectedVersion: args.expectedVersion, idempotencyKey: args.idempotencyKey, changes: { prUrl: args.url } }, actor, "link_pull_request");
  }
}
