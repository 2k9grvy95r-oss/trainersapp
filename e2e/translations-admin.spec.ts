import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("admin past een vertaling aan en gebruikt Excel", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/admin");
  await page.getByRole("link", { name: /Vertalingen/ }).click();
  await expect(page.getByRole("heading", { name: "Vertalingen", exact: true })).toBeVisible();

  // Change the Dutch text of the page's own intro, see it in the app, then restore it.
  await page.getByPlaceholder("Zoek op verwijzing of tekst").fill("translations.excel");
  await page.getByRole("button", { name: "Zoeken" }).click();
  const row = page.locator("li", { has: page.locator("code", { hasText: /^translations\.excel$/ }) });
  await row.locator('textarea[name="text_nl"]').fill("Vertalen met een rekenblad");
  await row.getByRole("button", { name: "Bewaren" }).click();
  await expect(page.getByText("Bewaard.")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Vertalen met een rekenblad/ })).toBeVisible();

  // A text that drops a placeholder is refused.
  await page.getByPlaceholder("Zoek op verwijzing of tekst").fill("translations.page");
  await page.getByRole("button", { name: "Zoeken" }).click();
  const pageRow = page.locator("li", { has: page.locator("code", { hasText: /^translations\.page$/ }) });
  await pageRow.locator('textarea[name="text_nl"]').fill("Pagina zonder nummer");
  await pageRow.getByRole("button", { name: "Bewaren" }).click();
  await expect(page.getByText(/Niet bewaard/)).toBeVisible();

  // Download the Excel file and upload it again unchanged.
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download Excel" }).click();
  const file = await (await download).path();
  await page.locator('input[type="file"]').setInputFiles(file!);
  await page.getByRole("button", { name: "Opladen en bewaren" }).click();
  await expect(page.getByText("Geen teksten gewijzigd.")).toBeVisible();

  // Restore the standard text.
  await page.getByPlaceholder("Zoek op verwijzing of tekst").fill("translations.excel");
  await page.getByRole("button", { name: "Zoeken" }).click();
  await row.getByRole("button", { name: "Standaardtekst terugzetten" }).click();
  await expect(page.getByRole("heading", { name: /Vertalen in Excel/ })).toBeVisible();
});
