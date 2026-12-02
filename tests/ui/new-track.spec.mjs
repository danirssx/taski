import { test, expect } from "@playwright/test";

const app = "http://127.0.0.1:5174";
const member = { id: "sam", name: "Sam" };

/**
 * Fake API where the project keeps the configured areas and `/areas` is the full track list:
 * PATCH with expectedVersion 0, a new ID and a label creates a track; a label on an existing track renames it.
 */
async function fakeTaski(page) {
  const writes = [];
  const configured = [["general", "General"], ["pagos", "Pagos"]];
  const tracks = configured.map(([id, label]) =>
    ({ id, label, state: "active", priority: 2, targetDate: null, version: 0, updatedBy: null, updatedAt: null }));
  const summaryOf = (track) => ({ id: track.id, label: track.label, priority: track.priority, targetDate: null, daysLeft: null, health: "none",
    done: 0, inReview: 0, remaining: 1, total: 1, percent: 0, next: null });
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request(), url = new URL(req.url()), method = req.method();
    const reply = (json, status = 200) => route.fulfill({ status, json });
    if (url.pathname.endsWith("/access")) return reply({ projectName: "Demo", brandName: "Taski", members: [member] });
    if (url.pathname.endsWith("/session")) return reply({ member, identityAssurance: "self_selected" });
    if (url.pathname.endsWith("/project")) return reply({ configVersion: 1, project: { name: "Demo", members: [member], defaultAreaId: "general",
      areas: configured.map(([id, label]) => ({ id, label })), statusLabels: { todo: "Pendiente" }, typeLabels: { feedback: "Feedback" } } });
    const match = /\/areas\/([^/]+)$/.exec(url.pathname);
    if (match && method === "PATCH") {
      const body = req.postDataJSON(); writes.push({ path: url.pathname, body });
      const track = tracks.find((entry) => entry.id === match[1]);
      // "antiguo" stands for the ID of a deleted track: still taken.
      if (match[1] === "antiguo" || (track && body.expectedVersion === 0 && track.version !== 0)) return reply({ error: { code: "AREA_EXISTS", message: "Taken" } }, 409);
      if (!track && body.expectedVersion === 0 && body.label) {
        tracks.push({ id: match[1], label: body.label, state: "active", priority: 2, targetDate: null, version: 1, updatedBy: "sam", updatedAt: "2026-11-30T12:00:00Z" });
        return reply({ areaId: match[1], version: 1, changed: ["created", "label"] });
      }
      if (!track) return reply({ error: { code: "UNKNOWN_AREA", message: "Unknown" } }, 400);
      Object.assign(track, body.label ? { label: body.label } : {}, { version: track.version + 1 });
      return reply({ areaId: track.id, version: track.version, changed: ["label"] });
    }
    if (url.pathname.endsWith("/areas")) return reply({ items: tracks });
    if (url.pathname.endsWith("/summary")) return reply(url.search.includes("format=text") ? { today: "2026-11-30", text: "" } : {
      today: "2026-11-30", timezone: "UTC", totals: { done: 0, inReview: 0, remaining: 0, total: 0, percent: 0 }, feedbackOpen: 0,
      closedLast7Days: { count: 0, items: [] }, tracks: tracks.map(summaryOf), archived: [] });
    const ticket = { key: "DEMO-001", title: "Preparar la agenda", status: "todo", assigneeId: null, highlighted: false, version: 1,
      areaId: "agenda", type: "task", prUrl: null, createdBy: "sam" };
    if (url.pathname.endsWith("/tickets")) return reply({ items: tracks.some((t) => t.id === "agenda") ? [ticket] : [], nextCursor: null });
    return reply({ items: [], nextCursor: null });
  });
  return { writes, tracks };
}

test("a person creates a track from the sidebar with a generated ID, then renames it in the track view", async ({ page }, testInfo) => {
  const { writes } = await fakeTaski(page);
  await page.goto(app);
  await expect(page.locator(".sidebar-tracks__label")).toHaveText(["General", "Pagos"]);
  await page.locator(".sidebar-tracks").getByRole("button", { name: "Nuevo track" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo track" });
  await dialog.getByLabel("Nombre").fill("Pagos de diciembre");
  await expect(dialog.getByLabel("ID")).toHaveValue("pagos-de-diciembre");
  await page.screenshot({ path: testInfo.outputPath("new-track.png") });

  // A listed ID is caught before sending; an ID kept by a deleted track comes back as AREA_EXISTS. Edited IDs stay as typed.
  await dialog.getByLabel("ID").fill("pagos");
  await dialog.getByRole("button", { name: "Crear track" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Ya existe un track con ese ID. Elige otro.");
  expect(writes).toHaveLength(0);
  await dialog.getByLabel("ID").fill("antiguo");
  await dialog.getByRole("button", { name: "Crear track" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Ya existe un track con ese ID. Elige otro.");
  await expect(dialog.getByLabel("ID")).toHaveValue("antiguo");
  await dialog.getByLabel("ID").fill("cobros");
  await dialog.getByRole("button", { name: "Crear track" }).click();
  await expect(page).toHaveURL(`${app}/track/cobros`);
  await expect(page.getByRole("heading", { name: "Pagos de diciembre", level: 1 })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Track «Pagos de diciembre» creado." })).toBeVisible();
  await expect(page.locator(".sidebar-tracks__label")).toHaveText(["General", "Pagos", "Pagos de diciembre"]);
  expect(writes.map((write) => [write.path, write.body.expectedVersion, write.body.label])).toEqual([
    ["/api/v1/areas/antiguo", 0, "Pagos de diciembre"], ["/api/v1/areas/cobros", 0, "Pagos de diciembre"]]);
  expect(writes[0].body.idempotencyKey).not.toBe(writes[1].body.idempotencyKey);

  await page.getByRole("button", { name: "Editar nombre, prioridad y fecha de Pagos de diciembre" }).click();
  const form = page.getByRole("form", { name: "Plan de Pagos de diciembre" });
  await form.getByLabel("Nombre").fill("Cobros");
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("heading", { name: "Cobros", level: 1 })).toBeVisible();
  expect(writes.at(-1)).toMatchObject({ path: "/api/v1/areas/cobros", body: { expectedVersion: 1, label: "Cobros" } });
  expect(writes.at(-1).body).not.toHaveProperty("priority");
});

test("a track created by an agent shows up in labels and selectors without a new configuration", async ({ page }) => {
  const { tracks } = await fakeTaski(page);
  tracks.push({ id: "agenda", label: "Agenda", state: "active", priority: 2, targetDate: null, version: 1, updatedBy: "alex", updatedAt: "2026-11-30T12:00:00Z" });
  await page.addInitScript(() => localStorage.setItem("taski.ticketGrouping", "area"));
  await page.goto(app);
  await expect(page.locator(".sidebar-tracks__label")).toHaveText(["General", "Pagos", "Agenda"]);
  await page.getByRole("button", { name: "Todo el equipo", exact: true }).click();
  await expect(page.getByLabel("Área", { exact: true }).locator("option")).toHaveText(["Todas las áreas", "General", "Pagos", "Agenda"]);
  await expect(page.getByRole("region", { name: "Agenda", exact: true }).getByRole("button", { name: "Preparar la agenda", exact: true })).toBeVisible();
});

test("on a phone, Nuevo track sits next to the track list with a 44 px target", async ({ page }) => {
  await fakeTaski(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app);
  await page.getByRole("button", { name: "Resumen", exact: true }).click();
  const button = page.locator(".summary-section").filter({ has: page.locator("#summary-tracks") }).getByRole("button", { name: "Nuevo track" });
  await expect(button).toBeVisible();
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(page.getByRole("dialog", { name: "Nuevo track" }).getByLabel("Nombre")).toBeFocused();
});
