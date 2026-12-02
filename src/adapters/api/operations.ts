import { TaskiError, canonical, integer, record, text } from "../../domain/ticket.ts";
import type { Actor, Ticket, TicketSummary } from "../../domain/ticket.ts";
import type { InstallationConfig } from "../../config/types.ts";
import type { ListQuery, TicketService } from "../../application/tickets.ts";
import type { AreaPlanService } from "../../application/areas.ts";
import type { SummaryService } from "../../application/summary.ts";
import type { HorizonService } from "../../application/horizon.ts";
import { blocksToMarkdown } from "../../domain/horizon.ts";

export const operationNames = ["get_project", "list_tickets", "get_ticket", "create_ticket", "update_ticket", "add_comment", "list_activity", "link_pull_request", "list_areas", "update_area", "get_summary", "list_horizon", "get_horizon", "save_horizon"] as const;
export type OperationName = typeof operationNames[number];

function encode(value: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decode(value: unknown, kind: string): Record<string, unknown> {
  try {
    const raw = text(value, "cursor", 4096);
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error();
    const json = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
    const parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0))));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.kind !== kind) throw new Error();
    return parsed as Record<string, unknown>;
  } catch { throw new TaskiError("INVALID_CURSOR", "Invalid cursor; start a fresh query"); }
}
function nonnegative(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new TaskiError("INVALID_CURSOR");
  return value;
}
const listFields = ["status", "open", "query", "assigneeId", "areaId", "type", "dueFrom", "dueTo", "view", "order"] as const;
function checkEpoch(cursor: Record<string, unknown>, epoch: string): void {
  if (cursor.epoch !== epoch) throw new TaskiError("CURSOR_EXPIRED", "Resynchronize project, ticket pages and activity from a fresh cursor");
}
/** `due` appears only on dated tickets, so undated lists cost nothing extra. */
function summary(t: TicketSummary) {
  return { key: t.key, title: t.title, status: t.status, assigneeId: t.assigneeId, highlighted: t.highlighted, version: t.version, ...(t.due ? { due: t.due } : {}) };
}
function full(t: Ticket) {
  return { id: t.id, key: t.key, url: t.url, title: t.title, description: t.description, status: t.status,
    assigneeId: t.assigneeId, areaId: t.areaId, type: t.type, highlighted: t.highlighted, prUrl: t.prUrl, due: t.due,
    version: t.version, createdBy: t.createdBy, createdAt: t.createdAt, updatedAt: t.updatedAt };
}

export class Operations {
  readonly service: TicketService;
  readonly config: InstallationConfig;
  readonly areas: AreaPlanService | undefined;
  readonly recap: SummaryService | undefined;
  readonly horizon: HorizonService | undefined;
  constructor(service: TicketService, config: InstallationConfig, areas?: AreaPlanService, recap?: SummaryService, horizon?: HorizonService) {
    this.service = service; this.config = config; this.areas = areas; this.recap = recap; this.horizon = horizon;
  }
  async execute(name: OperationName, input: unknown, actor: Actor): Promise<Record<string, unknown>> {
    switch (name) {
      case "get_project": return this.project(input);
      case "list_tickets": return this.list(input);
      case "get_ticket": return this.get(input);
      case "list_activity": return this.activity(input);
      case "create_ticket": return { ...await this.service.create(input, actor) };
      case "update_ticket": return { ...await this.service.update(input, actor) };
      case "add_comment": return { ...await this.service.addComment(input, actor) };
      case "link_pull_request": return { ...await this.service.linkPullRequest(input, actor) };
      case "list_areas": return this.listAreas(input);
      case "update_area": return { ...await this.trackPlans().update(input, actor) };
      case "get_summary": return this.summary(input);
      case "list_horizon": return { items: await this.documents().list(input) };
      case "get_horizon": return this.horizonDoc(input);
      case "save_horizon": return { ...await this.documents().save(input, actor) };
      default: throw new TaskiError("NOT_FOUND");
    }
  }
  private trackPlans(): AreaPlanService {
    if (!this.areas) throw new TaskiError("NOT_FOUND");
    return this.areas;
  }
  private documents(): HorizonService {
    if (!this.horizon) throw new TaskiError("NOT_FOUND");
    return this.horizon;
  }
  /** Markdown by default (compact for agents); the web asks for blocks to edit them. */
  async horizonDoc(input: unknown) {
    const args = record(input, ["id", "format"]);
    if (args.format !== undefined && args.format !== "markdown" && args.format !== "blocks") throw new TaskiError("INVALID_INPUT", "Invalid format: use markdown or blocks");
    const { blocks, ...doc } = await this.documents().get(args.id);
    return { doc: args.format === "blocks" ? { ...doc, blocks } : { ...doc, markdown: blocksToMarkdown(doc.title, blocks) } };
  }
  async summary(input: unknown) {
    const args = record(input, ["format"]);
    if (args.format !== undefined && args.format !== "text") throw new TaskiError("INVALID_INPUT", "Invalid format: use text or omit it");
    if (!this.recap) throw new TaskiError("NOT_FOUND");
    await this.service.repository.initialize(this.config.project);
    const result = await this.recap.summary();
    if (args.format === "text") return { today: result.today, text: result.text };
    const { text: _text, ...structured } = result;
    return structured;
  }
  async listAreas(input: unknown) {
    record(input, []);
    const items = await this.trackPlans().list();
    return { items: items.map(({ areaId, label, state, priority, targetDate, version, updatedBy, updatedAt }) =>
      ({ id: areaId, label, state, priority, targetDate, version, updatedBy, updatedAt })) };
  }
  private async position() {
    await this.service.repository.initialize(this.config.project);
    return this.service.repository.position();
  }
  async project(input: unknown) {
    const args = record(input, ["knownVersion"]);
    if (args.knownVersion !== undefined) integer(args.knownVersion, "knownVersion");
    const position = await this.position();
    const result: Record<string, unknown> = { configVersion: this.config.configVersion,
      notModified: args.knownVersion === this.config.configVersion,
      activityCursor: encode({ kind: "activity", epoch: position.epoch, after: position.sequence }) };
    if (!result.notModified) result.project = { ...this.config.project, locale: this.config.locale, brand: this.config.brand,
      members: this.config.members, areas: this.config.areas, defaultAreaId: this.config.defaultAreaId,
      statusLabels: this.config.statusLabels, typeLabels: this.config.typeLabels, policy: this.config.policy };
    return result;
  }
  async list(input: unknown) {
    const args = record(input, ["limit", "cursor", ...listFields]);
    const limit = args.limit === undefined ? 20 : integer(args.limit, "limit", 50);
    const position = await this.position();
    let afterNumber = 0;
    let afterCreatedAt: string | undefined;
    let afterDue: string | undefined;
    let filters = Object.fromEntries(Object.entries(args).filter(([key]) => !["limit", "cursor"].includes(key)));
    if (args.cursor !== undefined) {
      const cursor = decode(args.cursor, "tickets"); checkEpoch(cursor, position.epoch);
      if (cursor.revision !== position.sequence) throw new TaskiError("INVALID_CURSOR", "List changed; start a fresh query");
      afterNumber = nonnegative(cursor.afterNumber);
      if (cursor.afterCreatedAt !== undefined) {
        if (typeof cursor.afterCreatedAt !== "string" || cursor.afterCreatedAt.length > 30) throw new TaskiError("INVALID_CURSOR");
        afterCreatedAt = cursor.afterCreatedAt;
      }
      if (cursor.afterDue !== undefined) {
        if (typeof cursor.afterDue !== "string" || cursor.afterDue.length > 16) throw new TaskiError("INVALID_CURSOR");
        afterDue = cursor.afterDue;
      }
      const saved = record(cursor.filters, listFields);
      for (const [key, value] of Object.entries(filters)) if (!(key in saved) || canonical(value) !== canonical(saved[key])) throw new TaskiError("INVALID_CURSOR");
      filters = saved;
    }
    const view = filters.view ?? "summary";
    if (!["summary", "work"].includes(view as string)) throw new TaskiError("INVALID_INPUT", "Invalid list view");
    const { view: _view, ...queryFilters } = filters;
    const query = { ...queryFilters, limit: limit + 1, afterNumber, ...(afterCreatedAt === undefined ? {} : { afterCreatedAt }),
      ...(afterDue === undefined ? {} : { afterDue }) };
    const all = await this.service.list(query as ListQuery);
    const end = await this.position();
    if (end.sequence !== position.sequence) throw new TaskiError("INVALID_CURSOR", "List changed; retry the query");
    const rows = all.slice(0, limit);
    const recent = filters.order === "recent";
    const byDue = filters.order === "due";
    const last = rows.at(-1);
    return { items: rows.map((t) => view === "summary" ? summary(t) : { ...summary(t), areaId: t.areaId, type: t.type, prUrl: t.prUrl, createdBy: t.createdBy,
      ...(recent ? { createdAt: t.createdAt } : {}) }),
      nextCursor: all.length > limit && last ? encode({ kind: "tickets", epoch: position.epoch, revision: position.sequence,
        afterNumber: last.number, ...(recent ? { afterCreatedAt: last.createdAt } : {}), ...(byDue ? { afterDue: last.due } : {}), filters }) : null,
      activityCursor: encode({ kind: "activity", epoch: position.epoch, after: position.sequence }),
      omitted: view === "summary" ? ["description", "comments", "history", "areaId", "type", "prUrl", "createdBy"] : ["description", "comments", "history"] };
  }
  async get(input: unknown) {
    const args = record(input, ["key", "view", "commentsLimit", "commentsCursor"]);
    const view = args.view ?? "work";
    if (!["summary", "work", "full"].includes(view as string)) throw new TaskiError("INVALID_INPUT", "Invalid ticket view");
    let limit = args.commentsLimit ?? (view === "summary" ? 0 : 5);
    if (limit !== 0) limit = integer(limit, "commentsLimit", 50);
    const t = await this.service.get(text(args.key, "key", 200));
    const position = await this.position(); let before = t.version + 1;
    if (args.commentsCursor !== undefined) {
      const cursor = decode(args.commentsCursor, "comments"); checkEpoch(cursor, position.epoch);
      if (cursor.ticketId !== t.id || cursor.version !== t.version) throw new TaskiError("INVALID_CURSOR", "Ticket changed; read recent comments again");
      before = nonnegative(cursor.before);
      if (before > t.version + 1) throw new TaskiError("INVALID_CURSOR");
    }
    const all = limit === 0 ? [] : await this.service.repository.comments(t.id, before, (limit as number) + 1);
    const comments = all.slice(0, limit as number);
    const ticket = view === "summary" ? { ...summary(t), due: t.due } : view === "work"
      ? { ...summary(t), url: t.url, description: t.description, areaId: t.areaId, type: t.type, prUrl: t.prUrl, due: t.due, createdBy: t.createdBy } : full(t);
    return { ticket, comments: comments.slice().reverse().map(({ ticketId: _id, ...c }) => c),
      nextCommentsCursor: all.length > (limit as number) ? encode({ kind: "comments", epoch: position.epoch, ticketId: t.id,
        version: t.version, before: comments.at(-1)!.ticketVersion }) : null,
      omitted: ["history", ...(view === "summary" ? ["url", "description", "areaId", "type", "prUrl", "createdBy"] : []),
        ...(view !== "full" ? ["id", "createdAt", "updatedAt"] : []),
        ...(limit === 0 ? ["comments"] : all.length > (limit as number) ? ["olderComments"] : [])] };
  }
  async activity(input: unknown) {
    const args = record(input, ["cursor", "limit", "ticketKey"]);
    const limit = args.limit === undefined ? 20 : integer(args.limit, "limit", 50);
    const position = await this.position(); let after = 0; let ticketKey = args.ticketKey;
    if (args.cursor !== undefined) {
      const cursor = decode(args.cursor, "activity"); checkEpoch(cursor, position.epoch);
      after = nonnegative(cursor.after);
      if (after > position.sequence) throw new TaskiError("INVALID_CURSOR");
      if (ticketKey !== undefined && cursor.ticketKey !== undefined && cursor.ticketKey !== ticketKey) throw new TaskiError("INVALID_CURSOR");
      ticketKey ??= cursor.ticketKey;
    }
    const ticketId = ticketKey === undefined ? undefined : (await this.service.get(text(ticketKey, "ticketKey", 200))).id;
    const all = await this.service.repository.activity(after, limit + 1, ticketId);
    const items = all.slice(0, limit);
    return { items: items.map(({ ticketId: _id, ...event }) => event), hasMore: all.length > limit,
      nextCursor: encode({ kind: "activity", epoch: position.epoch, after: items.at(-1)?.seq ?? position.sequence,
        ...(ticketKey === undefined ? {} : { ticketKey }) }) };
  }
}
