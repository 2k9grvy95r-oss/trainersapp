import { expect, test } from "@playwright/test";
import { login, submitWith } from "./helpers";

test("tornooileider maakt een tornooi, loot een reeks en zet ze live", async ({ page }) => {
  test.setTimeout(90_000);
  await login(page, "tornooi@e2e.test");
  await page.goto("/tournaments");
  await expect(page.getByRole("heading", { name: "Tornooien", exact: true })).toBeVisible();

  // A tournament that is not on the VTTL site.
  const name = `E2E tornooi ${Date.now()}`;
  await page.getByPlaceholder("Naam", { exact: true }).fill(name);
  await submitWith(page, "Tornooi maken");
  await expect(page.getByText("Tornooi gemaakt.")).toBeVisible();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  // Settings: tables and the third-place match.
  await page.getByRole("link", { name: /Instellingen/ }).click();
  await page.getByLabel("Aantal tafels").fill("6");
  await page.getByLabel("Kleine finale spelen (plaats 3 en 4)").check();
  await submitWith(page, "Bewaren");
  await expect(page.getByText("Bewaard.")).toBeVisible();
  await expect(page.getByLabel("Aantal tafels")).toHaveValue("6");

  // A series with six players added by hand.
  await page.goto(page.url().split("?")[0] + "?tab=series");
  await page.getByPlaceholder("Naam van de reeks").fill("Heren E2E");
  await submitWith(page, "Reeks toevoegen");
  await page.getByRole("link", { name: /Heren E2E/ }).click();
  const players: [string, string, string][] = [["Peeters", "Jan", "C2"], ["Maes", "Lien", "C4"], ["Claes", "Tom", "D0"], ["Janssens", "Arne", "D2"], ["Wouters", "Eva", "D4"], ["Goossens", "Bart", "E0"]];
  for (const [last, first, ranking] of players) {
    await page.getByPlaceholder("Naam", { exact: true }).fill(last);
    await page.getByPlaceholder("Voornaam").fill(first);
    await page.getByPlaceholder("Klassement").fill(ranking);
    await submitWith(page, "Speler toevoegen");
    await expect(page.getByText(`${last} ${first}`)).toBeVisible();
  }

  // Draw: two groups of three; then swap two players.
  await submitWith(page, "Loting uitvoeren");
  await expect(page.getByRole("heading", { name: "Poule 1" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Poule 2" })).toBeVisible();
  const move = page.getByLabel("Wissel of verplaats…").first();
  const swapOption = move.locator("option", { hasText: "Wissel met" }).first();
  await move.selectOption((await swapOption.getAttribute("value"))!);
  await move.locator("xpath=..").getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Bewaard.")).toBeVisible();

  // Groups on fixed tables, then publish live.
  await submitWith(page, "Koppel poules aan tafels");
  await expect(page.getByText("Bewaard.")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Tafel" }).first()).toHaveValue("1");
  await submitWith(page, "Publiceer live");
  await expect(page.getByText("Live", { exact: true })).toBeVisible();

  // Search a player on the Beheer screen: series, group and table.
  await page.getByLabel("Zoek speler, scheids of wedstrijdnr").fill("Peeters");
  await page.getByRole("button", { name: "Zoeken" }).click();
  await expect(page.getByRole("heading", { name: "Gevonden" })).toBeVisible();
  await expect(page.getByText(/PEETERS JAN|Peeters Jan/i).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /· Poule \d$/ }).first()).toBeVisible();
});

test("startuur per reeks: plakken van de VTTL-site en zelf invullen", async ({ page }) => {
  await login(page, "tornooi@e2e.test");
  await page.goto("/tournaments");
  await page.getByRole("link", { name: /E2E VTTL-tornooi/ }).first().click();
  await expect(page.getByRole("heading", { name: "E2E VTTL-tornooi" })).toBeVisible();
  const path = page.url().split("?")[0];
  await page.goto(`${path}?tab=series`);
  await page.getByText("Datum en startuur overnemen van VTTL").click();
  await expect(page.getByRole("link", { name: /reeksen van dit tornooi op de VTTL-site/ })).toHaveAttribute("href", /viewseries=1&t_id=7027$/);
  await page.getByLabel("Geplakte tabel van de VTTL-site").fill(
    "Datum\tAanvangsuur\tReeks\tAantal\n20/03/2027\t10:00\tNG\t9\n21/03/2027\t10:30\tB\t19\n21/03/2027\t14:30\tB Special\t0\nAantal=3");
  await submitWith(page, "Uren overnemen");
  await expect(page.getByText("Datum en startuur overgenomen voor alle reeksen.")).toBeVisible();
  await expect(page.getByRole("link", { name: /B Special.*21 maart.*14:30/ })).toBeVisible();

  // Changing one by hand: saving twice must not move the time (the server runs in UTC).
  await page.getByRole("link", { name: /^B .*10:30/ }).click();
  await expect(page.getByLabel("Start", { exact: true })).toHaveValue("2027-03-21T10:30");
  for (let i = 0; i < 2; i++) {
    await page.getByLabel("Start", { exact: true }).fill("2027-03-21T11:15");
    await submitWith(page, "Bewaren");
    await expect(page.getByText("Bewaard.")).toBeVisible();
    await page.goto(page.url().replace(/[?&]msg=[^&]*/, ""));
    await expect(page.getByLabel("Start", { exact: true })).toHaveValue("2027-03-21T11:15");
  }
});
