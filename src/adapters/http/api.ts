import { record, TaskiError } from "../../domain/ticket.ts";
import { Operations } from "../api/operations.ts";
import type { OperationName } from "../api/operations.ts";
import { TicketService } from "../../application/tickets.ts";
import { AreaPlanService } from "../../application/areas.ts";
import { SummaryService } from "../../application/summary.ts";
import { HorizonService } from "../../application/horizon.ts";
import { CalendarService } from "../../application/calendar.ts";
import { D1CalendarRepository } from "../storage/d1-calendar.ts";
import { D1HorizonRepository } from "../storage/d1-horizon.ts";
import { D1SummaryRepository } from "../storage/d1-summary.ts";
import { D1AreaPlanRepository } from "../storage/d1-area-plans.ts";
import { D1TicketRepository } from "../storage/d1-tickets.ts";
import { TeamAccess } from "../access/team-access.ts";
import type { AccessEnvironment } from "../access/team-access.ts";
import type { InstallationConfig } from "../../config/types.ts";
import { runtime } from "../worker/runtime.ts";
import { errorResponse, jsonBody } from "./body.ts";
import { attachments, uploadLinkToken, uploadThroughLink } from "./attachments.ts";
import { D1Attachments } from "../storage/d1-attachments.ts";
import { feedSettings, feedToken, publicFeed } from "./calendar-feeds.ts";

export async function api(request: Request, env: AccessEnvironment & { ATTACHMENTS?: R2Bucket }, config: InstallationConfig): Promise<Response> {
  try {
    const access = new TeamAccess(env, config);
    const url = new URL(request.url);
    const areas = new AreaPlanService(new D1AreaPlanRepository(env.DB), config, runtime);
    const tickets = new TicketService(new D1TicketRepository(env.DB), config, runtime, () => areas.states());
    // A subscription link carries its own credential: calendar apps cannot sign in or send headers.
    const link = feedToken(url.pathname);
    if (link) {
      const calendar = new CalendarService(new D1CalendarRepository(env.DB), areas, config, runtime);
      return await publicFeed(request, link, env.DB, config, calendar, await access.fingerprint(), () => tickets.repository.initialize(config.project));
    }
    // An MCP upload link is its own credential: the agent sends the bytes with a plain PUT, without the team code.
    const upload = uploadLinkToken(url.pathname);
    if (upload !== undefined) {
      return await uploadThroughLink(request, upload, new D1Attachments(env.DB), env.ATTACHMENTS, await access.fingerprint(),
        async (key) => (await tickets.get(key)).id);
    }
    const actor = await access.authenticate(request, "http");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts[2] === "tickets" && parts[4] === "attachments" && (parts.length === 5 || parts.length === 6)) {
      const ticket = await tickets.get(parts[3]!);
      return await attachments(request, new D1Attachments(env.DB), env.ATTACHMENTS, ticket, parts[5], actor);
    }
    const horizon = new HorizonService(new D1HorizonRepository(env.DB), config, runtime, () => areas.states());
    const calendar = new CalendarService(new D1CalendarRepository(env.DB), areas, config, runtime);
    const operations = new Operations(tickets, config, areas, new SummaryService(new D1SummaryRepository(env.DB), areas, config, runtime, calendar), horizon);
    const query: Record<string, unknown> = {};
    for (const [key, value] of url.searchParams) {
      if (key in query) throw new TaskiError("INVALID_INPUT", "Repeated query parameter");
      query[key] = ["limit", "commentsLimit", "knownVersion"].includes(key) ? Number(value) : key === "assigneeId" && value === "~" ? null
        : key === "open" && value === "true" ? true : value;
    }
    let operation: OperationName | undefined, input: unknown = query, allow = "GET";
    if (parts[2] === "calendar" && parts[3] === "feeds" && (parts.length === 4 || parts.length === 5)) {
      return await feedSettings(request, parts, env.DB, config, actor, await access.fingerprint());
    }
    if (parts.length === 3 && parts[2] === "calendar") {
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { allow } });
      return await calendarResponse(request, calendar, query, () => tickets.repository.initialize(config.project));
    }
    if (parts.length === 3 && parts[2] === "project") operation = request.method === "GET" ? "get_project" : undefined;
    else if (parts.length === 3 && parts[2] === "activity") operation = request.method === "GET" ? "list_activity" : undefined;
    else if (parts.length === 3 && parts[2] === "summary") operation = request.method === "GET" ? "get_summary" : undefined;
    else if (parts.length === 3 && parts[2] === "horizon") {
      allow = "GET, POST";
      if (request.method === "GET") operation = "list_horizon";
      else if (request.method === "POST") { operation = "save_horizon"; input = await jsonBody(request, 1048576); }
    } else if (parts.length === 4 && parts[2] === "horizon") {
      allow = "GET, PATCH, DELETE";
      if (request.method === "GET") { operation = "get_horizon"; input = { ...query, id: parts[3] }; }
      else if (request.method === "PATCH") {
        operation = "save_horizon";
        input = { ...record(await jsonBody(request, 1048576), ["expectedVersion", "idempotencyKey", "title", "status", "areaId", "markdown", "blocks"]), id: parts[3] };
      } else if (request.method === "DELETE") {
        const body = record(await jsonBody(request), ["expectedVersion", "idempotencyKey"]);
        return Response.json(await horizon.delete({ ...body, id: parts[3] }, actor), { headers: { "cache-control": "no-store" } });
      }
    }
    else if (parts.length === 3 && parts[2] === "areas") operation = request.method === "GET" ? "list_areas" : undefined;
    else if (parts.length === 4 && parts[2] === "areas") {
      allow = "PATCH, DELETE";
      if (request.method === "PATCH") {
        operation = "update_area";
        input = { ...record(await jsonBody(request), ["expectedVersion", "idempotencyKey", "priority", "targetDate", "label", "create"]), areaId: parts[3] };
      } else if (request.method === "DELETE") {
        const body = record(await jsonBody(request), ["expectedVersion", "idempotencyKey", "moveTo"]);
        return Response.json(await areas.changeState("delete", { ...body, areaId: parts[3] }, actor), { headers: { "cache-control": "no-store" } });
      }
    } else if (parts.length === 5 && parts[2] === "areas" && (parts[4] === "archive" || parts[4] === "restore")) {
      // Archiving and restoring are web actions of a person, like deleting; they are not MCP tools.
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
      const body = record(await jsonBody(request), ["expectedVersion", "idempotencyKey"]);
      return Response.json(await areas.changeState(parts[4], { ...body, areaId: parts[3] }, actor), { headers: { "cache-control": "no-store" } });
    }
    else if (parts[2] === "tickets" && parts.length === 3) {
      allow = "GET, POST";
      if (request.method === "GET") operation = "list_tickets";
      else if (request.method === "POST") { operation = "create_ticket"; input = await jsonBody(request); }
    } else if (parts[2] === "tickets" && parts.length === 4) {
      allow = "GET, PATCH, DELETE";
      if (request.method === "GET") { operation = "get_ticket"; input = { ...query, key: parts[3] }; }
      else if (request.method === "PATCH") {
        operation = "update_ticket";
        input = { ...record(await jsonBody(request), ["expectedVersion", "idempotencyKey", "changes", "descriptionPatch", "comment"]), key: parts[3] };
      } else if (request.method === "DELETE") {
        const body = record(await jsonBody(request), ["expectedVersion", "idempotencyKey"]);
        const result = await tickets.delete({ ...body, key: parts[3] }, actor);
        return Response.json(result, { headers: { "cache-control": "no-store" } });
      }
    } else if (parts[2] === "tickets" && parts.length === 5 && ["comments", "pull-request"].includes(parts[4]!)) {
      const comments = parts[4] === "comments"; allow = comments ? "POST" : "PUT";
      if (request.method === allow) {
        operation = comments ? "add_comment" : "link_pull_request";
        input = { ...record(await jsonBody(request), ["expectedVersion", "idempotencyKey", comments ? "body" : "url"]), key: parts[3] };
      }
    } else throw new TaskiError("NOT_FOUND");
    if (!operation) return new Response(null, { status: 405, headers: { allow } });
    const result = await operations.execute(operation, input, actor);
    return Response.json(result, { status: operation === "create_ticket" ? 201 : 200, headers: { "cache-control": "no-store" } });
  } catch (error) { return errorResponse(error); }
}

/** The calendar answers 304 while nothing it shows has changed: tickets, tracks, configuration, today and the query. */
async function calendarResponse(request: Request, calendar: CalendarService, input: unknown, initialize: () => Promise<void>): Promise<Response> {
  const query = calendar.query(input);
  await initialize();
  const etag = `"${(await runtime.hash(await calendar.revision(query))).slice(0, 32)}"`;
  const headers = { etag, "cache-control": "no-store" };
  const known = (request.headers.get("if-none-match") ?? "").split(",").map((value) => value.trim().replace(/^W\//, ""));
  if (known.includes(etag)) return new Response(null, { status: 304, headers });
  return Response.json(await calendar.calendar(query), { headers });
}
