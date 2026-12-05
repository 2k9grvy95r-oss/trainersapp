import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("trainer kijkt een vertaling na in het Frans", async ({ page, context, baseURL }) => {
  await login(page, "trainer@e2e.test");
  await context.addCookies([{ name: "locale", value: "fr", url: baseURL! }]);
  await page.goto("/exercises");
  const href = await page.locator('li a[href^="/exercises/"]').first().getAttribute("href");
  await page.goto(href!);
  await page.getByText("Vérifier la traduction").click();
  const title = page.locator('textarea[name="title"], textarea[name="instruction"], textarea[name="ball_paths_text"]').first();
  await title.fill("Texte vérifié");
  await page.getByRole("button", { name: "Enregistrer comme vérifiée" }).click();
  await expect(page.getByText("Merci ! La traduction est vérifiée.")).toBeVisible();
  await expect(page.getByText("Texte vérifié").first()).toBeVisible();
});
