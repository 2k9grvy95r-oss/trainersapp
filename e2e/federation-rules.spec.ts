import { expect, test } from "@playwright/test";
import { login, submitWith } from "./helpers";

// What the VTTL/KBTTB regulations ask of a club, a tournament and a match.

test("bestuur zet het statuut van een lid en ziet het bedrag voor de VTTL", async ({ page }) => {
  await login(page, "bestuur@e2e.test");
  await page.goto("/club");
  await page.locator("main").getByRole("link", { name: /^Statuut van de leden/ }).click();
  await expect(page.getByRole("heading", { name: "Statuut van de leden" })).toBeVisible();
  const status = page.getByLabel("Statuut van Pol Speler");
  await status.selectOption({ label: "Recreant" });
  await page.getByRole("button", { name: "Opslaan", exact: true }).click();
  await expect(page).toHaveURL(/msg=saved/);
  await expect(status).toHaveValue("recreational");
  await status.selectOption({ label: "Competitie" });
  await page.getByRole("button", { name: "Opslaan", exact: true }).click();
  await expect(page.locator("li", { hasText: "speelt onbeperkt" })).toContainText("€ 51,00");
});

test("handicaptornooi dat meetelt voor een klassement over het seizoen", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, "tornooi@e2e.test");
  await page.goto("/tournaments");
  const name = `E2E handicap ${Date.now()}`;
  await page.getByPlaceholder("Naam", { exact: true }).fill(name);
  await submitWith(page, "Tornooi maken");
  await expect(page.getByText("Tornooi gemaakt.")).toBeVisible();
  const base = page.url().split("?")[0];
  await page.goto(`${base}?tab=series`);
  await page.getByPlaceholder("Naam van de reeks").fill("Reeks D/E");
  await submitWith(page, "Reeks toevoegen");
  await page.getByRole("link", { name: /Reeks D\/E/ }).click();
  // The rankings come from the name.
  await expect(page.getByLabel("D", { exact: true })).toBeChecked();
  await expect(page.getByLabel("C", { exact: true })).not.toBeChecked();
  await page.getByLabel(/^Met handicap/).check();
  await submitWith(page, "Bewaren");
  await expect(page.getByText("Bewaard.")).toBeVisible();
  for (const [last, ranking] of [["Aerts", "D0"], ["Bosmans", "E0"], ["Cools", "C6"]]) {
    await page.getByPlaceholder("Naam", { exact: true }).fill(last);
    await page.getByPlaceholder("Klassement").fill(ranking);
    await submitWith(page, "Speler toevoegen");
    await expect(page.getByText(last, { exact: false }).first()).toBeVisible();
  }
  await expect(page.locator("li", { hasText: "Cools" }).getByText("Klassement is te hoog voor deze reeks")).toBeVisible();
  await page.locator("li", { hasText: "Cools" }).getByRole("button", { name: "Verwijder" }).click();
  await expect(page.locator("li", { hasText: "Cools" })).toHaveCount(0);
  await submitWith(page, "Loting uitvoeren");
  await expect(page.getByRole("heading", { name: "Poule 1" })).toBeVisible();

  // E0 starts every set at 2 against D0: the match says so, and a score below it is refused.
  await page.goto(`${base}/play`);
  await page.getByRole("button", { name: /Nog te spelen/ }).click();
  await expect(page.getByText("start 0-2").first()).toBeVisible();
  await page.getByRole("button", { name: /Poules/ }).click();
  await page.getByRole("button", { name: "Ingeven" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("elke set begint op 0-2")).toBeVisible();
  const fill = async (b: string) => {
    for (const i of [0, 1, 2]) {
      await dialog.locator("input[inputmode=numeric]").nth(i * 2).fill("11");
      await dialog.locator("input[inputmode=numeric]").nth(i * 2 + 1).fill(b);
    }
    await dialog.getByRole("button", { name: "Bewaren" }).click();
  };
  await fill("1");
  await expect(dialog.getByRole("alert")).toContainText("handicap");
  await fill("7");
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/acties? wacht/)).toBeHidden({ timeout: 15_000 });

  // The ranking adds up the points per place (two players: 24 and 12).
  await page.goto("/tournaments");
  await page.getByPlaceholder(/Clubcriterium/).fill(`Klassement ${name}`);
  await submitWith(page, "Klassement maken");
  await expect(page.getByRole("heading", { name: `Klassement ${name}` })).toBeVisible();
  await page.getByRole("checkbox", { name }).check();
  await submitWith(page, "Opslaan");
  await expect(page.getByRole("row", { name: /1 Aerts/ })).toContainText("24");
  await expect(page.getByRole("row", { name: /2 Bosmans/ })).toContainText("12");
  // Everybody can open the link, without logging in.
  const link = await page.locator('a[href*="/t/ranking/"]').getAttribute("href");
  await page.context().clearCookies();
  await page.goto(new URL(link!).pathname);
  await expect(page.getByRole("row", { name: /1 Aerts/ })).toBeVisible();
});

test("interclub: volgorde van de partijen, agenda per ploeg, handicap en het reglement", async ({ page, request }) => {
  await login(page, "interclub@e2e.test");
  await page.goto("/club");
  await page.locator("main").getByRole("link", { name: /^Interclub/ }).first().click();
  await page.getByRole("link", { name: /^Opstellingen per speelweek/ }).click();
  await page.getByRole("link", { name: "Volgorde van de partijen afdrukken" }).click();
  // Sixteen games; the first one is player 4 against player 2, and player 1 of the home team umpires.
  const sheet = page.getByRole("region", { name: "TTC Interclub A" });
  await expect(sheet.locator("table").last().locator("tbody tr")).toHaveCount(17);
  await expect(sheet.locator("table").last().locator("tbody tr").first()).toContainText("Wout Interclub");
  await expect(sheet.getByText("Pauze van 5 minuten")).toBeVisible();

  // The link of a team calendar works without logging in and holds no names of players.
  await page.goto(`${page.url().split("/order")[0]}/calendar`);
  const link = page.getByLabel("Link van TTC Interclub D");
  const feed = await request.get(await link.inputValue());
  expect(feed.headers()["content-type"]).toContain("text/calendar");
  const text = await feed.text();
  expect(text).toContain("SUMMARY:TTC Interclub D - Bezoekers D");
  expect(text).not.toContain("Wout");

  await page.goto("/matches/handicap");
  await page.getByLabel("Speler 1", { exact: true }).selectOption({ label: "C0" });
  await page.getByLabel("Speler 2", { exact: true }).selectOption({ label: "E0" });
  await expect(page.getByLabel("Punten van speler 2")).toHaveText("4");
  await expect(page.getByText("Speler 2 begint elke set met 4 punten.")).toBeVisible();
  await page.getByRole("link", { name: "Handicaptabel" }).click();
  await expect(page.getByRole("heading", { name: "Punten voorgift per set" })).toBeInViewport();
  await expect(page.getByRole("link", { name: "Documenten kiezen en nakijken" })).toHaveCount(0);
});

test("beheerder kijkt de regels na voor het seizoen", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/admin");
  await page.getByRole("link", { name: /^Regels die de app nakijkt/ }).click();
  const rule = page.locator("article#dual");
  await rule.getByLabel("Bladzijde").fill("44");
  await rule.getByRole("checkbox").check();
  await submitWith(page, "Opslaan");
  await expect(page.getByText("Bewaard.")).toBeVisible();
  await expect(rule.getByRole("checkbox")).toBeChecked();
  await expect(rule).toContainText("nagekeken voor");
  await expect(rule.getByLabel("Bladzijde")).toHaveValue("44");
});

test("live dubbel: opslag, wissel van kant en time-out", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/live");
  await page.getByRole("link", { name: /E2E Tornooi/ }).first().click();
  await page.getByText("Ik ben ter plaatse: partij starten").click();
  await expect(page.locator("[name=partner_id]")).toBeHidden();
  await page.getByLabel("Dubbelspel").check();
  await page.getByRole("combobox", { name: "Speler", exact: true }).selectOption({ index: 1 });
  await page.getByRole("combobox", { name: "Partner", exact: true }).selectOption({ index: 2 });
  await page.getByLabel("Tegenstander", { exact: true }).fill("Xander Tegen");
  await page.getByLabel("Partner aan de overkant").fill("Yves Tegen");
  await page.getByRole("combobox", { name: "Partij" }).selectOption("3");
  await submitWith(page, "Start de partij");
  await expect(page).toHaveURL(/\/live\/game\/[0-9a-f-]{36}$/);
  // Our side serves; the partner of the other side receives first.
  const us = page.getByRole("button", { name: /^Punt voor .* \/ / }).first();
  const them = page.getByRole("button", { name: "Punt voor Xander Tegen / Yves Tegen" });
  await page.getByRole("group", { name: "Wie slaat nu op?" }).getByRole("button").first().click();
  await page.getByRole("group", { name: "Wie ontvangt eerst?" }).getByRole("button", { name: "Yves Tegen" }).click();
  await expect(us).toContainText("slaat op");
  await expect(them).toContainText("Yves Tegen ontvangt");
  await us.click();
  await us.click();
  await expect(them).toContainText("Yves Tegen slaat op");
  for (let i = 0; i < 9; i++) await us.click();
  await expect(page.getByRole("status")).toHaveText(/Wissel van kant/);
  // Set 2: the others start, and choose who.
  await page.getByRole("group", { name: "Wie slaat eerst op in deze set?" }).getByRole("button", { name: "Yves Tegen" }).click();
  await expect(them).toContainText("Yves Tegen slaat op");
  // Taps are saved one after the other: loading the page again before the last one is in would drop it.
  const saved = page.waitForResponse((r) => r.url().endsWith("/rpc/live_umpire") && r.request().postDataJSON()?.p_action === "timeout" && r.ok());
  await page.getByRole("button", { name: "Time-out voor Xander Tegen / Yves Tegen" }).click();
  await expect(page.getByRole("timer")).toHaveText(/Time-out: (60|5\d) s/);
  // Everything is saved: the same after loading the page again.
  await saved;
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("timer")).toHaveText(/Time-out: \d+ s/, { timeout: 2000 });
    await expect(page.getByRole("button", { name: /Yves Tegen slaat op/ }).or(them)).toContainText("Yves Tegen slaat op", { timeout: 2000 });
  }).toPass();
  await page.getByRole("button", { name: /^Time-out van Xander.* terugnemen/ }).click();
  await expect(page.getByRole("button", { name: "Time-out voor Xander Tegen / Yves Tegen" })).toBeVisible();
  await page.getByRole("link", { name: "Regels voor opslag en time-out" }).click();
  await expect(page.getByRole("heading", { name: "Opslag, wissel van kant" })).toBeVisible();
  // Leave no game in progress for the other tests.
  await page.goBack();
  await page.getByText("Per vergissing gestart?").click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Partij verwijderen" }).click();
  await expect(page).toHaveURL(/\/live\/[0-9a-f-]{36}\?msg=removed/);
});

test("dubbelreeks in een tornooi: paren vormen, loten en spelen", async ({ page }) => {
  await login(page, "tornooi@e2e.test");
  await page.goto("/tournaments");
  await page.getByPlaceholder("Naam", { exact: true }).fill(`E2E dubbel ${Date.now()}`);
  await submitWith(page, "Tornooi maken");
  await expect(page.getByText("Tornooi gemaakt.")).toBeVisible();
  const base = page.url().split("?")[0];
  await page.goto(`${base}?tab=series`);
  await page.getByPlaceholder("Naam van de reeks").fill("Dubbel C");
  await submitWith(page, "Reeks toevoegen");
  await page.getByRole("link", { name: /Dubbel C/ }).click();
  await expect(page.getByLabel(/^Dubbelspel/)).toBeChecked();
  const add = async (last: string, partner?: string) => {
    await page.getByLabel("Naam", { exact: true }).fill(last);
    await page.getByLabel("Klassement", { exact: true }).fill("C2");
    if (partner) await page.getByLabel("Partner: Naam").fill(partner);
    await submitWith(page, "Dubbel toevoegen");
    await expect(page.locator("li", { hasText: last }).first()).toBeVisible();
  };
  await add("Adams", "Baert");
  await add("Claes", "Daems");
  await add("Eykens");
  await add("Franck");
  await submitWith(page, "Loting uitvoeren");
  await expect(page.getByText(/Nog zonder partner: Eykens, Franck/)).toBeVisible();
  await page.getByLabel("Partner voor Eykens").selectOption({ label: "Franck" });
  await page.locator("li", { hasText: "Eykens" }).first().getByRole("button", { name: "Vorm dubbel" }).click();
  await expect(page.getByText("Eykens / Franck")).toBeVisible();
  await submitWith(page, "Loting uitvoeren");
  await expect(page.getByRole("heading", { name: "Poule 1" })).toBeVisible();
  await expect(page.getByText("Adams / Baert").filter({ visible: true }).first()).toBeVisible();
});
