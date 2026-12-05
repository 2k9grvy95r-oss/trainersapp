import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("admin keurt labels goed per kaartsoort", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/admin/labels");
  await expect(page.getByRole("heading", { name: "Oefeningen labelen" })).toBeVisible();
  const row = page.locator("li", { hasText: "Opwarming" });
  if (await row.count()) {
    await row.getByRole("button", { name: "Alles goedkeuren" }).click();
    await expect(page.getByText("Bewaard.")).toBeVisible();
  }
  // Beheer is a screen with tiles; each tile opens one part.
  await page.goto("/admin");
  await page.getByRole("link", { name: /Foutmeldingen/ }).click();
  await expect(page.getByRole("heading", { name: "Foutmeldingen" })).toBeVisible();
});

test("regiorapport per provincie", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/regions");
  await page.getByRole("link", { name: /Limburg/ }).first().click();
  await page.getByRole("link", { name: /Regiorapport/ }).click();
  await expect(page.getByRole("heading", { name: /^Regiorapport: / })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Per club" })).toBeVisible();
  await page.getByRole("link", { name: "Spelers", exact: true }).click();
  await expect(page).toHaveURL(/sort=players/);
});

test("gebruik- en privacyrapport", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/admin");
  await page.getByRole("link", { name: /Gebruik en privacy/ }).click();
  await expect(page.getByRole("heading", { name: "Gebruik en privacy" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Per provincie" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Privacy", exact: true })).toBeVisible();
});
