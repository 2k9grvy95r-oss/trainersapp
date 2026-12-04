import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// G1: a training keeps working without wifi in the hall.
test("training zonder verbinding: timer openen en aanwezigheid later versturen", async ({ page, context }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/trainings");
  await page.locator('a[href^="/trainings/"]').filter({ hasText: "Jeugd A" }).first().click();
  await expect(page).toHaveURL(/\/trainings\/[0-9a-f-]{36}$/);
  const base = new URL(page.url()).pathname;

  // Wait until the service worker controls the page, then store the training.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.getByRole("button", { name: /Klaar voor offline/ }).click();
  await expect(page.getByRole("button", { name: /Staat op je gsm/ })).toBeVisible({ timeout: 30_000 });

  await context.setOffline(true);
  await page.goto(`${base}/live`);
  await expect(page.getByRole("button", { name: /Start|Hervat|Pauze/ }).first()).toBeVisible();

  await page.goto(`${base}/evaluate`);
  const attendance = page.locator('form[data-offline="attendance"]');
  await attendance.locator("select").first().selectOption("late");
  await attendance.getByRole("button", { name: "Bewaren" }).click();
  await expect(page.getByText(/Geen verbinding: bewaard op je gsm/)).toBeVisible();

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText(/1 formulier verstuurd/)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(attendance.locator("select").first()).toHaveValue("late");
});
