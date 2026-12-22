import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Mistakes found while going through the whole app (2026-12-22).
test("bedrag met een punt voor duizend, en eerst vragen voor het verwijderen", async ({ page }) => {
  const name = `Robot ${Date.now()}`;
  await login(page, "admin@e2e.test");
  await page.goto("/tournaments");
  const org = await page.locator("[name=org]").evaluate((el) =>
    el instanceof HTMLSelectElement ? [...el.options].find((o) => o.text.includes("TTC E2E"))!.value : (el as HTMLInputElement).value,
  );
  await page.goto(`/org/club/${org.split(":")[1]}/material`);
  const form = page.locator("form").filter({ has: page.locator("[name=value]") }).filter({ hasNot: page.locator("[name=id]") }).first();
  await form.evaluate((f) => f.closest("details")?.setAttribute("open", ""));
  await form.locator("[name=name]").fill(name);
  await form.locator("[name=value]").fill("1.250");
  await form.locator("[name=value]").press("Enter");
  await expect(page.getByText("Bewaard.")).toBeVisible();
  const row = page.locator("main details.card").filter({ hasText: name });

  await row.locator("summary").click();
  await expect(row.locator("[name=value]")).toHaveValue("1250,00");
  const remove = row.getByRole("button", { name: "Verwijderen" });
  page.once("dialog", (d) => d.dismiss());
  await remove.click();
  await page.reload();
  await expect(page.getByText(name).first()).toBeVisible();
  await row.locator("summary").click();
  page.once("dialog", (d) => d.accept());
  await remove.click();
  await expect(page.getByText(name)).toHaveCount(0);
});

test("aanwezigheid blijft bewaard als de server het even niet kan", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/trainings");
  await page.locator('a[href^="/trainings/"]').filter({ hasText: "Jeugd A" }).first().click();
  await expect(page).toHaveURL(/\/trainings\/[0-9a-f-]{36}$/);
  await page.goto(`${new URL(page.url()).pathname}/evaluate`);
  await page.route("**/api/offline-sync", (r) => r.fulfill({ status: 503, json: { ok: false } }));
  const select = page.locator("#attendance select").first();
  await select.selectOption("excused");
  await expect(page.getByText(/bewaard op je gsm/).first()).toBeVisible();
  const waiting = () => page.evaluate(() => JSON.parse(localStorage.getItem("offline-queue-v1") ?? "[]").length);
  expect(await waiting()).toBe(1);
  // Trying again while the server is still down does not throw it away.
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(500);
  expect(await waiting()).toBe(1);

  await page.unroute("**/api/offline-sync");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(waiting).toBe(0);
  await page.reload();
  await expect(select).toHaveValue("excused");
  await select.selectOption("present");
});
