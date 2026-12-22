import { expect, test } from "@playwright/test";
import { login } from "./helpers";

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
