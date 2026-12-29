import { expect, test, type Browser } from "@playwright/test";
import { login, submitWith } from "./helpers";

// Open to everyone: a trial training, a camp for people who are no member, club news with photos, and the ladder.
test.describe.configure({ mode: "serial" });

async function clubId(page: import("@playwright/test").Page) {
  await page.goto("/club");
  return (await page.locator('a[href*="/org/club/"]').first().getAttribute("href"))!.split("/")[3];
}
// Somebody without an account, in Dutch.
async function visitor(browser: Browser, path: string) {
  const context = await browser.newContext({ locale: "nl-BE", timezoneId: "Europe/Brussels" });
  const page = await context.newPage();
  await page.goto(path);
  return page;
}
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

test("een nieuweling boekt een proeftraining en de trainer ziet het", async ({ page, browser }) => {
  await login(page, "bestuur@e2e.test");
  const club = await clubId(page);
  await page.goto(`/club/${club}/applications`);
  await page.locator('input[name="open"]').check();
  await submitWith(page, "Opslaan");
  const link = await page.getByText(/\/signup\/\w+/).last().innerText();
  await page.goto("/groups");
  await page.getByRole("link", { name: /Jeugd A/ }).first().click();
  await page.getByRole("link", { name: /Instellingen/ }).click();
  await page.getByLabel("Plaatsen voor een proeftraining").fill("2");
  await page.locator("form").filter({ has: page.getByLabel("Plaatsen voor een proeftraining") }).getByRole("button").click();
  await expect(page.getByLabel("Plaatsen voor een proeftraining")).toHaveValue("2");
  const groupUrl = page.url();
  // A training of tomorrow, so there is one to choose at any hour of the day.
  await page.context().clearCookies();
  await login(page, "trainer@e2e.test");
  const group = groupUrl.split("/groups/")[1].split("?")[0];
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date(Date.now() + 86400000));
  await page.goto(`/trainings/new?group=${group}`);
  await page.locator('input[name="date"]').first().fill(tomorrow);
  await page.locator('button[type="submit"], form button.btn-primary').last().click();
  await expect(page).toHaveURL(/\/trainings\/[0-9a-f-]{36}/);
  const training = page.url().match(/trainings\/([0-9a-f-]{36})/)![1];
  // Shared with the players: only then a newcomer can choose it.
  await page.goto(`/trainings/${training}`);
  await submitWith(page, "Zet op de agenda");
  await expect(page.getByRole("button", { name: "Zet op de agenda" })).toHaveCount(0);

  const name = `Nele${Date.now()}`;
  const guest = await visitor(browser, `/signup/${link.split("/signup/")[1].trim()}`);
  await expect(guest.getByRole("group", { name: "Kom een keer proberen" })).toBeVisible();
  await guest.locator(`input[name="training"][value="${training}"]`).check();
  await guest.getByLabel("Voornaam").fill(name);
  await guest.getByLabel("Familienaam").fill("Nieuw");
  await guest.getByLabel(/E-mail/).fill(`${name.toLowerCase()}@e2e.test`);
  await guest.locator('input[name="consent"]').check();
  await guest.getByRole("button", { name: "Versturen" }).click();
  await expect(guest.getByText(/Je proeftraining staat vast/)).toBeVisible();

  await page.goto(`/trainings/${training}`);
  await expect(page.getByText("Er komt 1 persoon proberen")).toBeVisible();
  await expect(page.getByText(`${name} Nieuw`)).toBeVisible();
});

test("iemand van buiten de club schrijft zich in voor een stage", async ({ page, browser }) => {
  await login(page, "bestuur@e2e.test");
  await page.goto("/camps");
  await page.getByRole("link", { name: /E2E stage/ }).first().click();
  await page.getByText("Stage aanpassen").click();
  const form = page.locator("form").filter({ has: page.locator('input[name="open_to_public"]') });
  await form.locator('input[name="open_to_public"]').check();
  await form.locator('input[name="iban"]').fill("BE68 5390 0754 7034");
  await form.getByRole("button", { name: "Opslaan" }).click();
  const link = page.getByRole("link", { name: /\/camp\// });
  await expect(link).toBeVisible();

  const name = `Gust${Date.now()}`;
  const guest = await visitor(browser, new URL((await link.getAttribute("href"))!).pathname);
  await expect(guest.getByRole("heading", { name: "E2E stage" })).toBeVisible();
  await guest.getByLabel("Voornaam").fill(name);
  await guest.getByLabel("Familienaam").fill("Buiten");
  await guest.getByLabel(/E-mailadres/).fill(`${name.toLowerCase()}@e2e.test`);
  await guest.locator('input[name="consent"]').check();
  await guest.getByRole("button", { name: "Inschrijven" }).click();
  await expect(guest.getByText("Je bent ingeschreven.")).toBeVisible();
  await expect(guest.getByText(/\+\+\+\d{3}\/\d{4}\/\d{5}\+\+\+/)).toBeVisible();

  await page.reload();
  const card = page.locator("div.card").filter({ hasText: `${name} Buiten` });
  await card.getByRole("button", { name: "Betaald?" }).click();
  await expect(card.getByRole("button", { name: /^Betaald \d/ })).toBeVisible();
  await guest.reload();
  await expect(guest.getByText(/\+\+\+\d{3}/)).toHaveCount(0);
  await guest.getByText("Ik kan toch niet komen").click();
  await guest.getByRole("button", { name: "Ja, schrijf mij uit" }).click();
  await expect(guest.getByText("Deze inschrijving is geannuleerd.")).toBeVisible();
});

test("clubnieuws met een foto, eerst verborgen, dan ook op de publieke pagina", async ({ page, browser }) => {
  await login(page, "bestuur@e2e.test");
  const club = await clubId(page);
  const title = `E2E nieuws ${Date.now()}`;
  await page.goto(`/club/${club}/news`);
  const create = page.locator("details").filter({ hasText: "Nieuw bericht maken" });
  await create.locator("summary").first().waitFor(); // the form opens by itself when the list is empty: look only once the page is there
  if (!(await create.getByLabel("Titel").isVisible())) await create.locator("summary").click();
  await create.getByLabel("Titel").fill(title);
  await create.getByLabel("Tekst").fill("Een mooie dag in de zaal.");
  await create.locator('input[name="public"]').check();
  await create.getByRole("button", { name: "Plaatsen" }).click();
  const item = page.getByRole("article").filter({ hasText: title });
  await expect(item).toBeVisible();
  await item.locator('input[type="file"]').setInputFiles({ name: "zaal.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await expect(item.getByText(/Nog verborgen/)).toBeVisible();

  await page.goto(`/club/${club}/activities`);
  await page.locator('input[name="enabled"]').check();
  await page.locator('input[name="enabled"]').evaluate((x: HTMLInputElement) => x.form!.requestSubmit());
  await expect(page.locator('input[name="enabled"]')).toBeChecked();
  const guest = await visitor(browser, `/teams/${club}`);
  await expect(guest.getByText(title)).toBeVisible();
  await expect(guest.getByRole("article").filter({ hasText: title }).locator("img")).toHaveCount(0);

  await page.goto(`/club/${club}/news`);
  await item.getByLabel("Tekst onder de foto").fill("De zaal");
  await item.locator('input[name="complete"]').check();
  await item.getByRole("button", { name: "Foto tonen" }).click();
  await expect(item.getByText(/Nog verborgen/)).toHaveCount(0);
  await guest.reload();
  const photo = guest.getByRole("article").filter({ hasText: title }).getByRole("img", { name: "De zaal" });
  await expect(photo).toBeVisible();
  expect((await guest.request.get((await photo.getAttribute("src"))!)).headers()["content-type"]).toBe("image/jpeg");
});

test("de clubladder: uitdagen en de plaats overnemen", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  const club = await clubId(page);
  const name = `Ladder ${Date.now()}`;
  await page.goto(`/club/${club}/ladder`);
  const create = page.locator("details").filter({ hasText: "Nieuwe ladder maken" });
  await create.locator("summary").first().waitFor(); // the form opens by itself when the list is empty: look only once the page is there
  if (!(await create.getByLabel("Naam").isVisible())) await create.locator("summary").click();
  await create.getByLabel("Naam").fill(name);
  await create.getByRole("button", { name: "Ladder maken" }).click();
  const ladder = page.getByRole("region", { name });
  await ladder.getByRole("checkbox", { name: /Lien/ }).check();
  await ladder.getByRole("button", { name: "Zet op de ladder" }).click();
  await expect(ladder.getByRole("listitem")).toHaveCount(1);
  await page.context().clearCookies();

  await login(page, "speler@e2e.test");
  await page.goto(`/club/${club}/ladder`);
  await ladder.getByRole("button", { name: "Pol Speler doet mee" }).click();
  await expect(ladder.getByRole("listitem").nth(1)).toContainText("Pol Speler");
  await ladder.getByRole("button", { name: "Uitdagen" }).click();
  await expect(page.getByText(/Uitdaging verstuurd/)).toBeVisible();
  await ladder.getByLabel("Gewonnen sets van Pol Speler").fill("3");
  await ladder.getByLabel(/Gewonnen sets van Lien/).fill("1");
  await ladder.getByRole("button", { name: "Uitslag bewaren" }).click();
  await expect(ladder.getByRole("list").first().getByRole("listitem").first()).toContainText("Pol Speler");
});
