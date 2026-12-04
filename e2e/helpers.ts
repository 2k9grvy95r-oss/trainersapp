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

// Submit through the button's own form. On the CI phone emulation a plain click can be
// "intercepted" by a native select right above the button.
export async function submitWith(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).evaluate((b) => {
    const button = b as HTMLButtonElement;
    button.form!.requestSubmit(button);
  });
}
