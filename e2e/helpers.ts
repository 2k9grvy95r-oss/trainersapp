import { expect, type Page } from "@playwright/test";

export const PASSWORD = "Test-wachtwoord-123";

export async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Inloggen met wachtwoord" }).click();
  await page.getByLabel("E-mailadres").fill(email);
  await page.getByLabel("Wachtwoord").fill(PASSWORD);
  await page.getByRole("button", { name: "Inloggen", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
}
