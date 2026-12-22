import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

// Package 2: "ik kom", physical tests, self-evaluation, lifts and polls. The group "Volwassenen B"
// of the seed has one player with an account (Pol) and trainer Tina.
async function openGroup(page: Page) {
  await page.goto("/groups");
  await page.locator('a[href^="/groups/"]').filter({ hasText: "Volwassenen B" }).first().click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname;
}
async function as(page: Page, email: string) {
  await page.context().clearCookies();
  await login(page, email);
}

test("ik kom niet, zelfbeoordeling en meerijden", async ({ page }) => {
  await login(page, "speler@e2e.test");
  await page.goto("/agenda");
  await page.getByRole("button", { name: "Ik kom niet" }).click();
  await expect(page.getByRole("button", { name: "Ik kom niet" })).toHaveAttribute("aria-pressed", "true");
  const self = page.locator("#self");
  await self.getByRole("radiogroup", { name: "Techniek" }).locator("label").filter({ has: page.locator("[value='4']") }).click();
  await self.getByPlaceholder("Opmerking").fill("Goed gewerkt");
  await self.getByRole("button", { name: "Opslaan" }).click();
  await expect(page.getByText("Bewaard.")).toBeVisible();
  await page.getByRole("link", { name: /Rit/ }).click();
  await expect(page.getByRole("heading", { name: "Meerijden" })).toBeVisible();
  await page.getByText("Ik zoek een rit").click();
  await page.getByPlaceholder("Vertrekplaats en uur").last().fill("Kerkplein");
  await page.getByRole("button", { name: "Plaatsen" }).last().click();
  await expect(page.getByText("Kerkplein")).toBeVisible();
  const ride = new URL(page.url()).pathname;

  await as(page, "trainer@e2e.test");
  await page.goto(ride);
  await page.getByRole("button", { name: "Ik neem je mee" }).click();
  await expect(page.getByText(/Rijdt mee met Tina Trainer/)).toBeVisible();
  const training = ride.replace("/rides/training/", "/trainings/");
  await page.goto(training);
  await expect(page.locator("#rsvp").getByText("Komt niet: Pol Speler")).toBeVisible();
  await page.goto(`${training}/evaluate`);
  await expect(page.locator("#attendance select").first()).toHaveValue("excused");

  await as(page, "speler@e2e.test");
  await page.goto("/notifications");
  await expect(page.getByText(/Tina Trainer neemt je mee/).first()).toBeVisible();
});

test("fysieke testen per groep, met evolutie bij de speler", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  const group = await openGroup(page);
  for (const [date, value] of [["2026-10-01", "3,95"], ["2026-12-01", "3,80"]]) {
    await page.goto(`${group}/tests?test=sprint_20m&date=${date}`);
    await page.getByLabel("Pol Speler").fill(value);
    await page.getByRole("button", { name: "Opslaan" }).click();
    await expect(page.getByText("Bewaard.")).toBeVisible();
  }
  await expect(page.getByText(/vorige keer 3,95 s/)).toBeVisible();
  await page.getByLabel("Pol Speler").fill("snel");
  await page.getByRole("button", { name: "Opslaan" }).click();
  await expect(page.getByText(/Geef een getal in/)).toBeVisible();
  await page.getByRole("link", { name: /Pol Speler/ }).click();
  await expect(page.getByText("Beste resultaat: 3,8 s")).toBeVisible();
});

test("poll in de groepschat", async ({ page }) => {
  const question = `Welke dag? ${Date.now()}`;
  await login(page, "trainer@e2e.test");
  await openGroup(page);
  await page.getByRole("button", { name: "Chat" }).click();
  await expect(page).toHaveURL(/\/chat\//);
  const chat = new URL(page.url()).pathname;
  await page.getByText("Poll maken").click();
  await page.getByPlaceholder("Vraag").fill(question);
  await page.getByLabel("Antwoorden").fill("Zaterdag\nZondag");
  await page.getByRole("button", { name: "Poll plaatsen" }).click();
  const poll = page.locator("li").filter({ hasText: question });
  await expect(poll.getByText("Nog geen stemmen")).toBeVisible();

  await as(page, "speler@e2e.test");
  await page.goto(chat);
  await poll.getByRole("button", { name: /Zondag/ }).click();
  await expect(poll.getByText("1 stem")).toBeVisible();
  await expect(poll.getByRole("button", { name: /Zondag/ })).toHaveAttribute("aria-pressed", "true");

  await as(page, "trainer@e2e.test");
  await page.goto(chat);
  await poll.getByRole("button", { name: "Poll sluiten" }).click();
  await expect(poll.getByText(/gesloten/)).toBeVisible();
});
