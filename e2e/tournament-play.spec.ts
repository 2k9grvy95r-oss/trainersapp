import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { login, submitWith } from "./helpers";

// A tournament with one series of four players, drawn into one group (six matches).
async function tournament(page: Page) {
  await page.goto("/tournaments");
  await page.getByPlaceholder("Naam", { exact: true }).fill(`E2E ingeven ${Date.now()}`);
  await submitWith(page, "Tornooi maken");
  await expect(page.getByText("Tornooi gemaakt.")).toBeVisible();
  const base = page.url().split("?")[0];
  await page.goto(`${base}?tab=series`);
  await page.getByPlaceholder("Naam van de reeks").fill("Dames E2E");
  await submitWith(page, "Reeks toevoegen");
  await page.getByRole("link", { name: /Dames E2E/ }).click();
  await page.getByLabel("Spelers per poule").fill("4");
  await submitWith(page, "Bewaren");
  for (const [last, ranking] of [["Aerts", "C2"], ["Bosmans", "C4"], ["Cools", "D0"], ["Dewit", "D2"]]) {
    await page.getByPlaceholder("Naam", { exact: true }).fill(last);
    await page.getByPlaceholder("Klassement").fill(ranking);
    await submitWith(page, "Speler toevoegen");
    await expect(page.getByText(last, { exact: false }).first()).toBeVisible();
  }
  await submitWith(page, "Loting uitvoeren");
  await expect(page.getByRole("heading", { name: "Poule 1" })).toBeVisible();
  return base;
}

async function enter(page: Page, sets: [number, number][]) {
  const dialog = page.getByRole("dialog");
  const inputs = dialog.locator("input[inputmode=numeric]");
  for (const [i, [a, b]] of sets.entries()) {
    await inputs.nth(i * 2).fill(String(a));
    await inputs.nth(i * 2 + 1).fill(String(b));
  }
  await dialog.getByRole("button", { name: "Bewaren" }).click();
  await expect(dialog).toBeHidden();
}

test("uitslagen ingeven aan tafel, ook zonder internet", async ({ page, context }) => {
  test.setTimeout(120_000);
  await login(page, "tornooi@e2e.test");
  const base = await tournament(page);
  await page.goto(`${base}/play`);
  await expect(page.getByText("Online")).toBeVisible();

  // To a table, then the result.
  await page.getByRole("button", { name: /Nog te spelen/ }).click();
  await page.getByRole("button", { name: "Naar tafel" }).first().click();
  await page.getByRole("button", { name: /Bezig aan tafel \(1\)/ }).click();
  // Hall plan: tap the table, then enter on its card.
  await page.getByRole("button", { name: /^Tafel \d+: .+ – / }).click();
  await page.getByRole("button", { name: "Ingeven" }).first().click();
  await enter(page, [[11, 5], [11, 6], [11, 7]]);
  await expect(page.getByRole("button", { name: /Gespeeld \(1\)/ })).toBeVisible();
  await expect(page.getByText(/acties? wacht/)).toBeHidden({ timeout: 15_000 });

  // Without internet: the result counts at once and waits to be sent.
  await context.setOffline(true);
  await page.getByRole("button", { name: /Poules/ }).click();
  await page.getByRole("button", { name: "Ingeven" }).first().click();
  await enter(page, [[9, 11], [11, 9], [11, 4], [11, 8]]);
  await expect(page.getByText("1 actie wacht")).toBeVisible();
  await expect(page.getByText(/Geen internet/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Gespeeld \(2\)/ })).toBeVisible();

  // Back online: sent, and still there after a reload.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("1 actie wacht")).toBeHidden({ timeout: 15_000 });
  await page.reload();
  await expect(page.getByRole("button", { name: /Gespeeld \(2\)/ })).toBeVisible();

  // Search on the match number.
  await page.getByPlaceholder("Zoek speler, scheids of wedstrijdnr").fill("3");
  await expect(page.getByRole("heading", { name: "Gevonden" })).toBeVisible();
  await expect(page.getByText("wedstr. 3", { exact: true }).first()).toBeVisible();

  // Both results are in the CSV for VTTL.
  await page.goto(base);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV downloaden (2 uitslagen)" }).click()]);
  expect(file.suggestedFilename()).toMatch(/_VTTL\.csv$/);
  const lines = (await readFile(await file.path(), "utf8")).split("\r\n").filter(Boolean);
  expect(lines).toHaveLength(2);
  for (const line of lines) expect(line).toMatch(/^T;;;SEN;H;Dames E2E;;\d+;;;3-[01]$/);
});

test("twee laptops geven een andere uitslag: kiezen welke juist is", async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await browser.newPage();
  await login(a, "tornooi@e2e.test");
  const base = await tournament(a);
  await a.goto(`${base}/play`);
  const b = await browser.newPage();
  await login(b, "tornooi@e2e.test");
  await b.goto(`${base}/play`);

  // Laptop B is offline and enters 3-0 for player 1; laptop A enters 0-3 online.
  await b.context().setOffline(true);
  for (const [page, sets] of [[b, [[11, 1], [11, 2], [11, 3]]], [a, [[1, 11], [2, 11], [3, 11]]]] as const) {
    await page.getByRole("button", { name: /Poules/ }).click();
    await page.getByRole("button", { name: "Ingeven" }).first().click();
    await enter(page, sets.map((x) => [...x]) as [number, number][]);
  }
  await expect(a.getByRole("button", { name: /Gespeeld \(1\)/ })).toBeVisible();
  await b.context().setOffline(false);
  await b.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(b.getByText("twee verschillende uitslagen")).toBeVisible({ timeout: 15_000 });
  await b.getByRole("button", { name: /Mijn uitslag: 11-1 11-2 11-3/ }).click();
  await expect(b.getByText("twee verschillende uitslagen")).toBeHidden({ timeout: 15_000 });
  await a.reload();
  await a.getByRole("button", { name: /Gespeeld/ }).click();
  await expect(a.getByText("3-0 (11-1 11-2 11-3)")).toBeVisible();
});

test("live-pagina: niets zichtbaar tot de reeks gepubliceerd is, daarna zonder inloggen", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await login(page, "tornooi@e2e.test");
  const base = await tournament(page);
  await page.goto(base);
  const liveUrl = (await page.getByRole("link", { name: /\/t\// }).getAttribute("href"))!;
  const guest = await browser.newPage();
  await guest.goto(new URL(liveUrl).pathname);
  await expect(guest.getByText("Er staan nog geen reeksen live.")).toBeVisible();

  await page.goto(`${base}?tab=series`);
  await page.getByRole("link", { name: /Dames E2E/ }).click();
  await submitWith(page, "Publiceer live");
  await expect(page.getByText("Live", { exact: true })).toBeVisible();

  await guest.reload();
  await guest.getByRole("button", { name: "Dames E2E" }).click();
  await expect(guest.getByRole("heading", { name: "Poule 1" })).toBeVisible();
  // The umpire of each match still to play is shown.
  await expect(guest.getByText(/^Scheids: /).first()).toBeVisible();
  await guest.getByPlaceholder("Zoek je naam (speler of scheids)").fill("Aerts");
  // One card per person: plays, umpires, series with the group.
  await expect(guest.getByText(/Speler · 1 reeks/)).toBeVisible();
  await expect(guest.getByRole("button", { name: /· Poule 1/ })).toBeVisible();
  // Follow a favourite without logging in: the star keeps them in the Favourites tab.
  await guest.getByRole("button", { name: "Volg deze speler" }).click();
  await guest.getByPlaceholder("Zoek je naam (speler of scheids)").fill("");
  await guest.getByRole("button", { name: "★ Favorieten (1)" }).click();
  await expect(guest.getByText(/AERTS|Aerts/).first()).toBeVisible();
  await expect(guest.getByRole("button", { name: "Niet meer volgen" })).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole("button", { name: "★ Favorieten (1)" })).toBeVisible();
});

test("briefjes afdrukken, scheidsrechter wijzigen, reeks afsluiten met reden en podiumfoto", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, "tornooi@e2e.test");
  const base = await tournament(page);

  // Match sheets: six matches of the group, with the umpire and both match numbers.
  await page.goto(`${base}/print?what=slips`);
  await expect(page.getByText(/6 wedstrijdbriefjes per tafel/)).toBeVisible();
  await expect(page.locator(".slip")).toHaveCount(6);
  await expect(page.locator(".slip").first()).toContainText("Poule 1 · wedstrijd 1");
  await expect(page.locator(".slip").first()).toContainText("Wedstrijdnr. 1");
  await expect(page.locator(".slip").first()).toContainText(/Scheidsrechter: \S+/);
  await page.getByLabel("Briefjes per A4").selectOption("8");
  await expect(page.locator(".sheets.per-8")).toHaveCount(1);
  await page.goto(`${base}/print?what=groups`);
  await expect(page.locator(".group")).toHaveCount(1);

  // Change the umpire by hand while entering, then play the group.
  await page.goto(`${base}/play`);
  await page.getByRole("button", { name: /Poules/ }).click();
  await page.getByRole("button", { name: "Ingeven" }).first().click();
  const dialog = page.getByRole("dialog");
  const umpire = dialog.getByLabel("Scheidsrechter");
  const choice = await umpire.locator("optgroup[label=Spelers] option").last().textContent();
  await umpire.selectOption({ label: choice! });
  await expect(umpire.locator("option:checked")).toHaveText(choice!);
  await dialog.getByRole("button", { name: "Annuleren" }).click();
  // The search also finds who umpires which match.
  const search = page.getByPlaceholder("Zoek speler, scheids of wedstrijdnr");
  await search.fill(choice!.trim().split(" ")[0]);
  await expect(page.getByText(/Straks: wedstr\. \d+|NU aan/).first()).toBeVisible();
  await search.fill("");
  for (let i = 0; i < 6; i++) {
    const first = page.getByRole("button", { name: "Ingeven" }).first();
    await first.click();
    if (i === 0) {
      const d = page.getByRole("dialog");
      await d.getByText("Forfait", { exact: true }).click();
      await d.getByRole("button", { name: /wint door forfait/ }).first().click();
      await expect(d).toBeHidden();
    } else {
      await enter(page, [[11, 5], [11, 6], [11, 7]]);
    }
  }
  // The two best of the group play the final.
  await page.getByRole("button", { name: /Afvalschema/ }).click();
  const final = page.getByRole("button", { name: "Ingeven" });
  if (await final.count()) {
    await final.first().click();
    await enter(page, [[11, 5], [11, 6], [11, 7]]);
  }
  await expect(page.getByText(/acties? wacht/)).toBeHidden({ timeout: 20_000 });

  // Close the series with the reason of the forfeit.
  await page.goto(`${base}?tab=series`);
  await page.getByRole("link", { name: /Dames E2E/ }).click();
  await expect(page.getByRole("heading", { name: "Podium" })).toBeVisible();
  await page.getByLabel(/^Forfait /).fill("Blessure tijdens de wedstrijd");
  await submitWith(page, "Reeks afsluiten");
  await expect(page.getByRole("button", { name: "Heropenen" })).toBeVisible();

  // Podium photo, made smaller in the browser and stored.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await page.locator("input[type=file]").setInputFiles({ name: "podium.png", mimeType: "image/png", buffer: png });
  await expect(page.getByRole("img", { name: "Podiumfoto" })).toBeVisible({ timeout: 20_000 });

  // The report: podium, photo and the reason of the forfeit.
  await page.goto(`${base}/print?what=report`);
  await expect(page.getByRole("heading", { name: /^Verslag / })).toBeVisible();
  await expect(page.locator(".report")).toContainText("Blessure tijdens de wedstrijd");
  await expect(page.locator(".report")).toContainText("afgesloten");
  await expect(page.locator(".report img")).toHaveCount(1);
});
