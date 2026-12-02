import { TaskiError, record } from "../../domain/ticket.ts";
import type { Actor } from "../../domain/ticket.ts";
import type { CalendarService } from "../../application/calendar.ts";
import { addDays } from "../../domain/calendar.ts";
import type { InstallationConfig } from "../../config/types.ts";
import { runtime } from "../worker/runtime.ts";
import { jsonBody } from "./body.ts";
import { toIcs } from "./ics.ts";

/** Days before and after today that a subscribed calendar receives. */
export const feedWindow = { before: 7, after: 60 } as const;
const maxActive = 10;
const tokenPattern = /^[a-f0-9]{64}$/;
const touchEvery = 60 * 60 * 1000;

export interface FeedRow { id: string; label: string; created_at: string; last_used_at: string | null }
const view = (row: FeedRow) => ({ id: row.id, label: row.label, createdAt: row.created_at, lastUsedAt: row.last_used_at });

/** Feed links for the signed-in person. Only a hash of each token is stored; the link is shown once, on creation. */
export async function feedSettings(request: Request, parts: readonly string[], db: D1Database, config: InstallationConfig, actor: Actor, fingerprint: string): Promise<Response> {
  if (actor.kind !== "person") throw new TaskiError("ACCESS_DENIED");
  const headers = { "cache-control": "no-store" };
  if (parts.length === 4) {
    if (request.method === "GET") {
      const rows = await db.prepare(`SELECT id,label,created_at,last_used_at FROM calendar_feeds
        WHERE member_id=? AND revoked_at IS NULL AND code_fingerprint=? ORDER BY created_at DESC, id`).bind(actor.memberId, fingerprint).all<FeedRow>();
      return Response.json({ items: rows.results.map(view) }, { headers });
    }
    if (request.method === "POST") {
      const body = record(await jsonBody(request, 4096), ["label"]);
      const label = body.label === undefined ? "Calendario" : body.label;
      if (typeof label !== "string" || !label.trim() || label.length > 60) throw new TaskiError("INVALID_INPUT", "label must be 1-60 characters");
      const active = await db.prepare("SELECT COUNT(*) AS count FROM calendar_feeds WHERE member_id=? AND revoked_at IS NULL AND code_fingerprint=?")
        .bind(actor.memberId, fingerprint).first<{ count: number }>();
      if ((active?.count ?? 0) >= maxActive) throw new TaskiError("INVALID_INPUT", `At most ${maxActive} active links per person; revoke one first`);
      const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const row: FeedRow = { id: runtime.id(), label: label.trim(), created_at: runtime.now(), last_used_at: null };
      await db.prepare("INSERT INTO calendar_feeds(id,member_id,token_hash,code_fingerprint,label,created_at) VALUES(?,?,?,?,?,?)")
        .bind(row.id, actor.memberId, await runtime.hash(`feed:${token}`), fingerprint, row.label, row.created_at).run();
      const url = `${config.project.baseUrl}/api/v1/calendar/feeds/${token}.ics`;
      return Response.json({ feed: view(row), url, webcal: url.replace(/^https?:/, "webcal:"), json: url.replace(/\.ics$/, ".json") }, { status: 201, headers });
    }
    return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
  }
  if (request.method !== "DELETE") return new Response(null, { status: 405, headers: { allow: "DELETE" } });
  const id = parts[4]!;
  const row = await db.prepare("SELECT id,label,created_at,last_used_at,revoked_at FROM calendar_feeds WHERE id=? AND member_id=?")
    .bind(id, actor.memberId).first<FeedRow & { revoked_at: string | null }>();
  if (!row) throw new TaskiError("NOT_FOUND");
  if (!row.revoked_at) await db.prepare("UPDATE calendar_feeds SET revoked_at=? WHERE id=?").bind(runtime.now(), id).run();
  return Response.json({ id, revoked: true }, { headers });
}

/** `/api/v1/calendar/feeds/<token>.ics|.json`, with no session: the token is the credential. Unknown, revoked or stale links are 404. */
export function feedToken(pathname: string): { token: string; format: "ics" | "json" } | undefined {
  const match = /^\/api\/v1\/calendar\/feeds\/([^/]+)\.(ics|json)$/.exec(pathname);
  return match ? { token: match[1]!, format: match[2] as "ics" | "json" } : undefined;
}

export async function publicFeed(request: Request, link: { token: string; format: "ics" | "json" }, db: D1Database,
  config: InstallationConfig, calendar: CalendarService, fingerprint: string, initialize: () => Promise<void>): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  if (!tokenPattern.test(link.token)) throw new TaskiError("NOT_FOUND");
  const row = await db.prepare("SELECT id,last_used_at FROM calendar_feeds WHERE token_hash=? AND revoked_at IS NULL AND code_fingerprint=?")
    .bind(await runtime.hash(`feed:${link.token}`), fingerprint).first<{ id: string; last_used_at: string | null }>();
  if (!row) throw new TaskiError("NOT_FOUND");
  await initialize();
  const now = runtime.now();
  if (!row.last_used_at || Date.parse(now) - Date.parse(row.last_used_at) > touchEvery) {
    await db.prepare("UPDATE calendar_feeds SET last_used_at=? WHERE id=?").bind(now, row.id).run();
  }
  const today = calendar.today();
  const query = calendar.query({ from: addDays(today, -feedWindow.before), to: addDays(today, feedWindow.after) });
  const etag = `"${(await runtime.hash(`${link.format}:${await calendar.revision(query)}`)).slice(0, 32)}"`;
  const headers: Record<string, string> = { etag, "cache-control": "private, no-cache", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" };
  const known = (request.headers.get("if-none-match") ?? "").split(",").map((value) => value.trim().replace(/^W\//, ""));
  if (known.includes(etag)) return new Response(null, { status: 304, headers });
  const result = await calendar.calendar(query);
  if (link.format === "json") return Response.json(result, { headers });
  const body = toIcs(result, { name: `${config.brand.name} · ${config.project.name}`, baseUrl: config.project.baseUrl,
    host: new URL(config.project.baseUrl).host, now, statusLabels: config.statusLabels });
  return new Response(request.method === "HEAD" ? null : body, { headers: { ...headers, "content-type": "text/calendar; charset=utf-8",
    "content-disposition": "inline; filename=\"taski.ics\"" } });
}
