import assert from "node:assert/strict";
import test from "node:test";
import { escapeText, foldLine, toIcs, zonedInstant } from "../src/adapters/http/ics.ts";

const octets = (line) => new TextEncoder().encode(line).length;

test("text is escaped and long lines fold at 75 octets without splitting characters", () => {
  assert.equal(escapeText("Pagos, cobros; notas\\n\nnueva"), "Pagos\\, cobros\\; notas\\\\n\\nnueva");
  const line = `SUMMARY:${"Conciliación ✓ ".repeat(12)}`;
  const folded = foldLine(line).split("\r\n");
  assert.ok(folded.length > 1);
  for (const part of folded) assert.ok(octets(part) <= 75, part);
  assert.ok(folded.slice(1).every((part) => part.startsWith(" ")));
  assert.equal(folded.map((part, index) => index ? part.slice(1) : part).join(""), line);
  assert.equal(foldLine("VERSION:2.0"), "VERSION:2.0");
});

test("local times become UTC instants of the installation's time zone, daylight saving included", () => {
  assert.equal(new Date(zonedInstant("2026-12-04", "10:00", "America/Caracas")).toISOString(), "2026-12-04T14:00:00.000Z");
  assert.equal(new Date(zonedInstant("2026-12-04", "22:30", "America/Caracas")).toISOString(), "2026-12-05T02:30:00.000Z");
  assert.equal(new Date(zonedInstant("2026-07-01", "09:00", "Europe/Madrid")).toISOString(), "2026-07-01T07:00:00.000Z");
  assert.equal(new Date(zonedInstant("2026-01-15", "09:00", "Europe/Madrid")).toISOString(), "2026-01-15T08:00:00.000Z");
  assert.equal(new Date(zonedInstant("2026-12-04", "10:00", "UTC")).toISOString(), "2026-12-04T10:00:00.000Z");
  // 02:30 does not exist on 2026-03-08 in New York; it lands in the hour after the jump.
  assert.equal(new Date(zonedInstant("2026-03-08", "02:30", "America/New_York")).toISOString(), "2026-03-08T07:30:00.000Z");
});

test("a calendar serializes as iCalendar with date events, timed events, target dates and stable identities", () => {
  const calendar = { today: "2026-12-02", timezone: "America/Caracas", from: "2026-11-25", to: "2027-01-31", overdue: [], truncated: false,
    tracks: [{ id: "pagos", label: "Pagos", state: "active", tone: 2, targetDate: "2026-12-18", version: 4 }],
    items: [
      { kind: "track", areaId: "pagos", label: "Pagos", date: "2026-12-18", version: 4 },
      { kind: "ticket", key: "DEMO-012", title: "Conciliar transferencias, banco; caja", status: "todo", type: "task", areaId: "pagos",
        assigneeId: null, highlighted: false, due: "2026-12-04T10:00", date: "2026-12-04", time: "10:00", version: 3 },
      { kind: "ticket", key: "DEMO-013", title: "Cerrar mes", status: "done", type: "task", areaId: "pagos",
        assigneeId: null, highlighted: false, due: "2026-12-31", date: "2026-12-31", time: null, version: 7 },
    ] };
  const ics = toIcs(calendar, { name: "Taski · Proyecto demo", baseUrl: "https://taski.example", host: "taski.example",
    now: "2026-12-02T15:00:00.000Z", statusLabels: { todo: "Pendiente", done: "Hecho" } });
  assert.ok(ics.endsWith("\r\n"));
  assert.ok(!/[^\r]\n/.test(ics), "every line ends in CRLF");
  const lines = ics.replace(/\r\n /g, "").split("\r\n");
  assert.equal(lines[0], "BEGIN:VCALENDAR");
  assert.ok(lines.includes("X-WR-CALNAME:Taski · Proyecto demo"));
  assert.ok(lines.includes("UID:DEMO-012@taski.example"));
  assert.ok(lines.includes("SEQUENCE:3"));
  assert.ok(lines.includes("DTSTART:20261204T140000Z"));
  assert.ok(lines.includes("DTEND:20261204T143000Z"));
  assert.ok(lines.includes("SUMMARY:Conciliar transferencias\\, banco\\; caja · DEMO-012"));
  assert.ok(lines.includes("URL:https://taski.example/t/DEMO-012"));
  assert.ok(lines.includes("DTSTART;VALUE=DATE:20261231"));
  assert.ok(lines.includes("DTEND;VALUE=DATE:20270101"));
  assert.ok(lines.includes("SUMMARY:✓ Cerrar mes · DEMO-013"));
  assert.ok(lines.includes("UID:track-pagos@taski.example"));
  assert.ok(lines.includes("SUMMARY:◆ Pagos · fecha meta"));
  assert.ok(lines.includes("DTSTART;VALUE=DATE:20261218"));
  assert.equal(lines.filter((line) => line === "BEGIN:VEVENT").length, 3);
  assert.equal(lines.at(-2), "END:VCALENDAR");
});
