import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Package 5: the strokes by a 3D player, from the guide and from an exercise card.
test("slagtechniek bekijken en een filmpje toevoegen", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/guide");
  await page.getByRole("link", { name: /Slagtechniek in beelden/ }).click();
  await page.getByRole("link", { name: "Voorhand topspin" }).click();
  await expect(page.getByRole("heading", { name: "Voorhand topspin" })).toBeVisible();
  await expect(page.locator("main ol img")).toHaveCount(4);
  await expect(page.getByText("3D laden…")).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("img", { name: "3D-beeld: Voorhand topspin" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Pauze/ })).toBeVisible();
  // A tap on a moment stops the player there.
  await page.getByRole("button", { name: /3\. Raken/ }).click();
  await expect(page.getByRole("button", { name: /3\. Raken/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /Afspelen/ })).toBeVisible();
  await page.screenshot({ path: "test-results/slagtechniek-3d.png" });
  await page.getByLabel("Link van een YouTube-filmpje").fill("https://youtu.be/abcdefghijk");
  await page.getByRole("button", { name: "Toevoegen" }).click();
  await expect(page.locator("iframe")).toHaveCount(1);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Weg" }).click();
  await expect(page.locator("iframe")).toHaveCount(0);

  // A serve comes in two kinds.
  await page.goto("/guide/technique/serve");
  await page.getByRole("button", { name: "Korte opslag" }).click();
  await expect(page.getByRole("button", { name: "Korte opslag" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('main ol img[src*="serveShort"]')).toHaveCount(4);

  // A card names its strokes and leads to the explanation.
  await page.goto("/exercises?q=voorhand topspin");
  await page.locator('main a[href^="/exercises/"]').filter({ hasNotText: "Nieuwe" }).first().click();
  await expect(page.getByRole("heading", { name: "Slagtechniek uitgelegd" })).toBeVisible();
  await page.getByRole("link", { name: "Voorhand topspin", exact: true }).click();
  await expect(page).toHaveURL(/\/guide\/technique\/fhTopspin/);
});
