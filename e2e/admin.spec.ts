import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("admin keurt labels goed per kaartsoort", async ({ page }) => {
  await login(page, "admin@e2e.test");
  await page.goto("/admin/labels");
  await expect(page.getByRole("heading", { name: "Oefeningen labelen" })).toBeVisible();
  const row = page.locator("li", { hasText: "Opwarming" });
  if (await row.count()) {
    await row.getByRole("button", { name: "Alles goedkeuren" }).click();
    await expect(page.getByText("Bewaard.")).toBeVisible();
  }
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Foutmeldingen" })).toBeVisible();
});
