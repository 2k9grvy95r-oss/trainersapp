import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("meldingen kiezen per soort en een testmelding sturen", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  // Settings are under "Ik" (the initials at the top right), tile Meldingen.
  await page.goto("/");
  await page.getByRole("link", { name: /^Ik: account en instellingen/ }).click();
  await page.getByRole("main").getByRole("link", { name: /^Meldingen/ }).click();
  const section = page.locator("#notifications");
  await expect(section.getByRole("heading", { name: "Meldingen" })).toBeVisible();
  const chatMail = section.getByLabel("Nieuw chatbericht: E-mail");
  await chatMail.check();
  await section.getByRole("button", { name: "Bewaren" }).click();
  await expect(page.getByText("Bewaard.")).toBeVisible();
  await expect(page.locator("#notifications").getByLabel("Nieuw chatbericht: E-mail")).toBeChecked();
  await page.locator("#notifications").getByRole("button", { name: "Stuur mij een testmelding" }).click();
  await expect(page.getByText(/Testmelding verstuurd/)).toBeVisible();
  await page.goto("/notifications");
  await expect(page.getByText("Testmelding: je meldingen werken.").first()).toBeVisible();
});

test("admin ziet de e-mailinstellingen", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/admin?tab=mail");
  await expect(page.getByRole("heading", { name: "E-mail versturen" })).toBeVisible();
  await expect(page.getByLabel("Uitgaande server (bv. smtp.jouwsite.nl)")).toBeVisible();
});
