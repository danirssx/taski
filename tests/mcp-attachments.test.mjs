import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const code = "mcp-attachments-test-only";
const server = createTestHarness({ workers: [{ configPath: "./wrangler.jsonc", vars: { TASKI_TEAM_ACCESS_CODE: code } }] });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAFUlEQVR4nGOw7OggCTGMahjVgB0BADgh9sFCdXSXAAAAAElFTkSuQmCC", "base64");
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
let client;
before(async () => {
  await server.listen(); await server.getWorker().applyD1Migrations("DB");
  client = new Client({ name: "taski-attachments-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", (await server.listen()).url), {
    requestInit: { headers: { authorization: `Bearer ${code}`, "x-taski-member": "alex", "x-taski-client": "sdk-test" } },
    fetch: (url, init) => server.fetch(url, init),
  }));
});
after(async () => { await client.close(); await server.close(); });

const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: args });
  assert(!result.isError, JSON.stringify(result));
  return result;
};
const failure = async (name, args) => {
  const result = await client.callTool({ name, arguments: args });
  assert(result.isError, JSON.stringify(result));
  return JSON.parse(result.content[0].text).error.code;
};
async function ticket(title) {
  return (await call("create_ticket", { title, idempotencyKey: title })).structuredContent.key;
}
/** The upload link is a full URL on the installation's base; the harness serves it under its own origin. */
const put = (uploadUrl, body, headers = {}) => server.fetch(new URL(uploadUrl).pathname, { method: "PUT", body, headers });

test("an agent attaches a screenshot through an upload link and the next agent can see it", async () => {
  const key = await ticket("Captura del footer");
  const { tools } = await client.listTools();
  for (const name of ["create_image_upload", "list_attachments", "get_attachment"]) assert(tools.some((tool) => tool.name === name), name);
  assert.match(client.getInstructions(), /create_image_upload/);

  const link = (await call("create_image_upload", { key, filename: "uv-foot.png" })).structuredContent;
  assert.equal(link.key, key); assert.equal(link.method, "PUT"); assert.match(link.attachmentId, /^[0-9a-f]{32}$/);
  assert.match(link.uploadUrl, /\/api\/v1\/uploads\/[0-9a-f]{64}$/); assert(link.command.includes(link.uploadUrl));
  assert(Date.parse(link.expiresAt) > Date.now());

  // No team code, and curl's default form content type: the link fixes name and type.
  const first = await put(link.uploadUrl, png, { "content-type": "application/x-www-form-urlencoded" });
  assert.equal(first.status, 200, await first.clone().text());
  const saved = await first.json();
  assert.equal(saved.id, link.attachmentId); assert.equal(saved.name, "uv-foot.png"); assert.equal(saved.createdBy, "alex");
  assert.equal((await put(link.uploadUrl, png)).status, 200, "repeating the PUT is idempotent");
  assert.equal((await put(link.uploadUrl, Buffer.concat([png, Buffer.from([0])]))).status, 409, "other bytes on the same link conflict");

  const listed = (await call("list_attachments", { key })).structuredContent;
  assert.equal(listed.enabled, true); assert.deepEqual(listed.items.map((item) => item.name), ["uv-foot.png"]);

  const shown = await call("get_attachment", { key, id: link.attachmentId });
  assert.equal(shown.structuredContent.attachment.contentType, "image/png");
  assert.deepEqual(shown.content, [{ type: "image", mimeType: "image/png", data: png.toString("base64") }]);

  // The web and the API read the same attachment.
  const api = await server.fetch(`/api/v1/tickets/${key}/attachments`, { headers: { authorization: `Bearer ${code}`, "x-taski-member": "sam" } });
  assert.deepEqual((await api.json()).items.map((item) => item.id), [link.attachmentId]);
});

test("upload links reject other types, unknown tokens, other methods and deleted tickets", async () => {
  const key = await ticket("Captura que no coincide");
  const link = (await call("create_image_upload", { key, filename: "captura.png" })).structuredContent;
  assert.equal((await put(link.uploadUrl, jpeg)).status, 415, "bytes must match the type fixed by the link");
  const asJpeg = (await call("create_image_upload", { key, filename: "foto", contentType: "image/jpeg" })).structuredContent;
  assert.equal((await put(asJpeg.uploadUrl, jpeg)).status, 200);

  assert.equal(await failure("create_image_upload", { key, filename: "notas.pdf" }), "UNSUPPORTED_IMAGE");
  assert.equal(await failure("create_image_upload", { key, filename: "a/b.png" }), "INVALID_INPUT");
  assert.equal(await failure("create_image_upload", { key: "DEMO-999", filename: "x.png" }), "NOT_FOUND");
  assert.equal((await server.fetch(`/api/v1/uploads/${"0".repeat(64)}`, { method: "PUT", body: png })).status, 404);
  assert.equal((await server.fetch("/api/v1/uploads/not-a-token", { method: "PUT", body: png })).status, 404);
  assert.equal((await server.fetch(new URL(link.uploadUrl).pathname)).status, 405);
  assert.equal(await failure("get_attachment", { key, id: "f".repeat(32) }), "NOT_FOUND");

  const doomed = await ticket("Ticket que se elimina");
  const late = (await call("create_image_upload", { key: doomed, filename: "tarde.png" })).structuredContent;
  const session = await server.fetch("/api/v1/session", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, memberId: "alex" }) });
  const cookie = session.headers.get("set-cookie").split(";", 1)[0];
  const removed = await server.fetch(`/api/v1/tickets/${doomed}`, { method: "DELETE", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ expectedVersion: 1, idempotencyKey: "borrar" }) });
  assert.equal(removed.status, 200, await removed.clone().text());
  assert.equal((await put(late.uploadUrl, png)).status, 404);
});
