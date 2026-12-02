import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createTestHarness } from "wrangler";
import { demoPreset } from "../src/config/presets/demo.ts";
import { localDate } from "../src/domain/summary.ts";
import { addDays } from "../src/domain/calendar.ts";
import { zonedInstant } from "../src/adapters/http/ics.ts";

// Fictitious installation in Caracas; every value here is test data.
const code = "calendar-feeds-test-only-code";
const installation = { ...demoPreset, timezone: "America/Caracas", areas: [...demoPreset.areas, { id: "pagos", label: "Pagos" }] };
const server = createTestHarness({ workers: [{ configPath: "./wrangler.jsonc", vars: {
  TASKI_TEAM_ACCESS_CODE: code, TASKI_INSTALLATION_JSON: JSON.stringify(installation),
} }] });
const agent = { authorization: `Bearer ${code}`, "x-taski-member": "alex", "content-type": "application/json" };
let person, other, db;
const send = (path, method = "GET", body, headers = agent) => server.fetch(`/api/v1/${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
const call = async (path, method = "GET", body, headers = agent) => {
  const response = await send(path, method, body, headers);
  const json = await response.json();
  assert(response.ok, `${method} ${path}: ${JSON.stringify(json)}`);
  return json;
};
const today = () => localDate(new Date().toISOString(), "America/Caracas");
const feedPath = (url) => new URL(url).pathname;
const unfold = (ics) => ics.replace(/\r\n /g, "").split("\r\n");
async function login(memberId) {
  const response = await server.fetch("/api/v1/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, memberId }) });
  return { cookie: response.headers.get("set-cookie").split(";")[0], "content-type": "application/json" };
}
before(async () => {
  await server.listen();
  const worker = server.getWorker();
  await worker.applyD1Migrations("DB");
  db = (await worker.getEnv()).DB;
  person = await login("taylor");
  other = await login("sam");
});
after(() => server.close());

test("links are created and listed only from a web session; the URL is shown once and only its hash is stored", async () => {
  const denied = await send("calendar/feeds", "POST", { label: "iPhone" });
  assert.equal(denied.status, 403);
  assert.equal((await send("calendar/feeds")).status, 403);
  const created = await send("calendar/feeds", "POST", { label: "iPhone" }, person);
  assert.equal(created.status, 201);
  const link = await created.json();
  assert.equal(link.feed.label, "iPhone");
  assert.match(link.url, /^http.+\/api\/v1\/calendar\/feeds\/[a-f0-9]{64}\.ics$/);
  assert.equal(link.webcal, link.url.replace(/^https?:/, "webcal:"));
  assert.equal(link.json, link.url.replace(/\.ics$/, ".json"));
  const token = feedPath(link.url).split("/").at(-1).slice(0, -4);
  const listed = await call("calendar/feeds", "GET", undefined, person);
  assert.deepEqual(listed.items, [{ id: link.feed.id, label: "iPhone", createdAt: link.feed.createdAt, lastUsedAt: null }]);
  assert.ok(!JSON.stringify(listed).includes(token));
  const rows = await db.prepare("SELECT * FROM calendar_feeds").all();
  assert.ok(!JSON.stringify(rows.results).includes(token), "the token itself is never stored");
  // Each person sees only their own links.
  assert.deepEqual((await call("calendar/feeds", "GET", undefined, other)).items, []);
  assert.equal((await send(`calendar/feeds/${link.feed.id}`, "DELETE", undefined, other)).status, 404);
  for (const label of ["", " ", "x".repeat(61), 5]) {
    assert.equal((await send("calendar/feeds", "POST", { label }, person)).status, 400, String(label));
  }
  assert.equal((await send("calendar/feeds", "PUT", {}, person)).status, 405);
});

test("the ICS feed serves −7 to +60 days with local dues as UTC, target dates as dates, and answers 304", async () => {
  const day = today();
  const ticket = (title, due, extra = {}, headers = agent) => call("tickets", "POST", { title, due, areaId: "pagos", idempotencyKey: `feed-${title}`, ...extra }, headers);
  const timed = await ticket("Pagar nómina, quincena; diciembre", `${addDays(day, 2)}T18:30`);
  await ticket("Entregar informe", addDays(day, 60));
  await ticket("Revisar caja", addDays(day, -7), { status: "done" }, person); // only a person closes work
  await ticket("Fuera de la ventana", addDays(day, 61));
  await ticket("Demasiado antiguo", addDays(day, -8));
  const plan = (await call("areas")).items.find((area) => area.id === "pagos");
  await call("areas/pagos", "PATCH", { expectedVersion: plan.version, idempotencyKey: "feed-target", targetDate: addDays(day, 10) });
  const link = await call("calendar/feeds", "POST", { label: "Mac" }, person);

  const response = await server.fetch(feedPath(link.url));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/calendar; charset=utf-8");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const body = await response.text();
  const lines = unfold(body);
  assert.ok(lines.includes(`UID:${timed.key}@${new URL(installation.project.baseUrl).host}`));
  const start = new Date(zonedInstant(addDays(day, 2), "18:30", "America/Caracas")).toISOString().replace(/[-:]/g, "").replace(/\.000Z$/, "Z");
  assert.ok(lines.includes(`DTSTART:${start}`), start);
  assert.ok(lines.includes(`SUMMARY:Pagar nómina\\, quincena\\; diciembre · ${timed.key}`));
  assert.ok(lines.includes(`DTSTART;VALUE=DATE:${addDays(day, 60).replaceAll("-", "")}`));
  assert.ok(lines.some((line) => line.startsWith("SUMMARY:✓ Revisar caja")));
  assert.ok(lines.includes("SUMMARY:◆ Pagos · fecha meta"));
  assert.ok(!body.includes("Fuera de la ventana") && !body.includes("Demasiado antiguo"));

  const etag = response.headers.get("etag");
  assert.equal((await server.fetch(feedPath(link.url), { headers: { "if-none-match": etag } })).status, 304);
  await call(`tickets/${timed.key}`, "PATCH", { expectedVersion: 1, idempotencyKey: "feed-move", changes: { due: addDays(day, 3) } });
  const changed = await server.fetch(feedPath(link.url), { headers: { "if-none-match": etag } });
  assert.equal(changed.status, 200);
  assert.ok(unfold(await changed.text()).includes("SEQUENCE:2"));

  const json = await (await server.fetch(feedPath(link.json))).json();
  assert.equal(json.from, addDays(day, -7));
  assert.equal(json.to, addDays(day, 60));
  assert.ok(json.items.some((item) => item.key === timed.key));
  assert.ok((await call("calendar/feeds", "GET", undefined, person)).items.find((item) => item.id === link.feed.id).lastUsedAt);
});

test("unknown, malformed, revoked and stale links answer 404; rotating the team code revokes every link", async () => {
  const link = await call("calendar/feeds", "POST", { label: "Revocar" }, person);
  assert.equal((await server.fetch(feedPath(link.url))).status, 200);
  assert.equal((await server.fetch(`/api/v1/calendar/feeds/${"0".repeat(64)}.ics`)).status, 404);
  assert.equal((await server.fetch("/api/v1/calendar/feeds/not-a-token.ics")).status, 404);
  assert.equal((await server.fetch(feedPath(link.url), { method: "POST" })).status, 405);
  assert.deepEqual(await call(`calendar/feeds/${link.feed.id}`, "DELETE", undefined, person), { id: link.feed.id, revoked: true });
  assert.deepEqual(await call(`calendar/feeds/${link.feed.id}`, "DELETE", undefined, person), { id: link.feed.id, revoked: true });
  assert.equal((await server.fetch(feedPath(link.url))).status, 404);
  assert.ok(!(await call("calendar/feeds", "GET", undefined, person)).items.some((item) => item.id === link.feed.id));

  const kept = await call("calendar/feeds", "POST", { label: "Antes de rotar" }, person);
  // A link created under a previous code keeps that code's fingerprint; the current code no longer matches it.
  await db.prepare("UPDATE calendar_feeds SET code_fingerprint='previous-code' WHERE id=?").bind(kept.feed.id).run();
  assert.equal((await server.fetch(feedPath(kept.url))).status, 404);
  assert.ok(!(await call("calendar/feeds", "GET", undefined, person)).items.some((item) => item.id === kept.feed.id));
});

test("a person has at most ten active links", async () => {
  const sam = other;
  for (let i = 0; i < 10; i++) await call("calendar/feeds", "POST", { label: `Dispositivo ${i + 1}` }, sam);
  const extra = await send("calendar/feeds", "POST", { label: "Once" }, sam);
  assert.equal(extra.status, 400);
  const first = (await call("calendar/feeds", "GET", undefined, sam)).items.at(-1);
  await call(`calendar/feeds/${first.id}`, "DELETE", undefined, sam);
  assert.equal((await send("calendar/feeds", "POST", { label: "Once" }, sam)).status, 201);
});
