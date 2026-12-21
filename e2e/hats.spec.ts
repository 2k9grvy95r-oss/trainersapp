import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// Hats: the admin gives a trainer an extra club task, the trainer then has a second hat.
test("taken aanvinken en van pet wisselen", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await login(page, "admin@e2e.test");
  await page.goto("/tournaments");
  const club = (await page.locator("select[name=org] option", { hasText: "TTC E2E" }).getAttribute("value"))!.split(":")[1];
  const setTask = async (on: boolean) => {
    await page.goto(`/people/club/${club}`);
    await page.getByRole("link", { name: "Taken van Tina Trainer wijzigen" }).click();
    await page.getByLabel(/^Penningmeester/).setChecked(on);
    await page.getByRole("button", { name: "Bewaren" }).click();
    await expect(page.getByText("Bewaard.")).toBeVisible();
  };
  await setTask(true);
  await expect(page.locator("main li", { hasText: "Tina Trainer" })).toContainText("Penningmeester");

  const other = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: "nl-BE" });
  try {
    const p = await other.newPage();
    await login(p, "trainer@e2e.test");
    // On a laptop the hats and the menu are in the side menu.
    const side = p.locator("aside");
    await expect(side.getByRole("link", { name: "Oefenbank" })).toBeVisible();
    await side.getByRole("button", { name: "Club" }).click();
    await side.getByRole("link", { name: "Financiën" }).click();
    await expect(p.getByRole("heading", { name: "Financiën", level: 1 })).toBeVisible();
    await side.getByRole("button", { name: "Trainer" }).click();
    await expect(side.getByRole("link", { name: "Trainingen" })).toBeVisible();
  } finally {
    await other.close();
    await setTask(false);
  }
});
