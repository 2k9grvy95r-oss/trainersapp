import { expect, test, type Locator, type Page } from "@playwright/test";
import { login } from "./helpers";

// The interclubleider prints the lineups of the week, with drafts and member numbers, on one A4.
test("weekopstelling afdrukken", async ({ page }) => {
  await login(page, "interclub@e2e.test");
  await page.goto("/club");
  await page.locator("main").getByRole("link", { name: /^Interclub/ }).first().click();
  await page.getByRole("link", { name: /^Opstellingen per speelweek/ }).click();
  await page.getByRole("link", { name: "Opstellingen afdrukken" }).click();
  await expect(page.getByRole("heading", { name: "Opstellingen van de speelweek" })).toBeVisible();

  const published = page.locator("section", { hasText: "TTC Interclub A" });
  await expect(published.locator("tr")).toHaveCount(4);
  await expect(published.locator("tr").first()).toContainText("Wout Interclub (C0)");
  await expect(published.locator("tr").first()).toContainText("990000");
  await expect(published).toContainText("Samenkomst ploeg A");
  await expect(published.getByText("Ontwerp")).toHaveCount(0);
  await expect(page.locator("section", { hasText: "TTC Interclub B" }).getByText("Ontwerp")).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Afdrukken" })).toBeHidden();
  await expect(published).toBeVisible();
});

// The interclubleider is no club manager, and still sees the players to choose from.
test("interclubleider ziet de spelers bij verplaatsingen en voorkeuren", async ({ page }) => {
  await login(page, "interclub@e2e.test");
  await page.goto("/club");
  await page.locator("main").getByRole("link", { name: /^Interclub/ }).first().click();
  await page.getByRole("link", { name: /^Verplaatsingen/ }).click();
  await expect(page.getByLabel("Chauffeur", { exact: true }).locator("option")).toHaveCount(5);
  await expect(page.getByLabel("Wedstrijd", { exact: true }).locator("option")).toHaveCount(1);
  await page.goBack();
  await page.getByRole("link", { name: /^Competitievoorkeuren/ }).click();
  await expect(page.locator("main li", { hasText: "Wout Interclub (C0)" })).toContainText("Ik wil interclub spelen");
});

const nextWeek = () => new Date(Date.now() + 7 * 86400000).toLocaleDateString("en-CA", { timeZone: "Europe/Brussels" });

async function openBoard(page: Page) {
  await login(page, "interclub@e2e.test");
  await page.goto("/club");
  await page.locator("main").getByRole("link", { name: /^Interclub/ }).first().click();
  await page.waitForURL(/\/interclub/);
  await page.goto(`${page.url().split("?")[0]}?tab=week&from=${nextWeek()}`);
  await expect(page.locator("[data-slot]").first()).toBeVisible();
  // Start empty, also when an earlier try saved something.
  while (await page.getByRole("button", { name: /weghalen$/ }).count()) await page.getByRole("button", { name: /weghalen$/ }).first().click();
  const save = page.getByRole("button", { name: "Opslaan", exact: true });
  if (await save.count()) {
    await save.click();
    await expect(save).toHaveCount(0);
  }
}

test("opstelling maken door te slepen op een laptop", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, locale: "nl-BE" });
  const page = await context.newPage();
  await openBoard(page);
  const team = (x: string) => page.getByRole("region", { name: `TTC Interclub ${x}` });
  const slot = (x: string, n: number) => team(x).locator("[data-slot]").nth(n - 1);
  const pool = (name: string) => page.locator("[data-player]", { hasText: name });
  const drag = async (from: Locator, to: Locator) => {
    await from.hover();
    await page.mouse.down();
    const box = (await to.boundingBox())!;
    await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
  };

  await drag(pool("Wout"), slot("D", 3)); // places 1 and 2 stay empty
  await expect(slot("D", 3)).toContainText("Wout Interclub");
  await expect(pool("Wout")).toHaveCount(0);
  await drag(pool("Seppe"), slot("D", 1));
  await drag(slot("D", 1), slot("D", 3)); // swap
  await expect(slot("D", 1)).toContainText("Wout");
  await expect(slot("D", 3)).toContainText("Seppe");
  await drag(slot("D", 1), slot("E", 2)); // to the other team
  await expect(slot("D", 1)).toContainText("Kies een speler");
  await expect(slot("E", 2)).toContainText("Wout");
  await drag(pool("Fien"), slot("E", 1)); // absent: allowed, with a warning
  await expect(team("E")).toContainText("Fien Interclub is afwezig op die dag.");
  await drag(slot("E", 1), page.locator("[data-pool]"));
  await expect(slot("E", 1)).toContainText("Kies een speler");

  await page.getByRole("button", { name: "Opslaan", exact: true }).click();
  await expect(page.getByRole("button", { name: "Opslaan", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(slot("D", 1)).toContainText("Kies een speler");
  await expect(slot("D", 3)).toContainText("Seppe");
  await expect(slot("E", 2)).toContainText("Wout");
  await context.close();
});

test("opstelling maken door te tikken op de gsm", async ({ page }) => {
  await openBoard(page);
  const team = page.getByRole("region", { name: "TTC Interclub D" });
  await team.getByRole("button", { name: "Vaste spelers invullen" }).click();
  await expect(team.locator("[data-slot]").nth(0)).toContainText("Seppe");
  await expect(team.locator("[data-slot]").nth(1)).toContainText("Nina");
  await team.getByRole("button", { name: "Plaats 3: kies een speler" }).click();
  const list = page.getByRole("dialog");
  await expect(list.locator("li", { hasText: "Fien" })).toContainText("afwezig");
  await list.getByRole("button", { name: /^Wout/ }).click();
  await expect(team.locator("[data-slot]").nth(2)).toContainText("Wout");
  await team.getByRole("button", { name: /^(Opnieuw publiceren|Publiceren)$/ }).click();
  await expect(team).toContainText("Gepubliceerd");
  await expect(page.getByRole("button", { name: "Opslaan", exact: true })).toHaveCount(0);
});

test("speelweek kiezen en opstellen volgens de index", async ({ page }) => {
  await openBoard(page);
  await page.getByRole("link", { name: "Veteranen", exact: true }).click();
  await expect(page.getByText("Speelweek 3").first()).toBeVisible();
  const team = (x: string) => page.getByRole("region", { name: `TTC Interclub ${x}` });
  const put = async (x: string, n: number, name: string) => {
    await team(x).locator("[data-slot]").nth(n - 1).getByRole("button").first().click();
    await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await expect(team(x).locator("[data-slot]").nth(n - 1)).toContainText(name);
  };
  // Index 2 may not stand on place 1 of the B team: that is place 4 of the club.
  await put("B", 1, "Fien");
  await expect(team("B")).toContainText("Fien Interclub heeft index 2 en mag hoogstens op plaats 2 spelen. Dit is plaats 4");
  // Index 4 may, until a weaker player is second in the A team.
  await put("B", 1, "Seppe");
  await expect(team("B")).not.toContainText("Seppe Interclub heeft index");
  await put("A", 1, "Nina");
  await put("A", 2, "Fien");
  await expect(team("A")).toContainText("Fien Interclub moet boven Nina Interclub staan");
  await team("A").getByRole("button", { name: "Zet op volgorde van index" }).click();
  await expect(team("A").locator("[data-slot]").nth(0)).toContainText("Fien");
  await expect(team("A").locator("[data-slot]").nth(1)).toContainText("Nina");
  await expect(team("B")).toContainText("Seppe Interclub (C4) is sterker geklasseerd dan Nina Interclub (C6), speler 2 van TTC Interclub A.");
  // The chosen week stays in the address of the print page.
  await page.getByRole("button", { name: "Opslaan", exact: true }).click();
  await expect(page.getByRole("button", { name: "Opslaan", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Opstellingen afdrukken" }).click();
  await expect(page.getByText(/Veteranen · Speelweek 3/)).toBeVisible();
  await expect(page.locator("section", { hasText: "TTC Interclub A" })).toContainText("Fien Interclub");
});
