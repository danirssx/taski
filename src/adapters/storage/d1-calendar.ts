import type { CalendarRepository, DatedQuery, DatedTicket } from "../../application/calendar.ts";
import type { TicketStatus, TicketType } from "../../domain/ticket.ts";

type Row = Record<string, unknown>;

/** Dated tickets read through the partial `tickets_due` index; due strings compare as local days. */
export class D1CalendarRepository implements CalendarRepository {
  readonly db: D1Database;
  constructor(db: D1Database) { this.db = db; }

  async dated(query: DatedQuery): Promise<DatedTicket[]> {
    if (!query.areaIds.length) return [];
    const where = ["due IS NOT NULL", "deleted_at IS NULL", "due < ?", `area_id IN (${query.areaIds.map(() => "?").join(",")})`];
    const values: (string | number)[] = [query.before, ...query.areaIds];
    if (query.from !== undefined) { where.push("due >= ?"); values.push(query.from); }
    if (query.open) where.push("status != 'done'");
    const { results } = await this.db.prepare(`SELECT number,key,title,status,type,area_id,assignee_id,highlighted,due,version
      FROM tickets WHERE ${where.join(" AND ")} ORDER BY due, number LIMIT ?`).bind(...values, query.limit).all<Row>();
    return results.map((row) => ({ number: row.number as number, key: row.key as string, title: row.title as string,
      status: row.status as TicketStatus, type: row.type as TicketType, areaId: row.area_id as string,
      assigneeId: row.assignee_id as string | null, highlighted: Number(row.highlighted) === 1, due: row.due as string,
      version: row.version as number }));
  }

  async revision(): Promise<{ tickets: number; tracks: number }> {
    const row = await this.db.prepare(`SELECT (SELECT COALESCE(MAX(seq),0) FROM activity) AS tickets,
      (SELECT COALESCE(MAX(seq),0) FROM area_activity) AS tracks`).first<{ tickets: number; tracks: number }>();
    return { tickets: row?.tickets ?? 0, tracks: row?.tracks ?? 0 };
  }
}
