import { readFile, writeFile } from "node:fs/promises";
import { calendarDefinition, definitions, deleteHorizonDefinition, deleteTicketDefinition, trackStateDefinitions } from "../src/adapters/api/contract.ts";
import { attachmentContentTypes, maxAttachmentBytes, maxTicketAttachments } from "../src/contracts/attachments.ts";

const components = {};
const httpDefinitions = [...definitions, deleteTicketDefinition, deleteHorizonDefinition, ...trackStateDefinitions, calendarDefinition];
for (const definition of httpDefinitions) {
  components[`${definition.name}Input`] = definition.inputSchema;
  components[`${definition.name}Output`] = definition.outputSchema;
}
const paths = {};
const routes = [
  ["get", "/api/v1/project", "get_project"], ["get", "/api/v1/tickets", "list_tickets"],
  ["get", "/api/v1/tickets/{key}", "get_ticket"], ["post", "/api/v1/tickets", "create_ticket"],
  ["patch", "/api/v1/tickets/{key}", "update_ticket"], ["post", "/api/v1/tickets/{key}/comments", "add_comment"],
  ["delete", "/api/v1/tickets/{key}", "delete_ticket"],
  ["get", "/api/v1/activity", "list_activity"], ["put", "/api/v1/tickets/{key}/pull-request", "link_pull_request"],
  ["get", "/api/v1/horizon", "list_horizon"], ["get", "/api/v1/horizon/{id}", "get_horizon"],
  ["post", "/api/v1/horizon", "save_horizon"], ["patch", "/api/v1/horizon/{id}", "save_horizon"], ["delete", "/api/v1/horizon/{id}", "delete_horizon"],
  ["post", "/api/v1/areas/{areaId}/archive", "archive_area"], ["post", "/api/v1/areas/{areaId}/restore", "restore_area"],
  ["delete", "/api/v1/areas/{areaId}", "delete_area"],
  ["get", "/api/v1/summary", "get_summary"], ["get", "/api/v1/calendar", "get_calendar"], ["get", "/api/v1/areas", "list_areas"], ["patch", "/api/v1/areas/{areaId}", "update_area"],
];
for (const [method, path, name] of routes) {
  const definition = httpDefinitions.find((entry) => entry.name === name);
  const input = structuredClone(definition.inputSchema);
  const parameters = [];
  for (const [, param] of path.matchAll(/\{(\w+)\}/g)) {
    parameters.push({ name: param, in: "path", required: true, schema: input.properties[param] ?? { type: "string", minLength: 1 } });
    delete input.properties[param];
    input.required = input.required.filter((key) => key !== param);
  }
  if (method === "get") for (const [name, schema] of Object.entries(input.properties)) {
    parameters.push({ name, in: "query", required: input.required.includes(name), schema });
  }
  // save_horizon serves both creation (POST, no id/version) and update (PATCH); OpenAPI needs distinct operation IDs.
  if (name === "save_horizon" && method === "post") { delete input.properties.id; delete input.properties.expectedVersion; }
  if (name === "save_horizon" && method === "patch") input.required = [...input.required, "expectedVersion"];
  const entry = { operationId: name === "save_horizon" && method === "patch" ? "update_horizon" : name, description: definition.description, parameters,
    responses: { [method === "post" && name === "create_ticket" ? "201" : "200"]: {
      description: "Confirmed result", content: { "application/json": { schema: { $ref: `#/components/schemas/${name}Output` } } },
    }, default: { description: "Typed error; inspect error.code. 401/403 access, 409 conflict, 429 rate limit, 503 configuration, 500 unconfirmed internal failure.",
      content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } } };
  if (method !== "get") entry.requestBody = { required: true, content: { "application/json": { schema: input } } };
  if (["delete_ticket", "delete_horizon", "archive_area", "restore_area", "delete_area"].includes(name)) entry.security = [{ TeamCookie: [] }];
  paths[path] ??= {}; paths[path][method] = entry;
}
components.Error = { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" } } } } };
const attachmentId = { type: "string", pattern: "^[0-9a-f]{32}$" };
components.Attachment = { type: "object", required: ["id", "name", "contentType", "size", "createdAt", "createdBy", "canRemove"], properties: {
  id: attachmentId, name: { type: "string", maxLength: 180 }, contentType: { enum: attachmentContentTypes },
  size: { type: "integer", minimum: 1, maximum: maxAttachmentBytes }, createdAt: { type: "string", format: "date-time" },
  createdBy: { type: "string" }, canRemove: { type: "boolean" },
} };
const attachmentSchema = { $ref: "#/components/schemas/Attachment" };
const attachmentError = { description: "Typed error; inspect error.code.",
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const ticketKeyParameter = { name: "key", in: "path", required: true, schema: { type: "string" } };
const attachmentParameter = { name: "id", in: "path", required: true, schema: attachmentId };
const imageContent = Object.fromEntries(attachmentContentTypes.map((type) => [type, { schema: { type: "string", format: "binary" } }]));
paths["/api/v1/tickets/{key}/attachments"] = { parameters: [ticketKeyParameter], get: {
  operationId: "list_attachments",
  responses: { 200: { description: "Available images and whether the installation has a storage binding.", content: { "application/json": {
    schema: { type: "object", required: ["enabled", "items"], properties: {
      enabled: { type: "boolean" }, items: { type: "array", maxItems: maxTicketAttachments, items: attachmentSchema },
    } },
  } } }, default: attachmentError },
} };
paths["/api/v1/tickets/{key}/attachments/{id}"] = { parameters: [ticketKeyParameter, attachmentParameter],
  get: { operationId: "download_attachment", responses: { 200: { description: "Private original image.", content: imageContent }, default: attachmentError } },
  put: { operationId: "upload_attachment", description: "Send raw bytes and reuse the same client-chosen ID when retrying the same file.",
    parameters: [{ name: "X-Taski-Filename", in: "header", required: true, schema: { type: "string" }, description: "Original filename encoded with percent encoding." }],
    requestBody: { required: true, description: `Up to ${maxAttachmentBytes} bytes.`, content: imageContent },
    responses: { 200: { description: "Confirmed attachment.", content: { "application/json": { schema: attachmentSchema } } }, default: attachmentError },
  },
  delete: { operationId: "remove_attachment", responses: { 204: { description: "Removed by the uploader." }, default: attachmentError } },
};
const feed = { type: "object", additionalProperties: false, required: ["id", "label", "createdAt", "lastUsedAt"], properties: {
  id: { type: "string" }, label: { type: "string", minLength: 1, maxLength: 60 }, createdAt: { type: "string", format: "date-time" },
  lastUsedAt: { type: ["string", "null"], format: "date-time" },
} };
const json = (schema, description) => ({ description, content: { "application/json": { schema } } });
paths["/api/v1/calendar/feeds"] = {
  get: { operationId: "list_calendar_feeds", security: [{ TeamCookie: [] }], description: "Active subscription links of the signed-in person, without their URLs.",
    responses: { 200: json({ type: "object", required: ["items"], properties: { items: { type: "array", maxItems: 10, items: feed } } }, "Active links"), default: attachmentError } },
  post: { operationId: "create_calendar_feed", security: [{ TeamCookie: [] }],
    description: "Creates a secret ICS/JSON link for this person (at most 10 active). The URL is returned only in this response; only a hash is stored. Rotating the team code revokes every link.",
    requestBody: { required: true, content: { "application/json": { schema: { type: "object", additionalProperties: false, properties: { label: feed.properties.label } } } } },
    responses: { 201: json({ type: "object", required: ["feed", "url", "webcal", "json"], properties: {
      feed, url: { type: "string", format: "uri" }, webcal: { type: "string" }, json: { type: "string", format: "uri" },
    } }, "New link, shown once"), default: attachmentError } },
};
paths["/api/v1/calendar/feeds/{id}"] = { delete: { operationId: "revoke_calendar_feed", security: [{ TeamCookie: [] }],
  parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
  responses: { 200: json({ type: "object", required: ["id", "revoked"], properties: { id: { type: "string" }, revoked: { const: true } } }, "Revoked; repeating it is harmless"), default: attachmentError } } };
paths["/api/v1/calendar/feeds/{token}.ics"] = { get: { operationId: "get_calendar_feed", security: [],
  description: "Public subscription feed: tickets with a due date and track target dates from 7 days before to 60 days after today. Unknown, revoked or stale links answer 404. Supports ETag/If-None-Match.",
  parameters: [{ name: "token", in: "path", required: true, schema: { type: "string", pattern: "^[a-f0-9]{64}$" } }],
  responses: { 200: { description: "iCalendar (RFC 5545)", content: { "text/calendar": { schema: { type: "string" } } } }, 304: { description: "Not modified" }, default: attachmentError } } };
paths["/api/v1/calendar/feeds/{token}.json"] = { get: { operationId: "get_calendar_feed_json", security: [],
  description: "The same feed window as get_calendar JSON.",
  parameters: [{ name: "token", in: "path", required: true, schema: { type: "string", pattern: "^[a-f0-9]{64}$" } }],
  responses: { 200: { description: "Calendar", content: { "application/json": { schema: { $ref: "#/components/schemas/get_calendarOutput" } } } }, 304: { description: "Not modified" }, default: attachmentError } } };
paths["/api/v1/access"] ={ get: { operationId: "get_access_options", security: [], responses: { 200: { description: "Public project/brand names and selectable configured members; no secrets or tickets" } } } };
paths["/api/v1/session"] = {};
for (const [method, operationId] of [["post", "create_session"], ["get", "get_session"], ["put", "change_member"], ["delete", "logout"]]) {
  const operation = { operationId, security: method === "post" ? [] : [{ TeamCookie: [] }], responses: { [method === "delete" ? "204" : "200"]: { description: method === "delete" ? "Session revoked; cookie cleared" : "Selected member and self_selected assurance; session cookie for POST/PUT" } } };
  if (["post", "put"].includes(method)) operation.requestBody = { required: true, content: { "application/json": { schema: {
    type: "object", additionalProperties: false, properties: { memberId: { type: "string" }, ...(method === "post" ? { code: { type: "string", minLength: 1, maxLength: 256 } } : {}) },
    required: method === "post" ? ["memberId", "code"] : ["memberId"],
  } } } };
  paths["/api/v1/session"][method] = operation;
}
const document = { openapi: "3.1.0", info: { title: "Taski API", version: "0.1.0", description: "Local implemented contract; see docs/api.md and docs/access.md. No production deployment is implied. assigneeId=~ in GET means unassigned." },
  servers: [{ url: "http://127.0.0.1:8787" }], security: [{ TeamBearer: [], MemberHeader: [] }, { TeamCookie: [] }], paths,
  components: { schemas: components, securitySchemes: {
    TeamBearer: { type: "http", scheme: "bearer", description: "Installation's shared code; never embed in URL/tool args" },
    MemberHeader: { type: "apiKey", in: "header", name: "X-Taski-Member" }, TeamCookie: { type: "apiKey", in: "cookie", name: "taski_session" },
  } } };
const target = new URL("../docs/api/openapi.json", import.meta.url);
const serialized = JSON.stringify(document, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (await readFile(target, "utf8") !== serialized) throw new Error("API schema changed; run npm run api:generate and review the diff");
  console.log("OK: OpenAPI matches the operation contracts, attachments and access routes.");
} else { await writeFile(target, serialized); console.log("Generated docs/api/openapi.json"); }
