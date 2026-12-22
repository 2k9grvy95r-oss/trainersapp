import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Package 5: the strokes in still pictures, from the guide and from an exercise card.
test("slagtechniek bekijken en een filmpje toevoegen", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/guide");
  await page.getByRole("link", { name: /Slagtechniek in beelden/ }).click();
  await page.getByRole("link", { name: "Voorhand topspin" }).click();
  await expect(page.getByRole("heading", { name: "Voorhand topspin" })).toBeVisible();
  await expect(page.locator("ol svg")).toHaveCount(4);
  await expect(page.getByRole("heading", { name: "3. Raken" })).toBeVisible();
  await page.getByLabel("Link van een YouTube-filmpje").fill("https://youtu.be/abcdefghijk");
  await page.getByRole("button", { name: "Toevoegen" }).click();
  await expect(page.locator("iframe")).toHaveCount(1);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Weg" }).click();
  await expect(page.locator("iframe")).toHaveCount(0);

  // A card names its strokes and leads to the explanation.
  await page.goto("/exercises?q=voorhand topspin");
  await page.locator('main a[href^="/exercises/"]').filter({ hasNotText: "Nieuwe" }).first().click();
  await expect(page.getByRole("heading", { name: "Slagtechniek uitgelegd" })).toBeVisible();
  await page.getByRole("link", { name: "Voorhand topspin", exact: true }).click();
  await expect(page).toHaveURL(/\/guide\/technique\/fhTopspin/);
});
