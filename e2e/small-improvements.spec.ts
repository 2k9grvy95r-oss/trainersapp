import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { login } from "./helpers";
import { readXlsx } from "../src/lib/xlsx";

// Package 1 of the proposals Nico chose on 2026-12-22.
async function clubId(page: Page) {
  await page.goto("/tournaments");
  const org = await page.locator("[name=org]").evaluate((el) =>
    el instanceof HTMLSelectElement ? [...el.options].find((o) => o.text.includes("TTC E2E"))!.value : (el as HTMLInputElement).value,
  );
  return org.split(":")[1];
}
async function download(page: Page, name: RegExp) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name }).first().click()]);
  return readXlsx(new Uint8Array(await readFile(await file.path())));
}

test("trainer: klad op de agenda en aanwezigheid naar Excel", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/trainings");
  await page.locator('a[href^="/trainings/"]').filter({ hasText: "Jeugd A" }).first().click();
  await expect(page).toHaveURL(/\/trainings\/[0-9a-f-]{36}$/);
  const path = new URL(page.url()).pathname;
  await page.goto(`${path}?tab=settings`);
  await page.locator("select[name=status]").selectOption("draft");
  await page.getByRole("button", { name: "Bewaren", exact: true }).first().click();
  await expect(page.getByText("Bewaard.")).toBeVisible();
  await page.goto(path);
  await page.getByRole("button", { name: "Zet op de agenda" }).click();
  await expect(page.getByText("De training staat op de agenda.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Zet op de agenda" })).toHaveCount(0);

  await page.goto("/groups");
  await page.locator('a[href^="/groups/"]').filter({ hasText: "Jeugd A" }).first().click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}/);
  await page.goto(`${new URL(page.url()).pathname}/report?p=season`);
  const rows = await download(page, /Aanwezigheid naar Excel/);
  expect(rows[0][0]).toBe("Speler");
  expect(rows.map((r) => r[0]).join()).toContain("Peeters Lien");
});

test("lidgeld herinneren, jaarverslag en dagboek naar Excel", async ({ page }) => {
  const plan = `Lidgeld ${Date.now()}`;
  await login(page, "admin@e2e.test");
  const finance = `/org/club/${await clubId(page)}/finance`;
  await page.goto(`${finance}?tab=fees`);
  const form = page.locator("form").filter({ has: page.locator("[name=season]") });
  await form.locator("[name=season]").fill("2026-2027");
  await form.locator("[name=name]").fill(plan);
  await form.locator("[name=amount]").fill("120,50");
  await form.locator("[name=amount]").press("Enter");
  const card = page.locator("section.card").filter({ hasText: plan });
  await card.getByText("Spelers toevoegen").click();
  await card.getByLabel("Pol Speler").check();
  await card.getByRole("button", { name: "Toevoegen" }).first().click();
  await expect(card.getByText("0 van 1 betaald")).toBeVisible();
  await card.getByRole("button", { name: "Herinnering sturen" }).click();
  await expect(page.getByText("De herinneringen zijn verstuurd.")).toBeVisible();
  await card.getByRole("button", { name: "Herinnering sturen" }).click();
  await expect(page.getByText(/niemand om nu te herinneren/)).toBeVisible();
  await card.getByRole("button", { name: "Betaald?" }).click();
  await expect(card.getByText("1 van 1 betaald")).toBeVisible();

  await page.goto(`${finance}?tab=overview`);
  const rows = await download(page, /Dagboek naar Excel/);
  // Another test may have booked a membership fee of this player too.
  expect(rows.filter((r) => r[1].startsWith("Lidgeld Pol Speler")).map((r) => r[5])).toContain("120.50");
  await page.getByRole("link", { name: "Jaarverslag" }).click();
  await expect(page.getByRole("heading", { name: "Jaarverslag" })).toBeVisible();
  await expect(page.getByText("Begin van het boekjaar")).toBeVisible();

  await page.context().clearCookies();
  await login(page, "speler@e2e.test");
  await page.goto("/notifications");
  await expect(page.getByText(new RegExp(`${plan}.*nog niet betaald.*€ 120,50`)).first()).toBeVisible();
});

test("enquête: aanpassen, sluiten en verwijderen na het versturen", async ({ page }) => {
  const title = `Enquête ${Date.now()}`;
  await login(page, "admin@e2e.test");
  const path = `/club/${await clubId(page)}/surveys`;
  await page.goto(path);
  const fresh = page.locator("details.card").filter({ hasText: "Nieuwe enquête" });
  await fresh.locator("summary").first().waitFor(); // the form opens by itself when the list is empty: look only once the page is there
  if (!(await fresh.locator("[name=title]").isVisible())) await fresh.locator("summary").first().click();
  await fresh.locator("[name=title]").fill(title);
  await fresh.getByRole("button", { name: "Opslaan" }).click();
  const card = page.locator("section.card").filter({ hasText: title });
  await card.getByText("Aanpassen").click();
  await expect(card.locator("[name=questions]")).toHaveValue(/^\* Hoe tevreden/);
  await card.locator("[name=questions]").fill("? Kom je volgend seizoen terug?");
  await card.getByRole("button", { name: "Opslaan" }).click();
  await expect(card.getByText("Kom je volgend seizoen terug?").first()).toBeVisible();
  await card.getByRole("button", { name: "Versturen naar de leden" }).click();
  await expect(card.getByRole("button", { name: /Herinner wie nog niet antwoordde/ })).toBeVisible();
  await card.getByRole("button", { name: "Enquête sluiten" }).click();
  await expect(card.getByRole("button", { name: "Terug openen" })).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await card.getByRole("button", { name: "Verwijderen" }).click();
  await expect(page.getByText(title)).toHaveCount(0);
});

test("speler ziet geen knop Nieuwe oefening", async ({ page }) => {
  await login(page, "speler@e2e.test");
  await page.goto("/exercises");
  await expect(page.locator('a[href="/exercises/new"]')).toHaveCount(0);
  await expect(page.locator('a[href^="/exercises/"]').first()).toBeVisible();
});
