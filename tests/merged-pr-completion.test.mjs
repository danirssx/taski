import assert from "node:assert/strict";
import test from "node:test";
import { TicketService } from "../src/application/tickets.ts";
import { GitHubMergedPullRequests, mergedPullRequests } from "../src/adapters/github/merged-pull-requests.ts";
import { demoPreset } from "../src/config/presets/demo.ts";

// Fake GitHub only: no test here opens a network connection.
const token = "synthetic-github-token-never-shown";
const rule = JSON.stringify({ repos: ["Demo-Org/demo-app"], baseBranches: ["develop", "main"] });
const prUrl = "https://github.com/demo-org/demo-app/pull/12";
const mergeCommitSha = "a".repeat(40);
const pull = (overrides = {}) => ({ number: 12, state: "closed", merged: true, merged_at: "2026-11-28T10:00:00Z",
  merge_commit_sha: mergeCommitSha, merged_by: { login: "demo-maintainer" },
  base: { ref: "develop", repo: { full_name: "Demo-Org/demo-app" } }, ...overrides });
function github(answer = () => Response.json(pull())) {
  const calls = [];
  const fetcher = async (url, init) => { calls.push({ url, init }); return answer(url, init); };
  return { calls, fetcher };
}

function fixture(verifier) {
  const rows = new Map(); const mutations = []; let sequence = 0; let ids = 0;
  const repo = {
    initialize: async () => {}, replay: async () => null,
    get: async (key) => rows.get(key) ?? null,
    list: async () => [...rows.values()],
    commit: async (m) => {
      mutations.push(m);
      const previous = [...rows.values()].find((t) => t.id === m.ticket.id);
      const number = previous?.number ?? ++sequence;
      const key = previous?.key ?? `DEMO-${String(number).padStart(3, "0")}`;
      rows.set(key, { ...m.ticket, number, key, url: `https://taski.example/t/${key}` });
      return { key, url: `https://taski.example/t/${key}`, version: m.ticket.version, changed: Object.keys(m.changes) };
    },
  };
  const service = new TicketService(repo, demoPreset, { id: () => `id-${++ids}`, now: () => "2026-11-29T12:00:00.000Z", hash: async (s) => s },
    undefined, verifier);
  const agent = { memberId: "alex", name: "untrusted", kind: "agent", channel: "mcp", client: "merge-test", identityAssurance: "self_selected" };
  const person = { memberId: "sam", name: "untrusted", kind: "person", channel: "web", client: "taski-web", identityAssurance: "self_selected" };
  return { service, rows, mutations, agent, person };
}
async function ticket(service, actor, fields = { prUrl }) {
  const receipt = await service.create({ title: "Ship it", idempotencyKey: `create-${Math.random()}`, ...fields }, actor);
  return receipt.key;
}
const done = (key, extra = {}) => ({ key, expectedVersion: 1, idempotencyKey: "done", changes: { status: "done", ...extra }, comment: "Merged" });

test("an agent completes a ticket whose PR GitHub reports merged into an allowed branch; the audit keeps the proof", async () => {
  const fake = github();
  const { service, rows, mutations, agent } = fixture(new GitHubMergedPullRequests(token, rule, fake.fetcher));
  const key = await ticket(service, agent);
  const receipt = await service.update(done(key), agent);
  assert.equal(rows.get(key).status, "done"); assert.equal(receipt.version, 2);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].url, "https://api.github.com/repos/demo-org/demo-app/pulls/12");
  assert.equal(fake.calls[0].init.headers.authorization, `Bearer ${token}`); assert.equal(fake.calls[0].init.redirect, "manual");
  assert(fake.calls[0].init.signal instanceof AbortSignal);
  const mutation = mutations.at(-1);
  assert.equal(mutation.actor.authorizationRef, "github-pr:Demo-Org/demo-app#12");
  assert.deepEqual(mutation.changes.completionAuthorization, { kind: "github_merged_pr", prUrl, repository: "Demo-Org/demo-app", number: 12,
    baseBranch: "develop", mergeCommitSha, mergedAt: "2026-11-28T10:00:00Z", mergedBy: "demo-maintainer" });
  assert.deepEqual(mutation.changes.status, { before: "todo", after: "done" });
  assert(!JSON.stringify(mutations).includes(token));
  assert.equal(demoPreset.policy.agentsCanComplete, false);
});

test("the PR may be linked in the same change that completes the ticket", async () => {
  const fake = github();
  const { service, rows, agent } = fixture(new GitHubMergedPullRequests(token, rule, fake.fetcher));
  const key = await ticket(service, agent, {});
  await service.update(done(key, { prUrl: `${prUrl}` }), agent);
  assert.equal(rows.get(key).status, "done"); assert.equal(rows.get(key).prUrl, prUrl);
});

test("open, closed-unmerged or missing PRs keep the ticket unchanged with REVIEW_REQUIRED", async () => {
  for (const [answer, reason] of [[pull({ state: "open", merged: false, merged_at: null }), /not merged \(still open\)/],
    [pull({ state: "closed", merged: false, merged_at: null }), /closed without merging/]]) {
    const fake = github(() => Response.json(answer));
    const { service, rows, mutations, agent } = fixture(new GitHubMergedPullRequests(token, rule, fake.fetcher));
    const key = await ticket(service, agent);
    await assert.rejects(service.update(done(key), agent), (error) => error.code === "REVIEW_REQUIRED" && reason.test(error.message));
    assert.equal(rows.get(key).version, 1); assert.equal(rows.get(key).status, "todo"); assert.equal(mutations.length, 1);
  }
  const fake = github();
  const { service, rows, agent } = fixture(new GitHubMergedPullRequests(token, rule, fake.fetcher));
  const bare = await ticket(service, agent, {});
  await assert.rejects(service.update(done(bare), agent), { code: "REVIEW_REQUIRED", message: /link the PR in prUrl first/ });
  const linked = await ticket(service, agent);
  await assert.rejects(service.update(done(linked, { prUrl: null }), agent), { code: "REVIEW_REQUIRED" });
  const elsewhere = await ticket(service, agent, { prUrl: "https://gitlab.example/demo/app/-/merge_requests/12" });
  await assert.rejects(service.update(done(elsewhere), agent), { code: "REVIEW_REQUIRED", message: /not https:\/\/github.com/ });
  assert.equal(fake.calls.length, 0); assert.equal(rows.get(linked).status, "todo");
});

test("repositories and base branches outside the server lists are rejected", async () => {
  const fake = github();
  const { service, rows, agent } = fixture(new GitHubMergedPullRequests(token, rule, fake.fetcher));
  const other = await ticket(service, agent, { prUrl: "https://github.com/demo-org/other-app/pull/12" });
  await assert.rejects(service.update(done(other), agent), { code: "REVIEW_REQUIRED", message: /demo-org\/other-app is not in the server's repository list/ });
  assert.equal(fake.calls.length, 0, "a repository outside the list is never sent to GitHub");

  const branch = github(() => Response.json(pull({ base: { ref: "feature/x", repo: { full_name: "Demo-Org/demo-app" } } })));
  const second = fixture(new GitHubMergedPullRequests(token, rule, branch.fetcher));
  const key = await ticket(second.service, second.agent);
  await assert.rejects(second.service.update(done(key), second.agent), { code: "REVIEW_REQUIRED", message: /merged into feature\/x, which is not in the server's base branch list/ });
  assert.equal(second.rows.get(key).status, "todo");

  const moved = github(() => Response.json(pull({ base: { ref: "develop", repo: { full_name: "someone/fork" } } })));
  const third = fixture(new GitHubMergedPullRequests(token, rule, moved.fetcher));
  const mismatch = await ticket(third.service, third.agent);
  await assert.rejects(third.service.update(done(mismatch), third.agent), { code: "REVIEW_REQUIRED", message: /different repository/ });
  assert.equal(rows.get(other).status, "todo");
});

test("GitHub failures and timeouts fail closed and say why, without exposing the token", async () => {
  const cases = [
    [() => { throw new TypeError("fetch failed"); }, /GitHub could not be reached/],
    [() => new Response("down", { status: 503 }), /GitHub answered HTTP 503/],
    [() => new Response("", { status: 401 }), /GitHub refused the server's token \(HTTP 401\)/],
    [() => new Response("", { status: 404 }), /did not find the PR/],
    [() => new Response("", { status: 301, headers: { location: "https://api.github.com/repositories/1/pulls/12" } }), /GitHub answered HTTP 301/],
    [() => new Response("not json", { status: 200 }), /unreadable answer/],
    [() => Response.json(pull({ merged_by: null })), /who merged it/],
  ];
  for (const [answer, reason] of cases) {
    const fake = github(answer);
    const { service, rows, agent } = fixture(new GitHubMergedPullRequests(token, rule, fake.fetcher));
    const key = await ticket(service, agent);
    await assert.rejects(service.update(done(key), agent), (error) => {
      assert.equal(error.code, "REVIEW_REQUIRED"); assert.match(error.message, reason); assert(!error.message.includes(token));
      return true;
    });
    assert.equal(rows.get(key).status, "todo"); assert.equal(rows.get(key).version, 1);
  }
  const hanging = github((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))));
  const { service, rows, agent } = fixture(new GitHubMergedPullRequests(token, rule, hanging.fetcher, 20));
  const key = await ticket(service, agent);
  await assert.rejects(service.update(done(key), agent), { code: "REVIEW_REQUIRED", message: /did not answer within 0.02 s/ });
  assert.equal(rows.get(key).status, "todo");
});

test("without a token or repository list the rule is off and agents behave as today", async () => {
  assert.equal(mergedPullRequests({}), undefined);
  assert.equal(mergedPullRequests({ TASKI_MERGED_PR_COMPLETION: rule }), undefined);
  assert.equal(mergedPullRequests({ TASKI_GITHUB_TOKEN: token }), undefined);
  assert.equal(mergedPullRequests({ TASKI_GITHUB_TOKEN: " ", TASKI_MERGED_PR_COMPLETION: rule }), undefined);
  assert(mergedPullRequests({ TASKI_GITHUB_TOKEN: token, TASKI_MERGED_PR_COMPLETION: rule }) instanceof GitHubMergedPullRequests);
  const { service, rows, agent } = fixture(mergedPullRequests({ TASKI_MERGED_PR_COMPLETION: rule }));
  const key = await ticket(service, agent);
  await assert.rejects(service.update(done(key), agent), (error) => error.code === "REVIEW_REQUIRED" && error.message === "REVIEW_REQUIRED");
  assert.equal(rows.get(key).status, "todo");
});

test("invalid or wildcard server lists are a configuration error and change nothing", async () => {
  for (const bad of ["not json", JSON.stringify({ repos: ["demo-org/*"], baseBranches: ["develop"] }),
    JSON.stringify({ repos: ["demo-org"], baseBranches: ["develop"] }), JSON.stringify({ repos: ["demo-org/demo-app"], baseBranches: ["*"] }),
    JSON.stringify({ repos: [], baseBranches: ["develop"] }), JSON.stringify({ repos: ["demo-org/demo-app"] }),
    JSON.stringify({ repos: ["demo-org/demo-app"], baseBranches: ["develop"], owners: ["demo-org"] })]) {
    const fake = github();
    const { service, rows, agent } = fixture(new GitHubMergedPullRequests(token, bad, fake.fetcher));
    const key = await ticket(service, agent);
    await assert.rejects(service.update(done(key), agent), { code: "CONFIGURATION_REQUIRED" });
    assert.equal(fake.calls.length, 0); assert.equal(rows.get(key).status, "todo");
  }
});

test("people, grants and the global policy keep working without asking GitHub; creating as done still needs review", async () => {
  const fake = github(() => { throw new Error("GitHub must not be called"); });
  const verifier = new GitHubMergedPullRequests(token, rule, fake.fetcher);
  const { service, rows, mutations, agent, person } = fixture(verifier);
  const web = await ticket(service, person, {});
  await service.update(done(web), person);
  assert.equal(rows.get(web).status, "done"); assert.equal(mutations.at(-1).actor.authorizationRef, undefined);
  assert.equal(mutations.at(-1).changes.completionAuthorization, undefined);

  const granted = await ticket(service, agent, {});
  await service.update(done(granted), { ...agent, completionFor: [granted], authorizationRef: "maintainer-task-001" });
  assert.equal(rows.get(granted).status, "done"); assert.equal(mutations.at(-1).actor.authorizationRef, "maintainer-task-001");

  await assert.rejects(service.create({ title: "Born done", status: "done", prUrl, idempotencyKey: "born-done" }, agent), { code: "REVIEW_REQUIRED" });
  const review = await ticket(service, agent);
  await service.update({ key: review, expectedVersion: 1, idempotencyKey: "review", changes: { status: "in_review" } }, agent);
  assert.equal(rows.get(review).status, "in_review");

  const open = new TicketService(fixture().service.repository, { ...demoPreset, policy: { agentsCanComplete: true } },
    fixture().service.runtime, undefined, verifier);
  const free = (await open.create({ title: "Policy", idempotencyKey: "policy" }, agent)).key;
  await open.update(done(free), agent);
  assert.equal(fake.calls.length, 0);
});
