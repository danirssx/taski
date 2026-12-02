import assert from "node:assert/strict";
import test from "node:test";
import { addMonths, isDate, monthGrid, moveDue, monthTitle, viewRange, weekTitle, weekdayShortDay } from "../src/web/app/calendar/dates.ts";
import { gridTarget, moveOffset } from "../src/web/app/calendar/calendar-keys.ts";

test("web calendar days follow the core rules: Monday weeks, 42-day months and leap years", () => {
  const grid = monthGrid("2026-12-17");
  assert.equal(grid.length, 42);
  assert.equal(grid[0], "2026-11-30");
  assert.equal(grid[41], "2027-01-10");
  assert.equal(monthGrid("2028-02-10")[0], "2028-01-31");
  assert.ok(monthGrid("2028-02-10").includes("2028-02-29"));
  assert.equal(isDate("2028-02-29"), true);
  assert.equal(isDate("2027-02-29"), false);
  assert.equal(isDate("2026-13-01"), false);
  assert.deepEqual(viewRange("week", "2026-12-06"), { from: "2026-11-30", to: "2026-12-06" });
  assert.deepEqual(viewRange("agenda", "2026-12-02"), { from: "2026-12-02", to: "2027-01-05" });
  assert.equal(monthTitle("2026-12-02"), "Diciembre 2026");
  assert.equal(weekTitle("2026-12-02"), "30 nov – 6 dic 2026");
  assert.equal(weekdayShortDay("2026-12-04"), "viernes 4 dic");
});

test("months clamp to their last day and moves keep the time", () => {
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15");
  assert.equal(addMonths("2027-01-15", -1), "2026-12-15");
  assert.equal(moveDue("2026-12-03T10:00", "2026-12-04"), "2026-12-04T10:00");
  assert.equal(moveDue("2026-12-03", "2026-12-04"), "2026-12-04");
});

test("grid keys move by day, week and month; Alt + arrows give the move offset", () => {
  assert.equal(gridTarget("ArrowRight", "2026-12-31", "month"), "2027-01-01");
  assert.equal(gridTarget("ArrowUp", "2026-12-02", "month"), "2026-11-25");
  assert.equal(gridTarget("Home", "2026-12-02", "month"), "2026-11-30");
  assert.equal(gridTarget("End", "2026-12-02", "month"), "2026-12-06");
  assert.equal(gridTarget("PageDown", "2026-01-31", "month"), "2026-02-28");
  assert.equal(gridTarget("PageDown", "2026-12-02", "week"), "2026-12-09");
  assert.equal(gridTarget("x", "2026-12-02", "month"), undefined);
  assert.equal(moveOffset("ArrowLeft"), -1);
  assert.equal(moveOffset("ArrowDown"), 7);
  assert.equal(moveOffset("Enter"), undefined);
});
