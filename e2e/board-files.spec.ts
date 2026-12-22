import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// A file of the VTTL board for "board only": the admin opens it, a trainer or a visitor does not.
test("bestand van het bestuur is afgeschermd", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await login(page, "admin@e2e.test");
  await page.goto("/club");
  const board = await page.locator('main a[href^="/org/wing/"][href$="/board"]').first().getAttribute("href");
  const title = `Vertrouwelijk ${Date.now()}`;
  await page.goto(`${board}?tab=documents`);
  await page.getByLabel("Titel").fill(title);
  await page.getByLabel("Bestand", { exact: true }).setInputFiles({ name: "geheim.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 geheim") });
  await page.getByRole("button", { name: "Toevoegen", exact: true }).click();
  const link = page.getByRole("link", { name: title });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute("href"))!;
  expect(href).toMatch(/^\/club\/documents\//);

  const file = await page.request.get(href);
  expect(file.status()).toBe(200);
  expect(await file.text()).toContain("geheim");
  // The old kind of link, without the one-minute signature, no longer works.
  const old = file.url().replace("/object/sign/", "/object/public/").split("?")[0];
  expect(old).toContain("/object/public/regulations/");
  expect((await page.request.get(old)).ok()).toBe(false);

  const other = await browser.newContext({ locale: "nl-BE" });
  try {
    const p = await other.newPage();
    await login(p, "trainer@e2e.test");
    expect((await p.request.get(href)).status()).toBe(404);
  } finally {
    await other.close();
  }

  // Removing the document also removes the file.
  page.once("dialog", (d) => d.accept());
  await page.locator("li", { hasText: title }).getByRole("button", { name: "Verwijderen" }).click();
  await expect(page.getByRole("link", { name: title })).toHaveCount(0);
});
