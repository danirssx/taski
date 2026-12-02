import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createTestHarness } from "wrangler";
import { TaskiClient, TaskiClientError } from "../src/client/index.ts";

const code = "client-test-only-code";
const server = createTestHarness({ workers: [{ configPath: "./wrangler.jsonc", vars: { TASKI_TEAM_ACCESS_CODE: code } }] });
let client;
before(async () => {
  const { url } = await server.listen(); await server.getWorker().applyD1Migrations("DB");
  client = new TaskiClient({ baseUrl: url.origin, code, memberId: "alex", fetch: (url, init) => server.fetch(url, init) });
});
after(() => server.close());

test("independent TypeScript client completes project/create/assign/comment/PR/review against real API", async () => {
  const project = await client.getProject();
  assert.equal((await client.getProject(project.configVersion)).notModified, true);
  const created = await client.createTicket({ title: "SDK workflow", assigneeId: "sam", idempotencyKey: "sdk-create" });
  const progress = await client.updateTicket(created.key, { expectedVersion: 1, idempotencyKey: "sdk-progress", changes: { status: "in_review" }, comment: "Ready" });
  const linked = await client.linkPullRequest(created.key, { expectedVersion: progress.version, idempotencyKey: "sdk-pr", url: "https://github.com/example/demo/pull/1" });
  const detail = await client.getTicket(created.key, { view: "full" });
  assert.equal(detail.ticket.assigneeId, "sam"); assert.equal(detail.ticket.version, linked.version);
  assert.equal(detail.comments[0].body, "Ready"); assert.equal(detail.ticket.prUrl, "https://github.com/example/demo/pull/1");
  const listed = await client.listTickets({ view: "work", assigneeId: "sam" }); assert.equal(listed.items[0].type, "task");
  assert((await client.listActivity({ cursor: project.activityCursor })).items.length >= 3);
  assert(!JSON.stringify(client).includes(code));
  await assert.rejects(client.updateTicket(created.key, { expectedVersion: 1, idempotencyKey: "stale", changes: { title: "Stale" } }), (e) => e instanceof TaskiClientError && e.status === 409 && e.code === "VERSION_CONFLICT");
});

test("client preserves unconfirmed writes and does not silently retry", async () => {
  let calls = 0;
  const broken = new TaskiClient({ baseUrl: "https://taski.example", fetch: async () => {
    calls++; return { ok: false, status: 503, json: async () => ({ error: { code: "UNAVAILABLE", message: "Try later" } }) };
  } });
  await assert.rejects(broken.createTicket({ title: "No retry", idempotencyKey: "same-key" }), { code: "UNAVAILABLE", status: 503 });
  assert.equal(calls, 1);
});

test("client creates and renames a track, then lists it", async () => {
  const created = await client.updateArea("viajes", { create: true, expectedVersion: 0, idempotencyKey: "sdk-track", label: "Viajes", priority: 3 });
  assert.deepEqual(created, { areaId: "viajes", version: 1, changed: ["created", "label", "priority"] });
  await client.updateArea("viajes", { expectedVersion: 1, idempotencyKey: "sdk-track-rename", label: "Viajes de equipo" });
  const track = (await client.listAreas()).items.find((item) => item.id === "viajes");
  assert.deepEqual([track.label, track.priority, track.version], ["Viajes de equipo", 3, 2]);
  await assert.rejects(client.updateArea("viajes", { create: true, expectedVersion: 0, idempotencyKey: "sdk-track-again", label: "Otra" }),
    (e) => e instanceof TaskiClientError && e.status === 409 && e.code === "AREA_EXISTS");
});

test("client reads the calendar and revalidates it with the last ETag", async () => {
  const created = await client.createTicket({ title: "Entrega con fecha", due: "2026-12-04T10:00", idempotencyKey: "sdk-due" });
  const first = await client.getCalendar({ from: "2026-11-30", to: "2026-12-06" });
  assert.equal(first.notModified, false);
  assert.match(first.etag, /^"[0-9a-f]{32}"$/);
  assert.deepEqual(first.calendar.items.map((item) => [item.key, item.date, item.time]), [[created.key, "2026-12-04", "10:00"]]);
  const again = await client.getCalendar({ from: "2026-11-30", to: "2026-12-06" }, first.etag);
  assert.deepEqual(again, { notModified: true, etag: first.etag });
  await client.updateTicket(created.key, { expectedVersion: 1, idempotencyKey: "sdk-due-move", changes: { due: "2026-12-05T10:00" } });
  const changed = await client.getCalendar({ from: "2026-11-30", to: "2026-12-06" }, first.etag);
  assert.equal(changed.notModified, false);
  assert.equal(changed.calendar.items[0].date, "2026-12-05");
  const dated = await client.listTickets({ dueFrom: "2026-12-05", dueTo: "2026-12-05", order: "due" });
  assert.deepEqual(dated.items.map((item) => item.due), ["2026-12-05T10:00"]);
  await assert.rejects(client.getCalendar({ from: "2026-12-06", to: "2026-11-30" }), (e) => e instanceof TaskiClientError && e.code === "INVALID_INPUT");
  // Subscription links belong to a person's web session; an agent's code cannot create them.
  await assert.rejects(client.createCalendarFeed("Agente"), (e) => e instanceof TaskiClientError && e.code === "ACCESS_DENIED");
  await assert.rejects(client.listCalendarFeeds(), (e) => e instanceof TaskiClientError && e.status === 403);
});
