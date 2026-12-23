import { expect, test } from "@playwright/test";
import { login, submitWith } from "./helpers";

// The club year: duties, the attest for the health insurance fund, planned mailings and the till.
test.describe.configure({ mode: "serial" });

async function clubId(page: import("@playwright/test").Page) {
  await page.goto("/club");
  return (await page.locator('a[href*="/org/club/"]').first().getAttribute("href"))!.split("/")[3];
}

test("controlelijst en vaste data van de federatie", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  const club = await clubId(page);
  await page.goto(`/org/club/${club}/board?tab=calendar`);
  await expect(page.getByText("Laatste dag om de sterktelijst te wijzigen")).toBeVisible();
  await expect(page.getByText("Laatste dag om ontslag te geven voor een transfer")).toBeVisible();
  await page.goto(`/org/club/${club}/board`);
  await page.getByRole("link", { name: /Controlelijst/ }).click();
  await page.getByLabel("Notitie bij: EHBO-koffer nagekeken en aangevuld").fill("nieuwe pleisters");
  await page.getByRole("button", { name: "Gedaan: EHBO-koffer nagekeken en aangevuld" }).click();
  await expect(page.getByText(/Gedaan op .* nieuwe pleisters/)).toBeVisible();
  await page.getByRole("button", { name: "Toch niet: EHBO-koffer nagekeken en aangevuld" }).click();
  await expect(page.getByText(/nieuwe pleisters/)).toHaveCount(0);
});

test("de kassa tellen en boeken", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  const club = await clubId(page);
  await page.goto(`/org/club/${club}/till`);
  await page.getByLabel(/Aantal van €\s20,00/).fill("4");
  await page.getByLabel(/Aantal van €\s0,50/).fill("5");
  await page.getByLabel(/In de kassa bij het begin/).fill("50");
  await expect(page.getByTestId("till-total")).toHaveText(/82,50/);
  await expect(page.getByTestId("till-takings")).toHaveText(/32,50/);
  await page.getByLabel(/^Notitie/).fill("e2e bar");
  await submitWith(page, "Boeken in het dagboek");
  await expect(page.getByText("Geboekt in het dagboek.")).toBeVisible();
  // Next time the till starts with what stayed in it.
  await expect(page.getByLabel(/In de kassa bij het begin/)).toHaveValue("50,00");
  await page.goto(`/org/club/${club}/finance?tab=journal`);
  await expect(page.getByText("Kassatelling: e2e bar")).toBeVisible();
  await page.goto(`/org/club/${club}/till`);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("listitem").filter({ hasText: "e2e bar" }).getByRole("button").click();
  await expect(page.getByText("e2e bar")).toHaveCount(0);
});

test("een mailing inplannen met een vaste groep", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  const club = await clubId(page);
  const subject = `E2E later ${Date.now()}`;
  await page.goto(`/club/${club}/mailings`);
  await page.getByLabel("Onderwerp").fill(subject);
  await page.getByRole("textbox", { name: "Bericht" }).fill("Tot dan!");
  await page.getByRole("checkbox", { name: "Competitie" }).check();
  await page.getByLabel(/Deze keuze bewaren/).fill(subject);
  await submitWith(page, "Inplannen");
  await expect(page.getByText(/^Ingepland/)).toBeVisible();
  const card = page.locator("section").filter({ hasText: subject });
  await expect(card.getByText(/Gaat weg op .* 09:00/)).toBeVisible();
  await card.getByRole("link", { name: "Wijzigen" }).click();
  await expect(page.getByLabel("Onderwerp")).toHaveValue(subject);
  await expect(page.getByLabel("Uur van versturen")).toHaveValue("09:00");
  await page.getByLabel("Vaste groep", { exact: true }).selectOption({ label: await page.locator("option", { hasText: subject }).innerText() });
  await submitWith(page, "Opslaan als ontwerp");
  await expect(card.getByText("Ontwerp")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await card.getByRole("button", { name: "Verwijderen" }).click();
  await expect(page.getByRole("link", { name: subject })).toHaveCount(0);
  await page.getByText("Vaste groepen").click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: `${subject} verwijderen` }).click();
  await expect(page.locator("option", { hasText: subject })).toHaveCount(0);
});

test("attest voor het ziekenfonds na betaling", async ({ page, browser }) => {
  await login(page, "bestuur@e2e.test");
  const club = await clubId(page);
  await page.goto(`/club/${club}/attest`);
  await page.getByLabel("Wie tekent?").fill("Greet Bestuur");
  const box = (await page.getByRole("img", { name: "Handtekening" }).boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 30, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('input[name="signature"]')).toHaveValue(/^data:image\/png/);
  await submitWith(page, "Opslaan");
  await expect(page.getByText("Bewaard.")).toBeVisible();
  // One fee for Pol, first open and then paid.
  const plan = `E2E lidgeld ${Date.now()}`;
  await page.goto(`/org/club/${club}/finance?tab=fees`);
  const form = page.locator("form").filter({ has: page.locator('[name="season"]') });
  await form.locator('[name="name"]').fill(plan);
  await form.locator('[name="amount"]').fill("95");
  await form.getByRole("button").click();
  const card = page.locator("section").filter({ hasText: plan });
  await card.getByText("Spelers toevoegen").click();
  await card.getByRole("checkbox", { name: "Pol Speler" }).check();
  await card.getByRole("button", { name: "Toevoegen" }).first().click();
  const ctx = await browser.newContext({ locale: "nl-BE" });
  const member = await ctx.newPage();
  await login(member, "speler@e2e.test");
  await member.goto("/club/fees");
  await expect(member.locator("section").filter({ hasText: plan }).getByText("Attest voor je ziekenfonds")).toHaveCount(0);
  await card.getByRole("listitem").filter({ hasText: "Pol" }).getByRole("button").first().click();
  await expect(card.getByRole("link", { name: /^Attest van Pol/ })).toBeVisible();
  await member.reload();
  await member.locator("section").filter({ hasText: plan }).getByRole("link", { name: "Attest voor je ziekenfonds" }).click();
  await expect(member.getByRole("heading", { name: "Attest van lidmaatschap van een sportclub" })).toBeVisible();
  await expect(member.getByText(/95,00/)).toBeVisible();
  await expect(member.getByRole("img", { name: "Handtekening" })).toBeVisible();
  await ctx.close();
});
