import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("trainer bekijkt een oefenkaart als animatie", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/exercises");
  const href = await page.locator('li a[href^="/exercises/"]').first().getAttribute("href");
  await page.goto(href!);
  await page.getByRole("button", { name: /Animatie/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("img", { name: /Animatie van de balwegen/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Pauze/ })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/animatie.png" });
  await dialog.getByRole("button", { name: /Pauze/ }).click();
  await expect(dialog.getByRole("button", { name: /Afspelen/ })).toBeVisible();
});
