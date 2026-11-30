import { test, expect } from "@playwright/test";

const app = "http://127.0.0.1:5174";
const member = { id: "sam", name: "Sam" };

/** Stateful fake API: tracks can be archived, restored and deleted; the summary follows their state. */
async function fakeTaski(page) {
  const writes = [];
  const tracks = [["general", "General"], ["pagos", "Pagos"], ["web", "Web"]].map(([id, label]) =>
    ({ id, label, state: "active", priority: 2, targetDate: null, version: 0, updatedBy: null, updatedAt: null }));
  const summaryOf = (track) => ({ id: track.id, label: track.label, priority: 2, targetDate: null, daysLeft: null, health: "none",
    done: 1, inReview: 0, remaining: 2, total: 3, percent: 33, next: null });
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request(), url = new URL(req.url()), method = req.method();
    const reply = (json, status = 200) => route.fulfill({ status, json });
    if (url.pathname.endsWith("/access")) return reply({ projectName: "Demo", brandName: "Taski", members: [member] });
    if (url.pathname.endsWith("/session")) return reply({ member, identityAssurance: "self_selected" });
    if (url.pathname.endsWith("/project")) return reply({ configVersion: 1, project: { name: "Demo", members: [member], defaultAreaId: "general",
      areas: tracks.map(({ id, label }) => ({ id, label })), statusLabels: { todo: "Pendiente" }, typeLabels: { feedback: "Feedback" } } });
    const match = /\/areas\/([^/]+)(?:\/(archive|restore))?$/.exec(url.pathname);
    if (match && method !== "GET") {
      const body = req.postDataJSON(); writes.push({ method, path: url.pathname, body });
      const track = tracks.find((entry) => entry.id === match[1]);
      track.state = match[2] === "archive" ? "archived" : match[2] === "restore" ? "active" : "deleted";
      track.version += 1;
      return reply({ areaId: track.id, version: track.version, changed: ["state"] });
    }
    if (url.pathname.endsWith("/areas")) return reply({ items: tracks.filter((track) => track.state !== "deleted") });
    if (url.pathname.endsWith("/summary")) return reply(url.search.includes("format=text") ? { today: "2026-11-30", text: "" } : {
      today: "2026-11-30", timezone: "UTC", totals: { done: 0, inReview: 0, remaining: 0, total: 0, percent: 0 }, feedbackOpen: 0,
      closedLast7Days: { count: 0, items: [] },
      tracks: tracks.filter((track) => track.state === "active").map(summaryOf),
      archived: tracks.filter((track) => track.state === "archived").map(summaryOf) });
    const ticket = { key: "DEMO-001", title: "Tarea en Web", status: "todo", assigneeId: null, highlighted: false, version: 1, areaId: "web", type: "task", prUrl: null, createdBy: "sam" };
    if (url.pathname.endsWith("/tickets")) return reply({ items: tracks.find((t) => t.id === "web").state === "deleted" ? [] : [ticket], nextCursor: null });
    return reply({ items: [], nextCursor: null });
  });
  return writes;
}

test("a track is archived from the summary, stays reachable with its tickets and comes back with Deshacer", async ({ page }, testInfo) => {
  const writes = await fakeTaski(page);
  await page.goto(app);
  const tracks = page.getByRole("region", { name: "Tracks" }).filter({ has: page.locator(".summary-track") });
  await expect(tracks.locator(".summary-track")).toHaveCount(3);
  // The default track offers no archive or delete.
  await expect(page.getByRole("group").filter({ hasText: "Acciones de General" })).toHaveCount(0);
  await expect(page.locator("summary[aria-label='Acciones de General']")).toHaveCount(0);

  await page.locator("summary[aria-label='Acciones de Web']").first().click();
  await page.getByRole("button", { name: "Archivar track" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Track «Web» archivado. Sus tickets siguen en él." })).toBeVisible();
  await expect(tracks.locator(".summary-track")).toHaveCount(2);
  await expect(page.locator(".sidebar-tracks__label")).toHaveText(["General", "Pagos"]);
  const archived = page.locator(".summary-archived");
  await archived.getByText("Tracks archivados").click();
  await expect(archived.getByRole("button", { name: "Web" })).toBeVisible();
  expect(writes[0]).toMatchObject({ method: "POST", path: "/api/v1/areas/web/archive", body: { expectedVersion: 0 } });
  await page.screenshot({ path: testInfo.outputPath("track-archived.png"), fullPage: true });

  // Its tickets remain, folded under an "Archivado" group; selectors no longer offer the track.
  await page.getByRole("button", { name: "Todo el equipo", exact: true }).click();
  const group = page.locator(".ticket-group--archived");
  await expect(group).toContainText("Archivado");
  await group.locator("summary").click();
  await expect(group.getByRole("button", { name: "Tarea en Web", exact: true })).toBeVisible();
  await expect(page.getByLabel("Área", { exact: true }).locator("option")).toHaveText(["Todas las áreas", "General", "Pagos"]);

  await page.getByRole("button", { name: "Resumen", exact: true }).click();
  await archived.getByText("Tracks archivados").click();
  await archived.getByRole("button", { name: "Restaurar" }).click();
  await expect(tracks.locator(".summary-track")).toHaveCount(3);
  expect(writes[1]).toMatchObject({ method: "POST", path: "/api/v1/areas/web/restore", body: { expectedVersion: 1 } });

  // Deshacer right after archiving restores with the next version.
  await page.locator("summary[aria-label='Acciones de Pagos']").first().click();
  await page.getByRole("button", { name: "Archivar track" }).click();
  await page.getByRole("status").filter({ hasText: "Track «Pagos» archivado" }).getByRole("button", { name: "Deshacer" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Track «Pagos» restaurado." })).toBeVisible();
  await expect(tracks.locator(".summary-track")).toHaveCount(3);
  expect(writes.slice(2).map((write) => [write.path, write.body.expectedVersion])).toEqual([["/api/v1/areas/pagos/archive", 0], ["/api/v1/areas/pagos/restore", 1]]);
});

test("deleting a track asks where its tickets go and returns to the summary", async ({ page }) => {
  const writes = await fakeTaski(page);
  await page.goto(`${app}/track/web`);
  await expect(page.getByRole("heading", { name: "Web", level: 1 })).toBeVisible();
  await page.locator("summary[aria-label='Acciones de Web']").first().click();
  await page.getByRole("button", { name: "Eliminar track…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "¿Eliminar el track «Web»?" });
  await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeFocused();
  const target = dialog.getByLabel("Mover sus tickets a");
  await expect(target).toHaveValue("general");
  await expect(target.locator("option")).toHaveText(["General", "Pagos"]);
  await target.selectOption("pagos");
  await dialog.getByRole("button", { name: "Eliminar y mover" }).click();
  await expect(page).toHaveURL(`${app}/`);
  await expect(page.getByRole("status").filter({ hasText: "Track «Web» eliminado. Sus tickets están ahora en «Pagos»." })).toBeVisible();
  await expect(page.locator(".sidebar-tracks__label")).toHaveText(["General", "Pagos"]);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ method: "DELETE", path: "/api/v1/areas/web", body: { expectedVersion: 0, moveTo: "pagos" } });
  expect(writes[0].body.idempotencyKey).toMatch(/^[0-9a-f]{32}$/);
});
