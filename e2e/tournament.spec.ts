import { expect, test, type Locator } from "@playwright/test";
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
  const swapped = (await swapOption.textContent())!.replace("Wissel met ", "");
  await move.selectOption((await swapOption.getAttribute("value"))!);
  await move.locator("xpath=..").getByRole("button", { name: "OK" }).click();
  // "Bewaard." is still there from the draw: wait for the swap itself.
  await expect(page.locator(`[data-group-n="1"] [data-player-name="${swapped}"]`)).toBeVisible();

  // The same by dragging with the mouse: on a player they swap, on a group the player moves.
  const row = (g: number, i: number) => page.locator(`[data-group-n="${g}"] [data-player]`).nth(i);
  const drag = async (from: Locator, to: Locator) => {
    await to.scrollIntoViewIfNeeded();
    const a = (await from.boundingBox())!;
    await page.mouse.move(a.x + 40, a.y + 10);
    await page.mouse.down();
    const b = (await to.boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + 10, { steps: 8 });
    await expect(page.locator("[data-over]")).toHaveCount(1);
    await page.mouse.up();
  };
  await page.setViewportSize({ width: 1280, height: 1000 });
  const [one, two] = [await row(1, 0).getAttribute("data-player-name"), await row(2, 0).getAttribute("data-player-name")];
  await drag(row(1, 0), row(2, 0));
  // On the rows: the lists to move a player name everyone in the other groups too.
  await expect(page.locator(`[data-group-n="2"] [data-player-name="${one}"]`)).toBeVisible();
  await expect(page.locator(`[data-group-n="1"] [data-player-name="${two}"]`)).toBeVisible();
  await drag(page.locator(`[data-group-n="1"] [data-player-name="${two}"]`), page.getByRole("heading", { name: "Poule 2" }));
  await expect(page.locator('[data-group-n="2"] [data-player]')).toHaveCount(4);
  await expect(page.locator('[data-group-n="1"] [data-player]')).toHaveCount(2);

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
