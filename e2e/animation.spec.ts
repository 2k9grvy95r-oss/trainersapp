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
  // The two 3D players come first; the drawing from above is one tap away.
  await expect(dialog.getByRole("button", { name: "Camera draait" })).toBeVisible();
  await expect(dialog.getByText("3D laden…")).toBeHidden({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/animatie-3d.png" });
  await dialog.getByRole("button", { name: "Tekening van boven" }).click();
  await expect(dialog.getByRole("button", { name: "Camera draait" })).toBeHidden();
  await expect(dialog.getByRole("img", { name: /Animatie van de balwegen/ })).toBeVisible();
  await page.screenshot({ path: "test-results/animatie.png" });
  await dialog.getByRole("button", { name: /Pauze/ }).click();
  await expect(dialog.getByRole("button", { name: /Afspelen/ })).toBeVisible();
});

test("trainer toont de animatie tijdens de training", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/trainings");
  await page.locator('a[href^="/trainings/"]').filter({ hasText: "Volwassenen B" }).first().click();
  await expect(page).toHaveURL(/\/trainings\/[0-9a-f-]{36}$/);
  await page.goto(`${new URL(page.url()).pathname}/live`);
  await page.getByRole("button", { name: /Animatie/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("img", { name: /Animatie van de balwegen/ })).toBeVisible();
  // The controls must not be cut off at the top of a phone screen.
  await expect(dialog.getByRole("button", { name: /Pauze/ })).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Sluiten" }).click();
  await expect(dialog).toBeHidden();
  // The timer is still there, and a block without cards has no button.
  await page.getByRole("button", { name: "Volgende" }).click();
  await expect(page.getByRole("button", { name: /Animatie/ })).toBeHidden();
});
