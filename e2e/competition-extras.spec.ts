import { expect, test } from "@playwright/test";
import { login, submitWith } from "./helpers";

// Package 3: enrolling in a tournament, standings per team and the ELO line.
test("speler schrijft zich zelf in voor een tornooi en weer uit", async ({ page }) => {
  const name = `E2E inschrijven ${Date.now()}`;
  await login(page, "tornooi@e2e.test");
  await page.goto("/tournaments");
  await page.getByPlaceholder("Naam", { exact: true }).fill(name);
  await submitWith(page, "Tornooi maken");
  await expect(page.getByText("Tornooi gemaakt.")).toBeVisible();
  const base = new URL(page.url()).pathname;
  await page.goto(`${base}?tab=series`);
  await page.getByPlaceholder("Naam van de reeks").fill("Reeks E");
  await submitWith(page, "Reeks toevoegen");
  await page.goto(`${base}?tab=settings`);
  const box = page.locator("section").filter({ has: page.getByRole("heading", { name: "Spelers schrijven zelf in" }) });
  await box.getByLabel("Inschrijven staat open").check();
  const day = new Date(Date.now() + 5 * 86400000).toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  await box.getByLabel(/Laatste dag om in te schrijven/).fill(day);
  await box.getByRole("button", { name: "Opslaan" }).click();
  await expect(page.getByText(/Bewaard|Opgeslagen/).first()).toBeVisible();
  await expect(box.getByLabel("Inschrijven staat open")).toBeChecked();

  await page.context().clearCookies();
  await login(page, "speler@e2e.test");
  await page.goto("/agenda");
  const card = page.locator("#enrol .card").filter({ hasText: name });
  await card.getByRole("button", { name: "Schrijf in: Reeks E" }).click();
  await expect(page.getByText("Je bent ingeschreven.")).toBeVisible();
  await expect(card.getByText("1 speler")).toBeVisible();

  await page.context().clearCookies();
  await login(page, "tornooi@e2e.test");
  await page.goto(`${base}?tab=series`);
  await page.getByRole("link", { name: /Reeks E/ }).click();
  await expect(page.getByText(/Speler/).filter({ hasText: "Pol" }).first()).toBeVisible();

  await page.context().clearCookies();
  await login(page, "speler@e2e.test");
  await page.goto("/agenda");
  await card.getByRole("button", { name: "Schrijf uit: Reeks E" }).click();
  await expect(page.getByText("Je bent uitgeschreven.")).toBeVisible();
  await expect(card.getByText("nog niemand")).toBeVisible();

  // Past the last day the tournament stays with the player, as closed; the organiser reads why.
  const past = new Date(Date.now() - 86400000).toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });
  await page.context().clearCookies();
  await login(page, "tornooi@e2e.test");
  await page.goto(`${base}?tab=settings`);
  await box.getByLabel(/Laatste dag om in te schrijven/).fill(past);
  await box.getByRole("button", { name: "Opslaan" }).click();
  await expect(box.getByText(/Inschrijven kon tot en met/)).toBeVisible();
  await page.context().clearCookies();
  await login(page, "speler@e2e.test");
  await page.goto("/agenda");
  await expect(card.getByText(/Inschrijven kon tot en met/)).toBeVisible();
  await expect(card.getByText("Gesloten")).toBeVisible();
  await expect(card.getByRole("button")).toHaveCount(0);
});

test("stand per ploeg en ELO-lijn", async ({ page }) => {
  await login(page, "speler@e2e.test");
  await page.goto("/matches");
  await page.getByRole("link", { name: "Stand per ploeg" }).click();
  await expect(page.getByRole("heading", { name: "Stand per ploeg" })).toBeVisible();
  await expect(page.getByRole("row", { name: /2 E2E A/ })).toBeVisible();
  await page.goto("/");
  const profile = await page.locator('a[href^="/players/"]').first().getAttribute("href");
  await page.goto(`${profile!.split("?")[0]}?tab=numbers`);
  await expect(page.getByRole("heading", { name: "ELO-punten" })).toBeVisible();
  await expect(page.getByText(/\+46 sinds/)).toBeVisible();
});
