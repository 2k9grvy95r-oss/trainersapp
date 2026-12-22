import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// The interclubleider prints the lineups of the week, with drafts and member numbers, on one A4.
test("weekopstelling afdrukken", async ({ page }) => {
  await login(page, "interclub@e2e.test");
  await page.goto("/club");
  await page.locator("main").getByRole("link", { name: /^Interclub/ }).first().click();
  await page.getByRole("link", { name: /^Opstellingen per week/ }).click();
  await page.getByRole("link", { name: "Weekopstelling afdrukken" }).click();
  await expect(page.getByRole("heading", { name: "Opstellingen van de week" })).toBeVisible();

  const published = page.locator("section", { hasText: "TTC Interclub A" });
  await expect(published.locator("tr")).toHaveCount(4);
  await expect(published.locator("tr").first()).toContainText("Wout Interclub (C0)");
  await expect(published.locator("tr").first()).toContainText("990000");
  await expect(published).toContainText("Samenkomst ploeg A");
  await expect(published.getByText("Ontwerp")).toHaveCount(0);
  await expect(page.locator("section", { hasText: "TTC Interclub B" }).getByText("Ontwerp")).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Afdrukken" })).toBeHidden();
  await expect(published).toBeVisible();
});

// The interclubleider is no club manager, and still sees the players to choose from.
test("interclubleider ziet de spelers bij verplaatsingen en voorkeuren", async ({ page }) => {
  await login(page, "interclub@e2e.test");
  await page.goto("/club");
  await page.locator("main").getByRole("link", { name: /^Interclub/ }).first().click();
  await page.getByRole("link", { name: /^Verplaatsingen/ }).click();
  await expect(page.getByLabel("Chauffeur", { exact: true }).locator("option")).toHaveCount(5);
  await expect(page.getByLabel("Wedstrijd", { exact: true }).locator("option")).toHaveCount(1);
  await page.goBack();
  await page.getByRole("link", { name: /^Competitievoorkeuren/ }).click();
  await expect(page.locator("main li", { hasText: "Wout Interclub (C0)" })).toContainText("Ik wil interclub spelen");
});
