import { test, expect } from "@playwright/test";

const app = "http://127.0.0.1:5174";
async function enter(page) {
  await page.goto(app);
  await page.getByRole("radio", { name: "Sam", exact: true }).check();
  await page.getByLabel("Código del equipo").fill("browser-fixture-only");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Resumen", level: 1 })).toBeVisible();
}

test("Ctrl/⌘K searches tickets on the server and opens the chosen one with the keyboard", async ({ page }, testInfo) => {
  await enter(page);
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Ir a un track o ticket" });
  const input = dialog.getByRole("combobox", { name: "Buscar track o ticket" });
  await expect(input).toBeFocused();
  await expect(dialog.getByRole("group", { name: "Tracks" }).getByRole("option")).toHaveCount(2);
  await expect(dialog).toContainText("Escribe para buscar tareas y feedback");

  await input.fill("fixture 18");
  const tickets = dialog.getByRole("group", { name: "Tareas y feedback" }).getByRole("option");
  await expect(tickets).toHaveCount(1);
  await expect(tickets.first()).toContainText("DEMO-018");
  await expect(dialog.getByRole("group", { name: "Tracks" })).toHaveCount(0);
  await expect(tickets.first()).toHaveAttribute("aria-selected", "true");
  await expect(input).toHaveAttribute("aria-activedescendant", await tickets.first().getAttribute("id"));
  await page.screenshot({ path: testInfo.outputPath("go-to.png") });
  // Digits typed in the palette search, they do not open tracks.
  await input.press("2");
  await expect(page).toHaveURL(`${app}/`);
  await input.press("Backspace");
  await input.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(`${app}/t/DEMO-018`);
  await expect(page.getByRole("region", { name: "Fixture 18", exact: true })).toBeVisible();

  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("zzz-sin-coincidencias");
  await expect(dialog).toContainText("Sin coincidencias para «zzz-sin-coincidencias».");
});

test("the sidebar trigger opens tracks with arrows and Escape returns focus", async ({ page }) => {
  await enter(page);
  const trigger = page.getByRole("button", { name: /Buscar o ir a…/ });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Ir a un track o ticket" });
  const input = dialog.getByRole("combobox");
  const options = dialog.getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowUp");
  await input.press("ArrowUp");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await input.fill("WE");
  await expect(dialog.getByRole("group", { name: "Tracks" }).getByRole("option")).toHaveCount(1);
  await expect(dialog.getByRole("group", { name: "Tracks" }).getByRole("option")).toContainText("Web");
  await input.press("Enter");
  await expect(page).toHaveURL(`${app}/track/web`);
  await expect(page.getByRole("heading", { name: "Web", level: 1 })).toBeVisible();
});

test("on a phone the search button opens the same palette", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app);
  await page.getByRole("radio", { name: "Sam", exact: true }).check();
  await page.getByLabel("Código del equipo").fill("browser-fixture-only");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  const button = page.getByRole("button", { name: "Buscar o ir a", exact: true });
  await expect(button).toBeVisible();
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Ir a un track o ticket" });
  await dialog.getByRole("combobox").fill("general");
  await dialog.getByRole("option", { name: /General/ }).click();
  await expect(page).toHaveURL(`${app}/track/general`);
});

test("with many tracks the palette shows its results at full height", async ({ page }, testInfo) => {
  const member = { id: "alex", name: "Alex" };
  const labels = ["iOS", "Web", "Pagos", "Reparto por unidad", "Limpieza iOS", "Release / App Store", "Rendimiento y concurrencia", "Identidad en mesa", "Infraestructura", "General"];
  const tracks = labels.map((label, i) => ({ id: `t${i}`, label, priority: 2, targetDate: null, daysLeft: null, health: "none",
    done: i, inReview: 0, remaining: 5, total: i + 5, percent: Math.round(i / (i + 5) * 100), next: null }));
  const ticket = { key: "DEMO-362", title: "iOS · Contrato de la Live Activity", status: "todo", assigneeId: null, highlighted: false, version: 1, areaId: "t0", type: "task", prUrl: null, createdBy: "alex" };
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const reply = (json) => route.fulfill({ json });
    if (url.pathname.endsWith("/access")) return reply({ projectName: "Demo", brandName: "Taski", members: [member] });
    if (url.pathname.endsWith("/session")) return reply({ member, identityAssurance: "self_selected" });
    if (url.pathname.endsWith("/project")) return reply({ configVersion: 1, project: { name: "Demo", members: [member], areas: labels.map((label, i) => ({ id: `t${i}`, label })), statusLabels: { todo: "Pendiente" }, typeLabels: { feedback: "Feedback" } } });
    if (url.pathname.endsWith("/summary")) return reply(url.search.includes("format=text") ? { today: "2026-11-30", text: "" }
      : { today: "2026-11-30", timezone: "UTC", totals: { done: 0, inReview: 0, remaining: 0, total: 0, percent: 0 }, feedbackOpen: 0, closedLast7Days: { count: 0, items: [] }, tracks });
    if (url.pathname.endsWith("/tickets")) return reply({ items: url.searchParams.get("query") ? [ticket] : [], nextCursor: null });
    return reply({ items: [] });
  });
  await page.goto(app);
  await expect(page.getByRole("heading", { name: "Resumen", level: 1 })).toBeVisible();
  // Long names are cut with an ellipsis; every track keeps its mini bar and percentage inside the sidebar.
  const list = await page.locator(".sidebar-tracks ul").boundingBox();
  for (const percent of await page.locator(".sidebar-tracks__percent").all()) {
    const box = await percent.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(list.x + list.width + 1);
  }
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Ir a un track o ticket" });
  const results = dialog.getByRole("listbox", { name: "Resultados" });
  await expect(dialog.getByRole("option")).toHaveCount(10);
  // The list takes real height (several rows), not a sliver that only scrolls.
  expect((await results.boundingBox()).height).toBeGreaterThan(200);
  await dialog.getByRole("combobox").fill("iOS");
  await expect(dialog.getByRole("group", { name: "Tracks" }).getByRole("option")).toHaveCount(2);
  await expect(dialog.getByRole("group", { name: "Tareas y feedback" }).getByRole("option")).toHaveCount(1);
  for (const option of await dialog.getByRole("option").all()) await expect(option).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("go-to-many.png") });
});
