import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, calendarRange, compareEntries, dueDate, dueTime, isDate, isOverdue, monthGrid, moveDue, rangeDays, trackTone, weekday, weekRange } from "../src/domain/calendar.ts";
import { due } from "../src/domain/ticket.ts";
import { CalendarService } from "../src/application/calendar.ts";
import { AreaPlanService } from "../src/application/areas.ts";
import { TicketService } from "../src/application/tickets.ts";
import { demoPreset } from "../src/config/presets/demo.ts";

test("due accepts local days and local times, including leap days", () => {
  for (const value of ["2026-12-04", "2026-12-04T09:30", "2028-02-29", "2028-02-29T23:59", "2026-12-31T00:00", null]) assert.equal(due(value), value);
  for (const value of ["2027-02-29", "2026-02-30", "2026-13-01", "2026-12-4", "2026-12-04T24:00", "2026-12-04T09:60", "2026-12-04T9:30",
    "2026-12-04 09:30", "2026-12-04T09:30:00", "2026-12-04T09:30Z", "2026-12-04T09:30-04:00", "0099-01-01", "", 20261204, undefined]) {
    assert.throws(() => due(value), { code: "INVALID_INPUT" }, String(value));
  }
});

test("dates move across months, years and leap days", () => {
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(rangeDays("2026-12-01", "2026-12-31"), 31);
  assert.equal(isDate("2100-02-29"), false); // not a leap year
  assert.equal(isDate("2000-02-29"), true);
  assert.equal(weekday("2026-11-30"), 0); // Monday
  assert.equal(weekday("2026-12-06"), 6); // Sunday
  assert.deepEqual(weekRange("2026-12-02"), { from: "2026-11-30", to: "2026-12-06" });
  assert.deepEqual(weekRange("2026-11-30"), { from: "2026-11-30", to: "2026-12-06" });
  assert.deepEqual(weekRange("2026-12-06"), { from: "2026-11-30", to: "2026-12-06" });
});

test("a month view has six weeks that start on Monday", () => {
  const december = monthGrid("2026-12-17");
  assert.equal(december.length, 42);
  assert.equal(december[0], "2026-11-30");
  assert.equal(december[41], "2027-01-10");
  const february = monthGrid("2028-02-01"); // leap February that starts on a Tuesday
  assert.equal(february[0], "2028-01-31");
  assert(february.includes("2028-02-29"));
  const monday = monthGrid("2027-02-10"); // February 2027 starts on a Monday
  assert.equal(monday[0], "2027-02-01");
  assert(monday.every((date, index) => index === 0 || date === addDays(monday[index - 1], 1)));
});

test("ranges are inclusive, ordered and at most 92 days", () => {
  assert.deepEqual(calendarRange("2026-11-30", "2027-01-10"), { from: "2026-11-30", to: "2027-01-10" });
  assert.deepEqual(calendarRange("2026-12-02", "2026-12-02"), { from: "2026-12-02", to: "2026-12-02" });
  assert.deepEqual(calendarRange("2026-12-01", "2027-03-02"), { from: "2026-12-01", to: "2027-03-02" }); // 92 days
  for (const [from, to] of [["2026-12-02", "2026-12-01"], ["2026-12-01", "2027-03-03"], ["2026-02-30", "2026-03-01"],
    ["2026-12-01", undefined], ["hoy", "2026-12-01"]]) {
    assert.throws(() => calendarRange(from, to), { code: "INVALID_INPUT" }, `${from}..${to}`);
  }
});

test("items keep their time when moved and order track dates, all-day and timed work", () => {
  assert.equal(dueDate("2026-12-03T10:00"), "2026-12-03"); assert.equal(dueTime("2026-12-03T10:00"), "10:00"); assert.equal(dueTime("2026-12-03"), null);
  assert.equal(moveDue("2026-12-03T10:00", "2026-12-04"), "2026-12-04T10:00");
  assert.equal(moveDue("2026-12-03", "2026-12-10"), "2026-12-10");
  assert.equal(isOverdue("2026-12-01", "todo", "2026-12-02"), true);
  assert.equal(isOverdue("2026-12-01", "done", "2026-12-02"), false);
  assert.equal(isOverdue("2026-12-02T00:30", "in_progress", "2026-12-02"), false); // earlier today is still today
  assert.deepEqual([0, 7, 8, 15, -1].map(trackTone), [0, 7, 0, 7, 7]);
  const entries = [
    { date: "2026-12-02", time: "23:59", kind: "ticket", order: 1 },
    { date: "2026-12-02", time: null, kind: "ticket", order: 5 },
    { date: "2026-12-02", time: "09:00", kind: "ticket", order: 3 },
    { date: "2026-12-02", time: null, kind: "track", order: 2 },
    { date: "2026-12-01", time: "18:00", kind: "ticket", order: 9 },
    { date: "2026-12-02", time: null, kind: "ticket", order: 4 },
  ];
  assert.deepEqual(entries.sort(compareEntries).map((entry) => `${entry.date.slice(8)} ${entry.kind} ${entry.time ?? "día"} ${entry.order}`), [
    "01 ticket 18:00 9", "02 track día 2", "02 ticket día 4", "02 ticket día 5", "02 ticket 09:00 3", "02 ticket 23:59 1",
  ]);
});

test("the service lists due values for agents and validates the range filters", async () => {
  const rows = [];
  const repo = { initialize: async () => {}, list: async (query) => { rows.push(query); return []; } };
  const service = new TicketService(repo, demoPreset, { id: () => "id", now: () => "2026-12-02T12:00:00.000Z", hash: async (s) => s });
  await service.list({ limit: 20, afterNumber: 0, dueFrom: "2026-12-01", dueTo: "2026-12-07", order: "due" });
  assert.equal(rows[0].dueBefore, "2026-12-08");
  await assert.rejects(service.list({ limit: 20, afterNumber: 0, dueFrom: "2026-12-08", dueTo: "2026-12-07" }), { code: "INVALID_INPUT" });
  await assert.rejects(service.list({ limit: 20, afterNumber: 0, dueTo: "2027-02-29" }), { code: "INVALID_INPUT" });
  await assert.rejects(service.list({ limit: 20, afterNumber: 3, order: "due" }), { code: "INVALID_CURSOR" });
  await assert.rejects(service.list({ limit: 20, afterNumber: 3, order: "due", afterDue: "mañana" }), { code: "INVALID_CURSOR" });
});

/** Test doubles only; Worker/D1 behavior is covered in calendar.test.mjs. */
function calendarFixture(now, timezone, tickets, plans = []) {
  const areas = new AreaPlanService({ plans: async () => plans }, { ...demoPreset, areas: [...demoPreset.areas, { id: "pagos", label: "Pagos" }] }, null);
  const repo = {
    async dated({ from, before, areaIds, open, limit }) {
      return tickets.filter((t) => areaIds.includes(t.areaId) && t.due < before && (from === undefined || t.due >= from) && (!open || t.status !== "done"))
        .sort((a, b) => a.due.localeCompare(b.due) || a.number - b.number).slice(0, limit);
    },
    revision: async () => ({ tickets: tickets.length, tracks: plans.length }),
  };
  return new CalendarService(repo, areas, { timezone, configVersion: 1 }, { id: () => "id", now: () => now, hash: async (s) => s });
}
const ticket = (number, due, extra = {}) => ({ number, key: `DEMO-${String(number).padStart(3, "0")}`, title: `Tarea ${number}`, status: "todo",
  type: "task", areaId: "general", assigneeId: null, highlighted: false, due, version: 1, ...extra });

test("today follows the installation timezone at the Caracas day boundary", async () => {
  // 03:30 UTC on 3 Dec is still 23:30 on 2 Dec in Caracas (UTC-4).
  const tickets = [ticket(1, "2026-12-02"), ticket(2, "2026-12-01T23:00"), ticket(3, "2026-12-02T08:00", { status: "done" }), ticket(4, "2026-12-03")];
  const caracas = calendarFixture("2026-12-03T03:30:00.000Z", "America/Caracas", tickets);
  const query = caracas.query({ from: "2026-11-30", to: "2026-12-06" });
  const result = await caracas.calendar(query);
  assert.equal(result.today, "2026-12-02");
  assert.equal(result.timezone, "America/Caracas");
  assert.deepEqual(result.overdue.map((item) => item.key), ["DEMO-002"]);
  assert.deepEqual(result.items.map((item) => `${item.date} ${item.time ?? "día"} ${item.key}`),
    ["2026-12-01 23:00 DEMO-002", "2026-12-02 día DEMO-001", "2026-12-02 08:00 DEMO-003", "2026-12-03 día DEMO-004"]);
  const utc = calendarFixture("2026-12-03T03:30:00.000Z", "UTC", tickets);
  const late = await utc.calendar(utc.query({ from: "2026-11-30", to: "2026-12-06" }));
  assert.equal(late.today, "2026-12-03");
  assert.deepEqual(late.overdue.map((item) => item.key), ["DEMO-002", "DEMO-001"]); // oldest first
  assert.notEqual(await caracas.revision(query), await utc.revision(query));
  const agenda = await caracas.agenda(["general"]);
  assert.deepEqual(agenda.upcoming.map((item) => item.key), ["DEMO-001", "DEMO-004"]);
  assert.deepEqual(agenda.overdue, [{ key: "DEMO-002", title: "Tarea 2", areaId: "general", status: "todo", due: "2026-12-01T23:00" }]);
});

test("archived tracks are hidden unless requested and deleted tracks never appear", async () => {
  const plans = [
    { areaId: "web", state: "archived", priority: 2, targetDate: "2026-12-04", version: 2, updatedBy: "alex", updatedAt: "2026-12-01T00:00:00Z" },
    { areaId: "pagos", state: "deleted", priority: 2, targetDate: "2026-12-05", version: 3, updatedBy: "alex", updatedAt: "2026-12-01T00:00:00Z" },
    { areaId: "general", state: "active", priority: 1, targetDate: "2026-12-03", version: 1, updatedBy: "alex", updatedAt: "2026-12-01T00:00:00Z" },
  ];
  const tickets = [ticket(1, "2026-12-03"), ticket(2, "2026-12-03", { areaId: "web" }), ticket(3, "2026-12-03", { areaId: "pagos" })];
  const service = calendarFixture("2026-12-02T12:00:00.000Z", "UTC", tickets, plans);
  const active = await service.calendar(service.query({ from: "2026-11-30", to: "2026-12-06" }));
  assert.deepEqual(active.tracks.map((track) => [track.id, track.state, track.tone]), [["general", "active", 0]]);
  assert.deepEqual(active.items.map((item) => item.kind === "track" ? `meta ${item.areaId}` : item.key), ["meta general", "DEMO-001"]);
  const all = await service.calendar(service.query({ from: "2026-11-30", to: "2026-12-06", includeArchived: "true" }));
  assert.deepEqual(all.tracks.map((track) => [track.id, track.state, track.tone]), [["general", "active", 0], ["web", "archived", 1]]);
  assert.deepEqual(all.items.map((item) => item.kind === "track" ? `meta ${item.areaId}` : item.key), ["meta general", "DEMO-001", "DEMO-002", "meta web"]);
  await assert.rejects(service.calendar(service.query({ from: "2026-11-30", to: "2026-12-06", areaId: "pagos" })), { code: "UNKNOWN_AREA" });
  assert.throws(() => service.query({ from: "2026-11-30", to: "2026-12-06", includeArchived: "yes" }), { code: "INVALID_INPUT" });
  assert.throws(() => service.query({ from: "2026-11-30", to: "2026-12-06", extra: 1 }), { code: "INVALID_INPUT" });
});
