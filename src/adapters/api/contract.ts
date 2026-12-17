import { statuses } from "../../domain/ticket.ts";
import type { OperationName } from "./operations.ts";

export const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object" as const, properties, required, additionalProperties: false,
});
const string = { type: "string", minLength: 1 };
const integer = { type: "integer", minimum: 1 };
const nullableString = { type: ["string", "null"] };
const array = (items: unknown) => ({ type: "array", items });
const looseObject = { type: "object" };
const boolean = { type: "boolean" };
const page = { type: "integer", minimum: 1, maximum: 50, default: 20 };
const status = { enum: [...statuses] };
const type = { enum: ["task", "feedback"] };
const day = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const due = { type: ["string", "null"], description: "YYYY-MM-DD (all day) or YYYY-MM-DDTHH:MM, installation local time (timezone), not UTC; null clears" };
const patch = object({ find: { ...string, maxLength: 100000 }, replace: { type: "string", maxLength: 100000 } }, ["find", "replace"]);
const editable = {
  title: { ...string, maxLength: 240, pattern: "\\S" }, description: { type: "string", maxLength: 100000 },
  status, assigneeId: nullableString, areaId: string, type, highlighted: boolean, prUrl: nullableString, due,
};
const actor = object({ memberId: string, name: string, kind: { enum: ["person", "agent"] }, channel: { enum: ["web", "http", "mcp"] },
  client: string, identityAssurance: { const: "self_selected" }, authorizationRef: string },
  ["memberId", "name", "kind", "channel", "client", "identityAssurance"]);
const summaryFields = { key: string, title: string, status, assigneeId: nullableString, highlighted: boolean, version: integer };
const summary = object({ ...summaryFields, due: string, areaId: string, type, prUrl: nullableString, createdBy: string }, Object.keys(summaryFields));
const ticket = object({ ...summary.properties, due: nullableString, id: string, url: string, description: { type: "string" },
  createdAt: string, updatedAt: string }, Object.keys(summaryFields));
const receipt = object({ key: string, url: string, version: integer, changed: array(string), commentId: string }, ["key", "url", "version", "changed"]);
const position = { cursor: string, limit: page };
const mutation = { key: string, expectedVersion: integer, idempotencyKey: { ...string, maxLength: 128 } };
const labels = { type: "object", additionalProperties: string };
const project = object({ id: string, name: string, prefix: string, baseUrl: string, locale: { const: "es" },
  brand: object({ name: string, accentLight: string, accentDark: string }, ["name", "accentLight", "accentDark"]),
  members: array(object({ id: string, name: string, defaultView: { enum: ["work", "feedback"] } }, ["id", "name", "defaultView"])),
  areas: array(object({ id: string, label: string }, ["id", "label"])), defaultAreaId: string,
  statusLabels: labels, typeLabels: labels, policy: object({ agentsCanComplete: boolean }, ["agentsCanComplete"]) },
  ["id", "name", "prefix", "baseUrl", "locale", "brand", "members", "areas", "defaultAreaId", "statusLabels", "typeLabels", "policy"]);

const priority = { enum: [1, 2, 3] };
const targetDate = { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const planVersion = { type: "integer", minimum: 0 };
const count = { type: "integer", minimum: 0 };
const track = object({ id: string, label: string, state: { enum: ["active", "archived"] }, priority, targetDate, version: planVersion, updatedBy: nullableString, updatedAt: nullableString },
  ["id", "label", "state", "priority", "targetDate", "version", "updatedBy", "updatedAt"]);

const horizonStatus = { enum: ["idea", "exploring", "planned", "archived"] };

export const definitions = [
  { name: "get_project", description: "Read project configuration. Send knownVersion to omit unchanged members and labels.",
    inputSchema: object({ knownVersion: integer }),
    outputSchema: object({ configVersion: integer, notModified: boolean, project, activityCursor: string }, ["configVersion", "notModified", "activityCursor"]) },
  { name: "list_tickets", description: "List compact summaries. Cursor retains filters. open=true excludes done; query matches code or title. dueFrom/dueTo (inclusive days) list the calendar; order=due sorts by due. Use work view for UI metadata; fetch detail separately.",
    inputSchema: object({ ...position, status, open: { type: "boolean", const: true }, query: { ...string, maxLength: 100 }, assigneeId: nullableString, areaId: string, type,
      dueFrom: day, dueTo: day, order: { enum: ["recent", "due"] }, view: { enum: ["summary", "work"], default: "summary" } }),
    outputSchema: object({ items: array(object({ ...summary.properties, createdAt: string }, summary.required)),
      nextCursor: nullableString, activityCursor: string, omitted: array(string) }, ["items", "nextCursor", "activityCursor", "omitted"]) },
  { name: "get_ticket", description: "Read a ticket and recent comments together. Full content is never silently truncated; page older comments.",
    inputSchema: object({ key: string, view: { enum: ["summary", "work", "full"], default: "work" },
      commentsLimit: { type: "integer", minimum: 0, maximum: 50 }, commentsCursor: string }, ["key"]),
    outputSchema: object({ ticket, comments: array(object({ id: string, ticketVersion: integer, body: string, actor, createdAt: string },
      ["id", "ticketVersion", "body", "actor", "createdAt"])), nextCommentsCursor: nullableString, omitted: array(string) }, ["ticket", "comments", "nextCommentsCursor", "omitted"]) },
  { name: "create_ticket", description: "Create and optionally assign in one call. Reuse the same idempotencyKey on retries.",
    inputSchema: object({ ...editable, idempotencyKey: mutation.idempotencyKey }, ["title", "idempotencyKey"]), outputSchema: receipt },
  { name: "update_ticket", description: "Put editable fields inside changes. Atomically apply changes/descriptionPatch and add comment. Supply expectedVersion; stale writes fail.",
    inputSchema: { ...object({ ...mutation, changes: object(editable), descriptionPatch: patch, comment: { ...string, maxLength: 20000 } }, Object.keys(mutation)),
      anyOf: [{ required: ["changes"] }, { required: ["descriptionPatch"] }, { required: ["comment"] }] }, outputSchema: receipt },
  { name: "add_comment", description: "Add one comment with version and retry protection. Combine field changes using update_ticket.",
    inputSchema: object({ ...mutation, body: { ...string, maxLength: 20000 } }, [...Object.keys(mutation), "body"]), outputSchema: receipt },
  { name: "list_activity", description: "Read concrete changes since cursor, optionally for one ticket. Expired cursors require resynchronization.",
    inputSchema: object({ ...position, ticketKey: string }),
    outputSchema: object({ items: array(object({ seq: integer, ticketKey: string, ticketVersion: integer, actor, changes: looseObject, createdAt: string },
      ["seq", "ticketKey", "ticketVersion", "actor", "changes", "createdAt"])), nextCursor: string, hasMore: boolean }, ["items", "nextCursor", "hasMore"]) },
  { name: "link_pull_request", description: "Set a manual PR URL; does not query GitHub. Use update_ticket to combine PR and status.",
    inputSchema: object({ ...mutation, url: string }, [...Object.keys(mutation), "url"]), outputSchema: receipt },
  { name: "list_areas", description: "List all tracks (get_project has only configured ones) with priority 1-3 (1 highest), targetDate YYYY-MM-DD or null, and version. Unplanned tracks report priority 2, no date and version 0.",
    inputSchema: object({}), outputSchema: object({ items: array(track) }, ["items"]) },
  { name: "update_area", description: "Set a track's label, priority and/or targetDate (null clears it). Supply expectedVersion from list_areas; reuse idempotencyKey on retries. To create a track send create true, a new lowercase areaId, expectedVersion 0 and label.",
    inputSchema: { ...object({ areaId: string, expectedVersion: planVersion, idempotencyKey: mutation.idempotencyKey, priority, targetDate, label: { ...string, maxLength: 64 }, create: { type: "boolean", const: true } },
      ["areaId", "expectedVersion", "idempotencyKey"]), anyOf: [{ required: ["priority"] }, { required: ["targetDate"] }, { required: ["label"] }] },
    outputSchema: object({ areaId: string, version: integer, changed: array(string) }, ["areaId", "version", "changed"]) },
  { name: "get_summary", description: "Project recap in one call: per track (tasks only) progress, health late|risk|ok|none, days left and next step; totals, open feedback, tasks closed in 7 days, upcoming (due within 14 days) and overdue open tickets. format=text returns only progress-bar text for chat.",
    inputSchema: object({ format: { type: "string", const: "text" } }),
    outputSchema: object({ today: string, timezone: string, text: string, totals: looseObject, feedbackOpen: count,
      closedLast7Days: looseObject, tracks: array(looseObject), archived: array(looseObject), upcoming: array(looseObject), overdue: array(looseObject) }, ["today"]) },
  { name: "list_horizon", description: "List Horizonte docs (future plans, ideas) with excerpt and task counts.",
    inputSchema: object({ status: horizonStatus, areaId: string }), outputSchema: object({ items: array(looseObject) }, ["items"]) },
  { name: "get_horizon", description: "Read a Horizonte doc as markdown (default) or blocks.",
    inputSchema: object({ id: string, format: { enum: ["markdown", "blocks"] } }, ["id"]), outputSchema: object({ doc: looseObject }, ["doc"]) },
  { name: "save_horizon", description: "Create (no id) or update (id, expectedVersion) a Horizonte doc from markdown or blocks; a leading '# Title' sets the title.",
    inputSchema: object({ id: string, expectedVersion: integer, idempotencyKey: mutation.idempotencyKey, title: string,
      status: horizonStatus, areaId: nullableString, markdown: { type: "string" }, blocks: array(looseObject) }, ["idempotencyKey"]),
    outputSchema: object({ id: string, version: integer, changed: array(string) }, ["id", "version", "changed"]) },
] satisfies { name: OperationName; description: string; inputSchema: ReturnType<typeof object> & { anyOf?: unknown[] }; outputSchema: ReturnType<typeof object> }[];

export const serverInstructions = "One project per installation. Reuse configVersion and activity cursors. Lists are summaries; fetch needed detail. Mutations are version checked, audited and idempotent. Agents normally finish in review. Errors are explicit; never claim a failed write was saved. Tickets can carry screenshots: list_attachments and get_attachment show them; create_image_upload attaches one.";

export const deleteTicketDefinition = {
  name: "delete_ticket",
  description: "Remove a task or feedback from active views using a team session. Supply the current version and reuse the same idempotency key on retries.",
  inputSchema: object(mutation, Object.keys(mutation)),
  outputSchema: receipt,
};

export const deleteHorizonDefinition = {
  name: "delete_horizon",
  description: "Remove a Horizonte document using a team session. Supply the current version and reuse the same idempotency key on retries.",
  inputSchema: object({ expectedVersion: integer, idempotencyKey: mutation.idempotencyKey, id: string }, ["id", "expectedVersion", "idempotencyKey"]),
  outputSchema: object({ id: string, version: integer, changed: array(string) }, ["id", "version", "changed"]),
};

const trackChange = (name: string, description: string, extra: Record<string, unknown> = {}, required: string[] = []) => ({
  name, description,
  inputSchema: object({ expectedVersion: planVersion, idempotencyKey: mutation.idempotencyKey, ...extra }, ["expectedVersion", "idempotencyKey", ...required]),
  outputSchema: object({ areaId: string, version: integer, changed: array(string) }, ["areaId", "version", "changed"]),
});
/** Web-session actions on tracks (HTTP only, like delete_ticket). */
export const trackStateDefinitions = [
  trackChange("archive_area", "Archive a track: hidden from the summary and selectors, its tickets stay in it. Not for the default track."),
  trackChange("restore_area", "Restore an archived track."),
  trackChange("delete_area", "Delete a track created by mistake. Every active ticket moves to moveTo (another active track) in the same transaction.", { moveTo: string }, ["moveTo"]),
];

const calendarTicket = object({ kind: { const: "ticket" }, key: string, title: string, status, type, areaId: string, assigneeId: nullableString,
  highlighted: boolean, due: string, date: day, time: nullableString, version: integer },
  ["kind", "key", "title", "status", "type", "areaId", "assigneeId", "highlighted", "due", "date", "time", "version"]);
const calendarTarget = object({ kind: { const: "track" }, areaId: string, label: string, date: day, version: planVersion },
  ["kind", "areaId", "label", "date", "version"]);
/** HTTP read for the web calendar. Agents read the same data with list_tickets (dueFrom/dueTo) and list_areas. */
export const calendarDefinition = {
  name: "get_calendar",
  description: "Tickets with due and track target dates between from and to (inclusive local days, at most 92), plus unfinished tickets due before today. Archived tracks appear only with includeArchived=true. Send If-None-Match with the last ETag to receive 304.",
  inputSchema: object({ from: day, to: day, areaId: string, includeArchived: boolean }, ["from", "to"]),
  outputSchema: object({ today: day, timezone: string, from: day, to: day,
    tracks: array(object({ id: string, label: string, state: { enum: ["active", "archived"] }, tone: { type: "integer", minimum: 0, maximum: 7 },
      targetDate, version: planVersion }, ["id", "label", "state", "tone", "targetDate", "version"])),
    items: array({ oneOf: [calendarTicket, calendarTarget] }), overdue: array(calendarTicket), truncated: boolean },
  ["today", "timezone", "from", "to", "tracks", "items", "overdue", "truncated"]),
};
