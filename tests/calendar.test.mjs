import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createTestHarness } from "wrangler";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { demoPreset } from "../src/config/presets/demo.ts";
import { localDate } from "../src/domain/summary.ts";
import { addDays, weekRange } from "../src/domain/calendar.ts";

// Fictitious installation in Caracas (UTC-4), so "today" differs from UTC for four hours every night.
const code = "calendar-test-only-code";
const installation = { ...demoPreset, timezone: "America/Caracas", areas: [...demoPreset.areas, { id: "pagos", label: "Pagos" }] };
const server = createTestHarness({ workers: [{ configPath: "./wrangler.jsonc", vars: {
  TASKI_TEAM_ACCESS_CODE: code, TASKI_INSTALLATION_JSON: JSON.stringify(installation),
} }] });
const agent = { authorization: `Bearer ${code}`, "x-taski-member": "alex", "content-type": "application/json" };
let person, base, db;
const send = (path, method = "GET", body, headers = agent) => server.fetch(`/api/v1/${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
const call = async (path, method = "GET", body, headers = agent) => {
  const response = await send(path, method, body, headers);
  const json = await response.json();
  assert(response.ok, `${method} ${path}: ${JSON.stringify(json)}`);
  return json;
};
const today = () => localDate(new Date().toISOString(), "America/Caracas");
const week = () => weekRange(today());
before(async () => {
  base = (await server.listen()).url;
  const worker = server.getWorker();
  await worker.applyD1Migrations("DB");
  db = (await worker.getEnv()).DB;
  const login = await server.fetch("/api/v1/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, memberId: "taylor" }) });
  person = { cookie: login.headers.get("set-cookie").split(";")[0], "content-type": "application/json" };
});
after(() => server.close());

test("tickets carry an optional local due that is validated, audited and cleared with null", async () => {
  const created = await call("tickets", "POST", { title: "Entregar informe", due: `${today()}T18:30`, idempotencyKey: "due-create" });
  assert.deepEqual(created.changed.includes("due"), true);
  const detail = await call(`tickets/${created.key}`);
  assert.equal(detail.ticket.due, `${today()}T18:30`);
  const moved = await call(`tickets/${created.key}`, "PATCH", { expectedVersion: 1, idempotencyKey: "due-move", changes: { due: addDays(today(), 1) } });
  assert.deepEqual(moved.changed, ["due"]);
  const cleared = await call(`tickets/${created.key}`, "PATCH", { expectedVersion: 2, idempotencyKey: "due-clear", changes: { due: null } });
  assert.deepEqual(cleared.changed, ["due"]);
  assert.equal((await call(`tickets/${created.key}?view=full`)).ticket.due, null);
  const history = await call(`activity?ticketKey=${created.key}`);
  assert.deepEqual(history.items.slice(1).map((event) => event.changes.due), [
    { before: `${today()}T18:30`, after: addDays(today(), 1) }, { before: addDays(today(), 1), after: null },
  ]);
  for (const bad of ["2027-02-29", "2026-12-04T24:00", "2026-12-04T09:30:00Z", "4/12/2026"]) {
    const response = await send(`tickets/${created.key}`, "PATCH", { expectedVersion: 3, idempotencyKey: `bad-${bad}`, changes: { due: bad } });
    assert.equal(response.status, 400, bad);
    assert.equal((await response.json()).error.code, "INVALID_INPUT");
  }
  // The column guard rejects malformed values written outside the application.
  await assert.rejects(db.prepare("UPDATE tickets SET due='2026-02-30', version=version+1 WHERE key=?").bind(created.key).run(), /CHECK constraint/);
  await assert.rejects(db.prepare("UPDATE tickets SET due='2026-12-04T24:00', version=version+1 WHERE key=?").bind(created.key).run(), /CHECK constraint/);
  await db.prepare("UPDATE tickets SET due='2028-02-29T07:15', version=version+1 WHERE key=?").bind(created.key).run();
  await db.prepare("UPDATE tickets SET due=NULL, version=version+1 WHERE key=?").bind(created.key).run();
});

test("the calendar uses the installation's today, lists dated work and keeps overdue apart", async () => {
  assert.equal((await server.fetch(`/api/v1/calendar?from=${week().from}&to=${week().to}`)).status, 401);
  const yesterday = addDays(today(), -1);
  const late = await call("tickets", "POST", { title: "Pagar proveedor", areaId: "pagos", due: `${yesterday}T23:30`, idempotencyKey: "cal-late" });
  await call("tickets", "POST", { title: "Revisar contrato", due: today(), idempotencyKey: "cal-today" });
  await call("tickets", "POST", { title: "Llamar a la imprenta", areaId: "web", due: `${today()}T09:00`, idempotencyKey: "cal-today-9" });
  const done = await call("tickets", "POST", { title: "Enviar factura", due: yesterday, idempotencyKey: "cal-done" });
  await call(`tickets/${done.key}`, "PATCH", { expectedVersion: 1, idempotencyKey: "cal-done-status", changes: { status: "done" } }, person);
  await call("tickets", "POST", { title: "Sin fecha", idempotencyKey: "cal-undated" });
  await call("areas/web", "PATCH", { expectedVersion: 0, idempotencyKey: "cal-web-target", targetDate: today() });

  const range = { from: addDays(today(), -3), to: addDays(today(), 3) };
  const response = await send(`calendar?from=${range.from}&to=${range.to}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const calendar = await response.json();
  assert.equal(calendar.today, today());
  assert.equal(calendar.timezone, "America/Caracas");
  assert.deepEqual(calendar.tracks.map((track) => [track.id, track.tone, track.targetDate]), [["general", 0, null], ["web", 1, today()], ["pagos", 2, null]]);
  assert.deepEqual(calendar.items.map((item) => item.kind === "track" ? `${item.date} meta ${item.label}` : `${item.date} ${item.time ?? "día"} ${item.title}`), [
    `${yesterday} día Enviar factura`, `${yesterday} 23:30 Pagar proveedor`,
    `${today()} meta Web`, `${today()} día Revisar contrato`, `${today()} 09:00 Llamar a la imprenta`,
  ]);
  assert.deepEqual(calendar.overdue.map((item) => item.key), [late.key]);
  assert.equal(calendar.overdue[0].areaId, "pagos");
  assert.equal(calendar.truncated, false);
  const ticket = calendar.items.find((item) => item.kind === "ticket" && item.title === "Llamar a la imprenta");
  assert.deepEqual(Object.keys(ticket).sort(), ["areaId", "assigneeId", "date", "due", "highlighted", "key", "kind", "status", "time", "title", "type", "version"]);
  const filtered = await call(`calendar?from=${range.from}&to=${range.to}&areaId=web`);
  assert.deepEqual(filtered.items.map((item) => item.kind === "track" ? "meta" : item.title), ["meta", "Llamar a la imprenta"]);
  assert.deepEqual(filtered.overdue, []);

  for (const [query, codeName] of [[`from=${range.to}&to=${range.from}`, "INVALID_INPUT"], [`from=${today()}&to=${addDays(today(), 92)}`, "INVALID_INPUT"],
    [`from=${today()}`, "INVALID_INPUT"], [`from=${today()}&to=${today()}&areaId=missing`, "UNKNOWN_AREA"], [`from=${today()}&to=${today()}&limit=5`, "INVALID_INPUT"]]) {
    const invalid = await send(`calendar?${query}`);
    assert.equal(invalid.status, 400, query);
    assert.equal((await invalid.json()).error.code, codeName, query);
  }
  assert.equal((await send(`calendar?from=${today()}&to=${today()}`, "POST", {})).status, 405);
});

test("ETag answers 304 until tickets, tracks or the query change", async () => {
  const query = `calendar?from=${week().from}&to=${week().to}`;
  const first = await send(query);
  const etag = first.headers.get("etag");
  assert.match(etag, /^"[0-9a-f]{32}"$/);
  const same = await send(query, "GET", undefined, { ...agent, "if-none-match": etag });
  assert.equal(same.status, 304);
  assert.equal(same.headers.get("etag"), etag);
  assert.equal((await send(query, "GET", undefined, { ...agent, "if-none-match": `W/${etag}, "other"` })).status, 304);
  const other = await send(`calendar?from=${week().from}&to=${week().to}&includeArchived=true`, "GET", undefined, { ...agent, "if-none-match": etag });
  assert.equal(other.status, 200);

  const created = await call("tickets", "POST", { title: "Cambio de etiqueta", due: today(), idempotencyKey: "etag-ticket" });
  const afterTicket = await send(query, "GET", undefined, { ...agent, "if-none-match": etag });
  assert.equal(afterTicket.status, 200);
  const etag2 = afterTicket.headers.get("etag");
  assert.notEqual(etag2, etag);
  assert((await afterTicket.json()).items.some((item) => item.key === created.key));
  await call("areas/general", "PATCH", { expectedVersion: 0, idempotencyKey: "etag-area", targetDate: addDays(today(), 2) });
  const afterTrack = await send(query, "GET", undefined, { ...agent, "if-none-match": etag2 });
  assert.equal(afterTrack.status, 200);
  assert.notEqual(afterTrack.headers.get("etag"), etag2);
});

test("archived tracks leave the calendar unless requested; deleted tracks never return", async () => {
  const range = `from=${addDays(today(), -3)}&to=${addDays(today(), 3)}`;
  const web = (await call("areas")).items.find((item) => item.id === "web");
  await call("areas/web/archive", "POST", { expectedVersion: web.version, idempotencyKey: "cal-archive-web" }, person);
  const hidden = await call(`calendar?${range}`);
  assert(!hidden.tracks.some((track) => track.id === "web"));
  assert(!hidden.items.some((item) => item.areaId === "web"));
  const shown = await call(`calendar?${range}&includeArchived=true`);
  assert.deepEqual(shown.tracks.find((track) => track.id === "web").state, "archived");
  assert.deepEqual(shown.items.filter((item) => item.areaId === "web").map((item) => item.kind), ["track", "ticket"]);
  // An archived track keeps its tone so colors stay stable when it is shown again.
  assert.equal(shown.tracks.find((track) => track.id === "pagos").tone, 2);

  const pagos = (await call("areas")).items.find((item) => item.id === "pagos");
  await call("areas/pagos", "PATCH", { expectedVersion: pagos.version, idempotencyKey: "cal-pagos-target", targetDate: addDays(today(), 1) });
  await call("areas/pagos", "DELETE", { expectedVersion: pagos.version + 1, idempotencyKey: "cal-delete-pagos", moveTo: "general" }, person);
  const afterDelete = await call(`calendar?${range}&includeArchived=true`);
  assert(!afterDelete.tracks.some((track) => track.id === "pagos"));
  assert(!afterDelete.items.some((item) => item.areaId === "pagos"));
  // Its tickets moved with their due dates, and still count as overdue in their new track.
  assert.equal(afterDelete.overdue.find((item) => item.title === "Pagar proveedor").areaId, "general");
  assert.equal((await send(`calendar?${range}&areaId=pagos`)).status, 400);
  const restored = (await call("areas")).items.find((item) => item.id === "web");
  await call("areas/web/restore", "POST", { expectedVersion: restored.version, idempotencyKey: "cal-restore-web" }, person);
});

test("list_tickets reads the calendar by inclusive days, sorted by due, across pages", async () => {
  const from = addDays(today(), 10);
  for (const [n, due] of [[1, `${addDays(from, 2)}T08:00`], [2, from], [3, `${from}T07:00`], [4, addDays(from, 3)], [5, addDays(from, 4)]]) {
    await call("tickets", "POST", { title: `Rango ${n}`, due, idempotencyKey: `range-${n}` });
  }
  const page = await call(`tickets?dueFrom=${from}&dueTo=${addDays(from, 3)}&order=due&limit=2`);
  assert.deepEqual(page.items.map((item) => [item.title, item.due]), [["Rango 2", from], ["Rango 3", `${from}T07:00`]]);
  const next = await call(`tickets?cursor=${page.nextCursor}&limit=2`);
  assert.deepEqual(next.items.map((item) => item.title), ["Rango 1", "Rango 4"]);
  assert.equal(next.nextCursor, null);
  const undated = await call("tickets?query=Sin%20fecha");
  assert(!("due" in undated.items[0]));
  const byNumber = await call(`tickets?dueFrom=${from}&dueTo=${from}`);
  assert.deepEqual(byNumber.items.map((item) => item.title), ["Rango 2", "Rango 3"]);
  for (const query of [`dueFrom=${from}&dueTo=${addDays(from, -1)}`, "dueTo=2027-02-29", "order=soon"]) {
    assert.equal((await send(`tickets?${query}`)).status, 400, query);
  }
});

test("agents create, read, reschedule and remove calendar items over MCP", async () => {
  const client = new Client({ name: "calendar-test", version: "1.0.0" }, { versionNegotiation: { mode: "legacy" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { authorization: `Bearer ${code}`, "x-taski-member": "alex" } },
    fetch: (url, init) => server.fetch(url, init),
  }));
  try {
    const payload = (result) => { assert(!result.isError, JSON.stringify(result)); return result.structuredContent; };
    const { tools } = await client.listTools();
    const create = tools.find((tool) => tool.name === "create_ticket");
    assert.match(create.inputSchema.properties.due.description, /YYYY-MM-DDTHH:MM.*not UTC/);
    const day = addDays(today(), 2);
    const created = payload(await client.callTool({ name: "create_ticket", arguments: { title: "Reunión con proveedor", due: `${day}T15:00`, idempotencyKey: "mcp-due" } }));
    const listed = payload(await client.callTool({ name: "list_tickets", arguments: { dueFrom: day, dueTo: day, order: "due" } }));
    assert.deepEqual(listed.items.map((item) => [item.key, item.due]), [[created.key, `${day}T15:00`]]);
    const moved = payload(await client.callTool({ name: "update_ticket", arguments: { key: created.key, expectedVersion: 1, idempotencyKey: "mcp-move",
      changes: { due: `${addDays(day, 1)}T15:00` } } }));
    assert.deepEqual(moved.changed, ["due"]);
    const summary = payload(await client.callTool({ name: "get_summary", arguments: {} }));
    assert(summary.upcoming.some((item) => item.key === created.key && item.due === `${addDays(day, 1)}T15:00`));
    assert(summary.upcoming.every((item) => item.status !== "done" && item.due.slice(0, 10) >= today() && item.due.slice(0, 10) < addDays(today(), 14)));
    assert(summary.overdue.some((item) => item.title === "Pagar proveedor"));
    assert(summary.overdue.every((item) => item.due.slice(0, 10) < today()));
    const invalid = await client.callTool({ name: "update_ticket", arguments: { key: created.key, expectedVersion: 2, idempotencyKey: "mcp-utc",
      changes: { due: "2026-12-04T15:00:00Z" } } });
    assert(invalid.isError); assert.match(invalid.content[0].text, /INVALID_INPUT/);
    payload(await client.callTool({ name: "update_ticket", arguments: { key: created.key, expectedVersion: 2, idempotencyKey: "mcp-clear", changes: { due: null } } }));
    const after = await call(`calendar?from=${today()}&to=${addDays(today(), 7)}`);
    assert(!after.items.some((item) => item.key === created.key));
  } finally { await client.close(); }
});
