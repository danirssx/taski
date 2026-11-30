import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createTestHarness } from "wrangler";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { api } from "../src/adapters/http/api.ts";
import { mcp } from "../src/adapters/mcp/server.ts";
import { installation } from "../src/config/index.ts";

// The Worker adapters run in this process against emulated D1. Only calls to api.github.com are answered by a fake;
// everything else (the D1 binding) goes to the original fetch, so no request reaches GitHub.
const code = "merged-pr-test-only-code";
const token = "synthetic-github-token-never-shown";
const server = createTestHarness({ workers: [{ configPath: "./wrangler.jsonc" }] });
const originalFetch = globalThis.fetch;
const githubCalls = [];
let answer = () => Response.json({});
let env;
before(async () => {
  await server.listen(); await server.getWorker().applyD1Migrations("DB");
  env = { ...(await server.getWorker().getEnv()), TASKI_TEAM_ACCESS_CODE: code, TASKI_GITHUB_TOKEN: token,
    TASKI_MERGED_PR_COMPLETION: JSON.stringify({ repos: ["demo-org/demo-app"], baseBranches: ["develop"] }) };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("https://api.github.com/")) { githubCalls.push({ url, init }); return answer(url, init); }
    return originalFetch(input, init);
  };
});
after(async () => { globalThis.fetch = originalFetch; await server.close(); });

const base = installation.project.baseUrl;
const headers = { authorization: `Bearer ${code}`, "x-taski-member": "alex", "x-taski-client": "merge-agent", "content-type": "application/json" };
const send = async (path, method = "GET", body, settings = env) => {
  const response = await api(new Request(`${base}/api/v1/${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }), settings, installation);
  return { status: response.status, body: await response.json() };
};
const merged = (number, ref = "develop") => Response.json({ number, state: "closed", merged: true, merged_at: "2026-11-28T10:00:00Z",
  merge_commit_sha: "b".repeat(40), merged_by: { login: "demo-maintainer" }, base: { ref, repo: { full_name: "demo-org/demo-app" } } });

test("HTTP: a merged PR lets the agent close the ticket and D1 audits the PR, merge sha, time and merger", async () => {
  const position = (await send("project")).body.activityCursor;
  const created = (await send("tickets", "POST", { title: "Merged work", prUrl: "https://github.com/demo-org/demo-app/pull/7", idempotencyKey: "http-create" })).body;
  answer = () => merged(7);
  const closed = await send(`tickets/${created.key}`, "PATCH", { expectedVersion: 1, idempotencyKey: "http-done", changes: { status: "done" }, comment: "Merged to develop" });
  assert.equal(closed.status, 200, JSON.stringify(closed.body)); assert(closed.body.changed.includes("completionAuthorization"));
  assert.equal((await send(`tickets/${created.key}`)).body.ticket.status, "done");
  const events = (await send(`activity?cursor=${encodeURIComponent(position)}`)).body.items.filter((e) => e.ticketKey === created.key);
  const event = events.at(-1);
  assert.equal(event.actor.kind, "agent"); assert.equal(event.actor.authorizationRef, "github-pr:demo-org/demo-app#7");
  assert.deepEqual(event.changes.completionAuthorization, { kind: "github_merged_pr", prUrl: "https://github.com/demo-org/demo-app/pull/7",
    repository: "demo-org/demo-app", number: 7, baseBranch: "develop", mergeCommitSha: "b".repeat(40),
    mergedAt: "2026-11-28T10:00:00Z", mergedBy: "demo-maintainer" });
  const comment = (await send(`tickets/${created.key}`)).body.comments[0];
  assert.equal(comment.actor.authorizationRef, "github-pr:demo-org/demo-app#7");
  const { results } = await env.DB.prepare("SELECT actor,changes FROM activity").all();
  assert(!JSON.stringify(results).includes(token), "the token never reaches the audit");
  assert(!JSON.stringify(closed.body).includes(token));
});

test("HTTP: unmerged PRs, other base branches and an unreachable GitHub return 403 REVIEW_REQUIRED and save nothing", async () => {
  const created = (await send("tickets", "POST", { title: "Open work", prUrl: "https://github.com/demo-org/demo-app/pull/8", idempotencyKey: "http-open" })).body;
  for (const [reply, reason] of [[() => Response.json({ number: 8, state: "open", merged: false, merged_at: null, base: { ref: "develop", repo: { full_name: "demo-org/demo-app" } } }), /still open/],
    [() => merged(8, "release"), /merged into release/], [() => { throw new TypeError("fetch failed"); }, /could not be reached/]]) {
    answer = reply;
    const denied = await send(`tickets/${created.key}`, "PATCH", { expectedVersion: 1, idempotencyKey: `http-deny-${reason}`, changes: { status: "done" }, comment: "Try" });
    assert.equal(denied.status, 403); assert.equal(denied.body.error.code, "REVIEW_REQUIRED"); assert.match(denied.body.error.message, reason);
    assert(!JSON.stringify(denied.body).includes(token));
  }
  const ticket = (await send(`tickets/${created.key}`)).body;
  assert.equal(ticket.ticket.status, "todo"); assert.equal(ticket.ticket.version, 1); assert.deepEqual(ticket.comments, []);
});

test("HTTP: without the token secret the rule is off and GitHub is never called", async () => {
  const { TASKI_GITHUB_TOKEN: _token, ...withoutToken } = env;
  const created = (await send("tickets", "POST", { title: "No token", prUrl: "https://github.com/demo-org/demo-app/pull/9", idempotencyKey: "http-no-token" }, withoutToken)).body;
  const calls = githubCalls.length;
  const denied = await send(`tickets/${created.key}`, "PATCH", { expectedVersion: 1, idempotencyKey: "http-no-token-done", changes: { status: "done" } }, withoutToken);
  assert.equal(denied.status, 403); assert.deepEqual(denied.body.error, { code: "REVIEW_REQUIRED", message: "REVIEW_REQUIRED" });
  assert.equal(githubCalls.length, calls);
});

test("MCP: update_ticket to done is verified against GitHub with the server token only", async () => {
  const client = new Client({ name: "merged-pr-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { authorization: `Bearer ${code}`, "x-taski-member": "alex", "x-taski-client": "merge-agent" } },
    fetch: (url, init) => {
      const request = new Request(url, init); const sent = new Headers(request.headers); sent.set("host", new URL(url).host);
      return mcp(new Request(request, { headers: sent }), env, installation);
    },
  }));
  try {
    const created = (await client.callTool({ name: "create_ticket", arguments: { title: "MCP merged", idempotencyKey: "mcp-create" } })).structuredContent;
    answer = () => merged(10);
    const calls = githubCalls.length;
    const result = await client.callTool({ name: "update_ticket", arguments: { key: created.key, expectedVersion: 1, idempotencyKey: "mcp-done",
      changes: { status: "done", prUrl: "https://github.com/demo-org/demo-app/pull/10" } } });
    assert(!result.isError, JSON.stringify(result)); assert.equal(result.structuredContent.version, 2);
    assert.equal(githubCalls.length, calls + 1);
    assert.equal(githubCalls.at(-1).url, "https://api.github.com/repos/demo-org/demo-app/pulls/10");
    assert.equal(githubCalls.at(-1).init.headers.authorization, `Bearer ${token}`);
    const other = (await client.callTool({ name: "create_ticket", arguments: { title: "Other repo", idempotencyKey: "mcp-other",
      prUrl: "https://github.com/demo-org/private-app/pull/1" } })).structuredContent;
    const denied = await client.callTool({ name: "update_ticket", arguments: { key: other.key, expectedVersion: 1, idempotencyKey: "mcp-other-done", changes: { status: "done" } } });
    assert(denied.isError); assert.match(denied.content[0].text, /REVIEW_REQUIRED/); assert.match(denied.content[0].text, /not in the server's repository list/);
    assert.equal(githubCalls.length, calls + 1);
  } finally { await client.close(); }
});
