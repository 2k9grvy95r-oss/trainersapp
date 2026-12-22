import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// The club changes an activity; a player sees the changed activity in the agenda.
test("clubactiviteit wijzigen en tonen in de agenda van een lid", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const title = `Clubavond ${Date.now()}`;
  await login(page, "admin@e2e.test");
  await page.goto("/tournaments");
  const org = await page.locator("[name=org]").evaluate((el) =>
    el instanceof HTMLSelectElement ? [...el.options].find((o) => o.text.includes("TTC E2E"))!.value : (el as HTMLInputElement).value,
  );
  const path = `/club/${org.split(":")[1]}/activities`;
  await page.goto(path);
  await page.getByText("Nieuwe activiteit", { exact: true }).click();
  await page.getByPlaceholder(/Clubavond/).last().fill(title);
  await page.locator("[name=start_time]").last().fill("19:00");
  await page.getByRole("button", { name: "Aanmaken" }).click();
  await expect(page.getByText(title).first()).toBeVisible();

  // Skip the first date, then change title and hour: the skipped date stays skipped.
  const dates = page.locator("main .card", { hasText: title }).filter({ has: page.getByRole("button", { name: "Deze keer niet" }) });
  await expect(dates).toHaveCount(9);
  await dates.first().getByRole("button", { name: "Deze keer niet" }).click();
  await expect(dates).toHaveCount(8);
  const card = page.locator("main .card", { hasText: title }).filter({ hasText: "Wijzigen" });
  await card.getByText("Wijzigen", { exact: true }).click();
  await card.locator("[name=title]").fill(`${title} nieuw`);
  await card.locator("[name=start_time]").fill("20:15");
  await expect(card.locator("[name=skip]")).toBeChecked();
  await card.getByRole("button", { name: "Opslaan" }).click();
  await expect(page.getByText(`${title} nieuw`).first()).toBeVisible();
  await expect(dates).toHaveCount(8);

  const other = await browser.newContext({ locale: "nl-BE", viewport: { width: 390, height: 844 } });
  try {
    const p = await other.newPage();
    await login(p, "speler@e2e.test");
    await p.goto("/agenda");
    const row = p.getByRole("link", { name: new RegExp(`20:15.*${title} nieuw`) });
    await expect(row.first()).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/agenda.png`, fullPage: true });
  } finally {
    await other.close();
  }
  if (process.env.SHOTS) {
    await card.getByText("Wijzigen", { exact: true }).click();
    await page.screenshot({ path: `${process.env.SHOTS}/gsm.png`, fullPage: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.screenshot({ path: `${process.env.SHOTS}/laptop.png`, fullPage: true });
  }
  page.once("dialog", (d) => d.accept());
  await card.getByRole("button", { name: "Verwijderen" }).click();
  await expect(page.getByText(title)).toHaveCount(0);
});
