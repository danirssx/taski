import { test, expect } from "@playwright/test";

const app = "http://127.0.0.1:5174";
const api = (page, path, method = "GET", data) => page.request.fetch(`${app}/api/v1/${path}`, { method, ...(data ? { data } : {}) });
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const cell = (page, date) => page.locator(`[role="gridcell"][data-date="${date}"]`);

async function signIn(page, member = "Sam") {
  await page.goto(app);
  await page.getByRole("radio", { name: member, exact: true }).check();
  await page.getByLabel("Código del equipo").fill("browser-fixture-only");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Calendario", exact: true })).toBeVisible();
}
/** The installation's today; tickets are seeded around it so the test does not depend on the browser's clock. */
async function today(page) { return (await (await api(page, "summary")).json()).today; }
const created = [];
async function seed(page, title, extra) {
  const response = await api(page, "tickets", "POST", { title, idempotencyKey: `cal-${title}`, ...extra });
  expect(response.ok()).toBe(true);
  const { key } = await response.json();
  created.push(key);
  return key;
}
async function ticket(page, key) { return (await (await api(page, `tickets/${key}?view=full`)).json()).ticket; }

// Other specs count the most recent tasks of the shared fixture, so the calendar removes what it created.
test.afterEach(async ({ page }) => {
  for (const key of created.splice(0)) {
    const current = await ticket(page, key);
    if (current) await api(page, `tickets/${key}`, "DELETE", { expectedVersion: current.version, idempotencyKey: `cal-delete-${key}` });
  }
});

test("the month shows due tickets, overdue work and track target dates; filters persist", async ({ page }, testInfo) => {
  await signIn(page);
  const day = await today(page);
  const suffix = testInfo.project.name;
  const due = `Cierre de caja · ${suffix}`, late = `Conciliar transferencias · ${suffix}`;
  await seed(page, due, { areaId: "web", due: `${day}T10:00` });
  await seed(page, late, { areaId: "general", due: addDays(day, -3) });
  await page.getByRole("button", { name: "Calendario", exact: true }).click();
  await expect(page).toHaveURL(`${app}/calendario`);
  await expect(page.getByRole("heading", { name: "Calendario", level: 1 })).toBeVisible();
  const todayCell = cell(page, day);
  await expect(todayCell).toHaveAttribute("aria-selected", "true");
  await expect(todayCell.getByRole("button", { name: new RegExp(`${due} · Web · 10:00`) })).toBeVisible();
  const lateSection = page.getByRole("region", { name: /Atrasado/ });
  await expect(lateSection.getByRole("button", { name: new RegExp(`${late} · General · todo el día · atrasada`) })).toBeVisible();

  await page.getByRole("group", { name: "Tracks visibles" }).getByRole("button", { name: "Web" }).click();
  await expect(todayCell.getByRole("button", { name: new RegExp(due) })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("group", { name: "Tracks visibles" }).getByRole("button", { name: "Web" })).toHaveAttribute("aria-pressed", "false");
  await expect(cell(page, day).getByRole("button", { name: new RegExp(due) })).toHaveCount(0);
  await page.getByRole("button", { name: "Mostrar todos" }).click();
  await expect(cell(page, day).getByRole("button", { name: new RegExp(due) })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("calendar-month.png"), fullPage: true });
});

test("keyboard: arrows move between days, N creates on the focused day and M/S/A switch views", async ({ page }, testInfo) => {
  await signIn(page);
  const day = await today(page);
  const tomorrow = addDays(day, 1);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Buscar track o ticket" }).fill("cal");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${app}/calendario`);
  await expect(page.getByRole("grid", { name: "Mes" })).toBeVisible();
  await page.goto(`${app}/calendario?vista=mes`);
  await cell(page, day).focus();
  await page.keyboard.press("ArrowRight");
  await expect(cell(page, tomorrow)).toBeFocused();
  await expect(page).toHaveURL(`${app}/calendario?vista=mes&fecha=${tomorrow}`);
  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: /^Nueva tarea · / });
  await expect(dialog).toBeVisible();
  const title = `Enviar recordatorio de pago · ${testInfo.project.name}`;
  await dialog.getByLabel("Título").fill(title);
  await dialog.getByLabel("Track").selectOption("web");
  await dialog.getByLabel("Hora (opcional)").fill("09:30");
  await dialog.getByRole("button", { name: "Crear tarea" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".cal-toast")).toContainText(`«${title}» creada`);
  await expect(cell(page, tomorrow).getByRole("button", { name: new RegExp(title) })).toBeVisible();
  const listed = await (await api(page, `tickets?dueFrom=${tomorrow}&dueTo=${tomorrow}&order=due&limit=50`)).json();
  const made = listed.items.find((item) => item.title === title);
  expect(made).toMatchObject({ due: `${tomorrow}T09:30` });
  created.push(made.key);

  await page.keyboard.press("t");
  await expect(page).toHaveURL(`${app}/calendario?vista=mes&fecha=${day}`);
  await page.keyboard.press("s");
  await expect(page.getByRole("grid", { name: "Semana" })).toBeVisible();
  await expect(page).toHaveURL(/vista=semana/);
  await page.keyboard.press("a");
  await expect(page.getByRole("heading", { name: /^Hoy · / })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("grid", { name: "Semana" })).toBeVisible();
});

test("dragging keeps the time and can be undone; a version conflict reverts and explains", async ({ page }, testInfo) => {
  await signIn(page);
  const day = await today(page);
  const tomorrow = addDays(day, 1);
  const title = `Revisar contrato del proveedor · ${testInfo.project.name}`;
  const key = await seed(page, title, { areaId: "general", due: `${day}T10:00` });
  await page.goto(`${app}/calendario?vista=semana&fecha=${day}`);
  const chip = cell(page, day).getByRole("button", { name: new RegExp(title) });
  await expect(chip).toBeVisible();
  // In the week view the next day can be in the next week; use the day before when today is Sunday.
  const target = (await cell(page, tomorrow).count()) ? tomorrow : addDays(day, -1);
  const from = await chip.boundingBox(), to = await cell(page, target).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await expect(cell(page, target)).toHaveAttribute("data-over", "true");
  await page.mouse.up();
  await expect(page.locator(".cal-toast")).toContainText(`«${title}» pasó al`);
  await expect(page.locator(".cal-toast")).toContainText(", 10:00");
  await expect(cell(page, target).getByRole("button", { name: new RegExp(title) })).toBeVisible();
  await expect.poll(async () => (await ticket(page, key)).due).toBe(`${target}T10:00`);

  await page.locator(".cal-toast").getByRole("button", { name: "Deshacer" }).click();
  await expect.poll(async () => (await ticket(page, key)).due).toBe(`${day}T10:00`);
  await expect(cell(page, day).getByRole("button", { name: new RegExp(title) })).toBeVisible();

  // Someone else edits the ticket while this page still holds the old version.
  const current = await ticket(page, key);
  const changed = await api(page, `tickets/${key}`, "PATCH", { expectedVersion: current.version, idempotencyKey: `cal-other-${testInfo.project.name}`, changes: { title: `${title} (v2)` } });
  expect(changed.ok()).toBe(true);
  const again = await cell(page, day).getByRole("button", { name: new RegExp(title) }).boundingBox();
  await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(".cal-toast")).toContainText("cambió mientras lo movías");
  await expect(cell(page, day).getByRole("button", { name: new RegExp(`${title} \\(v2\\)`) })).toBeVisible();
  expect((await ticket(page, key)).due).toBe(`${day}T10:00`);

  // Keyboard alternative: Alt + → on the item in the day panel moves it one day.
  await cell(page, day).click();
  const panelItem = page.locator("#calendar-day").getByRole("button", { name: new RegExp(`^\\S+ · ${title} \\(v2\\) · `) });
  await panelItem.focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(async () => (await ticket(page, key)).due).toBe(`${tomorrow}T10:00`);
});

test.describe("on an iPhone in the dark theme", () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: "dark", hasTouch: true, isMobile: true });

  test("the agenda is the default view, readable and usable with touch", async ({ page }, testInfo) => {
    await signIn(page, "Taylor");
    const day = await today(page);
    const title = `Llamar al banco · ${testInfo.project.name}`;
    const key = await seed(page, title, { areaId: "web", due: `${addDays(day, 2)}T16:00` });
    await page.goto(`${app}/calendario`);
    await expect(page.getByRole("heading", { name: /^Hoy · / })).toBeVisible();
    const row = page.locator(".cal-agenda__row").filter({ hasText: title });
    await expect(row).toContainText("Web · ");
    await expect(row).toContainText("16:00");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const background = await row.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(background).not.toBe("rgb(255, 255, 255)");
    const fab = page.getByRole("button", { name: "Nueva tarea" });
    await expect(fab).toBeVisible();
    expect((await fab.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: testInfo.outputPath("calendar-agenda-iphone.png"), fullPage: true });

    await row.getByRole("button", { name: `Cambiar fecha de ${title}` }).tap();
    const dialog = page.getByRole("dialog", { name: `Cambiar fecha · ${title}` });
    await dialog.getByLabel("Fecha de entrega").fill(addDays(day, 3));
    await dialog.getByRole("button", { name: "Guardar" }).tap();
    await expect(page.locator(".cal-toast")).toContainText(`«${title}» pasó al`);
    await expect.poll(async () => (await ticket(page, key)).due).toBe(`${addDays(day, 3)}T16:00`);
  });
});

test("a track target date is a dashed ◆ item that moves through update_area", async ({ page }) => {
  await signIn(page);
  const day = await today(page);
  const target = addDays(day, 2), next = addDays(day, 3);
  let patched;
  // The fixture's tracks are shared with other specs, so this test answers the calendar and the track update itself.
  await page.route("**/api/v1/calendar?**", (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: {
      today: day, timezone: "UTC", from: url.searchParams.get("from"), to: url.searchParams.get("to"),
      tracks: [{ id: "general", label: "General", state: "active", tone: 0, targetDate: patched ? next : target, version: patched ? 4 : 3 },
        { id: "web", label: "Web", state: "active", tone: 1, targetDate: null, version: 1 }],
      items: [{ kind: "track", areaId: "general", label: "General", date: patched ? next : target, version: patched ? 4 : 3 }],
      overdue: [], truncated: false,
    } });
  });
  await page.route("**/api/v1/areas/general", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    patched = route.request().postDataJSON();
    return route.fulfill({ json: { areaId: "general", version: 4, changed: ["targetDate"] } });
  });
  await page.goto(`${app}/calendario?vista=mes&fecha=${day}`);
  const meta = cell(page, target).getByRole("button", { name: "Fecha meta de General" });
  await expect(meta).toContainText("Meta · General");
  await expect(page.getByRole("region", { name: "Fechas meta de tracks" })).toContainText("General");
  const from = await meta.boundingBox(), to = await cell(page, next).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(".cal-toast")).toContainText("La fecha meta de General pasó al");
  expect(patched).toMatchObject({ expectedVersion: 3, targetDate: next });
  await expect(cell(page, next).getByRole("button", { name: "Fecha meta de General" })).toBeVisible();
  await cell(page, next).getByRole("button", { name: "Fecha meta de General" }).click();
  await expect(page).toHaveURL(`${app}/track/general`);
});

test("Suscribirse creates a secret ICS link shown once, lists it by name and revokes it", async ({ page }, testInfo) => {
  await signIn(page);
  await page.goto(`${app}/calendario?vista=mes`);
  const open = page.getByRole("button", { name: "Suscribirse" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Ver Taski en tu calendario" });
  await expect(dialog).toContainText("desde 7 días atrás hasta 60 días adelante");
  const label = `iPhone · ${testInfo.project.name}`;
  await dialog.getByLabel("Nombre del dispositivo (opcional)").fill(label);
  await dialog.getByRole("button", { name: "Crear enlace" }).click();
  await expect(dialog.getByRole("heading", { name: "Enlace nuevo · se muestra solo esta vez" })).toBeVisible();
  const webcal = await dialog.getByLabel("Enlace de suscripción").inputValue();
  expect(webcal).toMatch(/^webcal:\/\/.+\/api\/v1\/calendar\/feeds\/[a-f0-9]{64}\.ics$/);
  await expect(dialog.getByRole("link", { name: "Abrir en Apple Calendar" })).toHaveAttribute("href", webcal);
  await expect(dialog.getByRole("link", { name: "Añadir a Google Calendar" })).toHaveAttribute("href", `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`);
  await expect(dialog.getByRole("region", { name: "Enlaces activos" })).toContainText(label);
  const path = new URL(webcal.replace(/^webcal:/, "http:")).pathname;
  const feed = await page.request.get(`${app}${path}`);
  expect(feed.status()).toBe(200);
  expect(await feed.text()).toContain("BEGIN:VCALENDAR");
  await page.screenshot({ path: testInfo.outputPath("calendar-feeds.png") });

  await dialog.getByRole("button", { name: `Revocar ${label}` }).click();
  await expect(dialog.getByRole("region", { name: "Enlaces activos" })).not.toContainText(label);
  await expect(dialog.getByRole("heading", { name: "Enlace nuevo · se muestra solo esta vez" })).toBeHidden();
  expect((await page.request.get(`${app}${path}`)).status()).toBe(404);
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});
