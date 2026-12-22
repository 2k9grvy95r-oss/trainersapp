import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Package 4: "Lid geworden", part payments and the printed minutes with an owner per action.
test("van een aanmelding een lid maken", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  await page.goto("/club");
  const org = (await page.locator('a[href^="/org/club/"]').first().getAttribute("href"))!.split("/")[3];
  await page.goto(`/club/${org}/applications`);
  const card = page.locator(".card").filter({ hasText: "Nora Aanmelder" });
  await card.locator("summary").click();
  await card.getByLabel("Geboortedatum").fill("2015-06-07");
  await expect(card.getByLabel(/is het adres van een ouder/)).toBeChecked();
  await card.getByLabel("Voornaam ouder").fill("Olga");
  await card.getByLabel("Naam ouder", { exact: true }).fill("Aanmelder");
  await card.getByRole("button", { name: "Lid geworden" }).click();
  await expect(page.getByText("Het lid is aangemaakt.")).toBeVisible();
  await card.getByRole("link", { name: /Naar het lid/ }).click();
  await expect(page.getByRole("heading", { name: "Nora Aanmelder" })).toBeVisible();
});

test("een stage in delen betalen", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  await page.goto("/camps");
  await page.getByRole("link", { name: /E2E stage/ }).first().click();
  await expect(page).toHaveURL(/\/camps\/[0-9a-f-]{36}/);
  await page.getByText("Deel betaald?").click();
  await page.getByLabel("Ontvangen bedrag").fill("20,00");
  await page.getByRole("button", { name: "Noteer" }).click();
  await expect(page.getByText(/20,00.*betaald, nog.*30,00/)).toBeVisible();
  await page.getByRole("button", { name: "Betaald?" , exact: true }).click();
  await expect(page.getByRole("button", { name: /^Betaald \d/ })).toBeVisible();
  await page.getByRole("button", { name: /^Betaald \d/ }).click();
  await expect(page.getByText("Deel betaald?")).toBeVisible();
});

test("verslag afdrukken met de afgesproken acties", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  await page.goto("/club");
  const org = (await page.locator('a[href^="/org/club/"]').first().getAttribute("href"))!.split("/")[3];
  await page.goto(`/org/club/${org}/board?tab=meetings`);
  await page.getByRole("link", { name: /E2E vergadering/ }).click();
  await page.getByLabel("Actie", { exact: true }).fill("Contract tekenen");
  await page.getByLabel("Wie", { exact: true }).selectOption({ label: "Greet Bestuur" });
  await page.getByRole("button", { name: "Toevoegen" }).last().click();
  await expect(page.getByText(/Contract tekenen \(Greet Bestuur\)/)).toBeVisible();
  await page.getByRole("link", { name: "Verslag afdrukken of als PDF" }).click();
  await expect(page.getByRole("heading", { name: "Verslag: E2E vergadering" })).toBeVisible();
  await expect(page.getByText("We huren de zaal een jaar langer.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Contract tekenen Greet Bestuur/ })).toBeVisible();
});
