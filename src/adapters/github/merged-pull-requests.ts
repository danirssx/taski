import { TaskiError, record } from "../../domain/ticket.ts";
import type { MergedPullRequest, MergedPullRequestVerifier } from "../../application/tickets.ts";

/** Server-only settings. Neither value is read from requests, and the token never leaves this adapter. */
export interface MergedPullRequestEnvironment {
  /** Read-only GitHub token (pull requests: read) for the configured repositories. */
  TASKI_GITHUB_TOKEN?: string;
  /** JSON `{"repos":["owner/repo"],"baseBranches":["develop"]}`; exact names, no wildcards. */
  TASKI_MERGED_PR_COMPLETION?: string;
}
type Fetch = (input: string, init: RequestInit) => Promise<Response>;
interface Rule { readonly repos: ReadonlySet<string>; readonly baseBranches: ReadonlySet<string> }

const timeoutMs = 5000;
const owner = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})";
const repo = "(?!\\.{1,2}(?:/|$))[A-Za-z0-9._-]{1,100}";
const repository = new RegExp(`^${owner}/${repo}$`);
const pullUrl = new RegExp(`^https://github\\.com/(${owner})/(${repo})/pull/([1-9][0-9]{0,9})$`);
const branch = /^(?!\/|.*\/$|.*\.\.|.*\/\/)[A-Za-z0-9._/-]{1,100}$/;
const sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function denied(reason: string): never {
  throw new TaskiError("REVIEW_REQUIRED", `Agents complete only through a merged, allowed GitHub PR: ${reason}`);
}

function parseRule(value: string): Rule {
  try {
    const source = record(JSON.parse(value), ["repos", "baseBranches"]);
    const list = (entries: unknown, pattern: RegExp, max: number) => {
      if (!Array.isArray(entries) || !entries.length || entries.length > max
          || !entries.every((entry) => typeof entry === "string" && pattern.test(entry))) throw new Error("Invalid list");
      return entries as string[];
    };
    return { repos: new Set(list(source.repos, repository, 50).map((entry) => entry.toLowerCase())),
      baseBranches: new Set(list(source.baseBranches, branch, 20)) };
  } catch {
    throw new TaskiError("CONFIGURATION_REQUIRED", "Invalid server merged-PR completion rule");
  }
}

/**
 * Checks a linked PR against the GitHub REST API before an agent may complete a ticket. Fails closed with a short timeout.
 * https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request
 */
export class GitHubMergedPullRequests implements MergedPullRequestVerifier {
  readonly #token: string;
  readonly #rule: string;
  readonly #fetch: Fetch;
  readonly #timeoutMs: number;
  constructor(token: string, rule: string, fetcher: Fetch = (input, init) => fetch(input, init), timeout = timeoutMs) {
    this.#token = token; this.#rule = rule; this.#fetch = fetcher; this.#timeoutMs = timeout;
  }

  async verify(prUrl: string | null): Promise<MergedPullRequest> {
    const rule = parseRule(this.#rule);
    if (!prUrl) denied("link the PR in prUrl first");
    const match = pullUrl.exec(prUrl);
    if (!match) denied("prUrl is not https://github.com/<owner>/<repo>/pull/<number>");
    const [, owner, name, digits] = match;
    const fullName = `${owner}/${name}`, number = Number(digits);
    if (!rule.repos.has(fullName.toLowerCase())) denied(`${fullName} is not in the server's repository list`);

    let response: Response;
    try {
      response = await this.#fetch(`https://api.github.com/repos/${owner}/${name}/pulls/${number}`, {
        method: "GET", redirect: "manual", signal: AbortSignal.timeout(this.#timeoutMs),
        headers: { accept: "application/vnd.github+json", authorization: `Bearer ${this.#token}`,
          "x-github-api-version": "2022-11-28", "user-agent": "taski-worker" },
      });
    } catch (error) {
      const kind = (error as { name?: unknown } | null)?.name;
      if (kind === "TimeoutError" || kind === "AbortError") {
        denied(`GitHub did not answer within ${this.#timeoutMs / 1000} s; the ticket stays open, try again later`);
      }
      denied("GitHub could not be reached; the ticket stays open, try again later");
    }
    if (response.status === 401 || response.status === 403) denied(`GitHub refused the server's token (HTTP ${response.status})`);
    if (response.status === 404) denied("GitHub did not find the PR, or the server's token cannot read it");
    if (response.status !== 200) denied(`GitHub answered HTTP ${response.status}; the ticket stays open, try again later`);

    let pull: Record<string, any>;
    try { pull = await response.json(); }
    catch { denied("GitHub returned an unreadable answer"); }
    const baseRepository = pull?.base?.repo?.full_name, baseBranch = pull?.base?.ref;
    if (typeof baseRepository !== "string" || baseRepository.toLowerCase() !== fullName.toLowerCase() || pull.number !== number) {
      denied("GitHub reported a different repository or PR number");
    }
    if (pull.merged !== true || typeof pull.merged_at !== "string" || !Number.isFinite(Date.parse(pull.merged_at))) {
      denied(`PR ${fullName}#${number} is not merged (${pull.state === "closed" ? "closed without merging" : "still open"})`);
    }
    if (typeof baseBranch !== "string" || !rule.baseBranches.has(baseBranch)) {
      denied(`PR ${fullName}#${number} was merged into ${typeof baseBranch === "string" ? baseBranch.slice(0, 100) : "an unknown branch"}, which is not in the server's base branch list`);
    }
    const mergedBy = pull.merged_by?.login;
    if (typeof pull.merge_commit_sha !== "string" || !sha.test(pull.merge_commit_sha) || typeof mergedBy !== "string" || !mergedBy) {
      denied("GitHub did not report the merge commit or who merged it");
    }
    const canonicalName = baseRepository as string;
    return {
      reference: `github-pr:${canonicalName}#${number}`.slice(0, 128),
      evidence: { kind: "github_merged_pr", prUrl, repository: canonicalName, number, baseBranch: baseBranch as string,
        mergeCommitSha: pull.merge_commit_sha, mergedAt: pull.merged_at, mergedBy: mergedBy.slice(0, 100) },
    };
  }
}

/** The rule is active only when both the token and the repository list are configured; otherwise nothing changes. */
export function mergedPullRequests(env: MergedPullRequestEnvironment, fetcher?: Fetch): MergedPullRequestVerifier | undefined {
  const token = env.TASKI_GITHUB_TOKEN?.trim(), rule = env.TASKI_MERGED_PR_COMPLETION?.trim();
  return token && rule ? new GitHubMergedPullRequests(token, rule, fetcher) : undefined;
}
