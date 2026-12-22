import { expect, test } from "@playwright/test";
import { login, submitWith } from "./helpers";

// The main path of a trainer: log in, build a training, play it, evaluate it.
test.describe.configure({ mode: "serial" });

test("startscherm toont Vandaag", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await expect(page.getByRole("heading", { name: /^(Vandaag|Volgende training)/ })).toBeVisible();
  // Bottom bar of a trainer, and tiles on the home screen.
  const bar = page.getByRole("navigation").last();
  for (const item of ["Home", "Trainingen", "Oefenbank", "Spelers", "Wedstrijden"]) await expect(bar.getByRole("link", { name: item })).toBeVisible();
  await page.getByRole("link", { name: /^Cijfers/ }).click();
  // Dashboard of a head trainer: the club in one dark card with counters.
  await expect(page.getByText("Aanwezigheid deze maand")).toBeVisible();
  await expect(page.locator(".hero").getByText("Groepen", { exact: true })).toBeVisible();
});

test("training maken, oefening kiezen, afdrukken en evalueren", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/trainings/new");
  await page.getByLabel("Sjabloon").selectOption({ label: "90 minuten – wedstrijdperiode (90 min)" });
  // The template brings its own duration.
  await expect(page.getByLabel("Totale duur (minuten)")).toHaveValue("90");
  await submitWith(page, "Training aanmaken");
  // A new training opens on its blocks; the overview has tiles for the other parts.
  await expect(page).toHaveURL(/\/trainings\/[0-9a-f-]{36}\?tab=blocks$/);
  const blocksUrl = page.url();

  // Guide box: the template sets the competition period.
  await page.goto(blocksUrl.replace("tab=blocks", "tab=guide"));
  await expect(page.getByText("📘 Leidraad")).toBeVisible();
  await expect(page.getByText(/Verdeling van de tafeltijd \(Wedstrijdperiode\)/)).toBeVisible();
  await page.goto(blocksUrl);

  // Pick card 34 in the control block.
  const block = page.locator("article", { has: page.getByRole("heading", { name: /Controle-oefening/ }) });
  // (the fixed bottom bar on a phone can cover a link right after scrolling: follow it directly)
  await page.goto((await block.getByRole("link", { name: /Oefenkaart kiezen/ }).getAttribute("href"))!);
  await block.getByLabel("Zoeken").fill("34");
  await block.getByRole("button", { name: "Zoeken" }).click();
  await block.getByRole("button", { name: "Toevoegen" }).first().click();
  await expect(page.getByText("Oefening toegevoegd")).toBeVisible();

  // Execution: point after 6 contacts.
  const card = page.locator("article", { has: page.getByRole("heading", { name: /Controle-oefening/ }) });
  await card.getByLabel("Uitvoering").selectOption("point");
  await card.getByLabel("balcontacten").fill("6");
  await card.getByRole("button", { name: "Bewaren" }).first().click();
  await expect(page.getByText("Bewaard.")).toBeVisible();

  const trainingUrl = new URL(page.url()).pathname;
  await page.goto(`${trainingUrl}/print`);
  await expect(page.getByText(/34 \(○ 6\)/)).toBeVisible();

  await page.goto(`${trainingUrl}/evaluate`);
  // One score for the whole group; it counts for every player who was there.
  const exercise = page.locator('section[id^="ex-"]').first();
  await exercise.getByRole("button", { name: "Score voor de groep: 3" }).click();
  await expect(page.getByText("Automatisch bewaard")).toBeVisible();
  await expect(exercise.getByText("3 · groep").first()).toBeVisible();
  // A player who stands out: own score and an internal note.
  await exercise.getByText("3 · groep").first().click();
  await exercise.getByRole("button", { name: /^Eigen score .*: 5$/ }).click();
  await exercise.getByLabel(/Interne nota/).fill("Sterke backhand vandaag");
  await exercise.getByLabel(/Externe nota/).click();
  await expect(page.getByText("Automatisch bewaard")).toBeVisible();
  await page.reload();
  await expect(page.locator('section[id^="ex-"]').first().getByText(/5 ★/)).toBeVisible();
});

test("groep: spelers aanvinken en uitnodigingslink met QR-code", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/groups");
  await page.getByRole("link", { name: /Jeugd A/ }).first().click();
  await page.getByRole("link", { name: /^Uitnodigen/ }).click();
  await expect(page.getByRole("heading", { name: "Uitnodigingslink" })).toBeVisible();
  await expect(page.locator("#invite svg")).toBeVisible();
  await expect(page.getByRole("link", { name: "Delen via WhatsApp" })).toHaveAttribute("href", /wa\.me/);
});

test("spelersrapport met periodekiezer", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/groups");
  await page.getByRole("link", { name: /Jeugd A/ }).first().click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  await page.goto((await page.getByRole("link", { name: "← TTC E2E" }).getAttribute("href"))!);
  await expect(page).toHaveURL(/\/clubs\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: /^Alle spelers/ }).click();
  await page.goto((await page.getByRole("link", { name: "Peeters Lien" }).first().getAttribute("href"))!);
  await page.getByRole("link", { name: /Spelersrapport/ }).click();
  await expect(page.getByRole("heading", { name: "Spelersrapport: Lien Peeters" })).toBeVisible();
  await expect(page.getByText("Aanwezigheid", { exact: true })).toBeVisible();
  await page.getByLabel("Periode").selectOption("prevSeason");
  await page.getByRole("button", { name: "Toon" }).click();
  await expect(page).toHaveURL(/p=prevSeason/);
  await expect(page.getByRole("button", { name: "PDF maken" })).toBeVisible();
});

test("groepsrapport openen", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/groups");
  await page.getByRole("link", { name: /Jeugd A/ }).first().click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: /Groepsrapport/ }).click();
  await expect(page.getByRole("heading", { name: "Groepsrapport: Jeugd A" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Aanwezigheid per speler" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Peeters Lien" })).toBeVisible();
});

test("seizoensoverzicht en matchrapport openen", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/matches");
  await page.getByRole("link", { name: /Seizoensoverzicht/ }).click();
  await expect(page.getByRole("heading", { name: "Seizoensoverzicht: TTC E2E" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Peeters Lien" })).toBeVisible();
  await page.getByRole("link", { name: /E2E Tornooi/ }).click();
  await expect(page.getByRole("heading", { name: "Matchrapport: E2E Tornooi" })).toBeVisible();
  await expect(page.getByText("11-8 9-11 11-6 11-4")).toBeVisible();
});

test("clubrapport openen en exporteren", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/groups");
  await page.getByRole("link", { name: /Jeugd A/ }).first().click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  await page.goto((await page.getByRole("link", { name: "← TTC E2E" }).getAttribute("href"))!);
  await page.getByRole("link", { name: /Clubrapport/ }).click();
  await expect(page.getByRole("heading", { name: "Clubrapport: TTC E2E" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Trainers vergelijken" })).toBeVisible();
  const href = await page.getByRole("link", { name: /Excel/ }).last().getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.headers()["content-type"]).toContain("text/csv");
  expect(await res.text()).toContain("Peeters Lien");
});

test("clubstatistiek openen en een blok exporteren", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/");
  await page.getByRole("link", { name: /Clubstatistiek/ }).first().click();
  await expect(page.getByRole("heading", { name: "Clubstatistiek: TTC E2E" })).toBeVisible();
  for (const block of ["Leden en gebruik", "Training", "Interclub", "Tornooien", "Klassement", "Ontwikkeling", "Live"])
    await expect(page.getByRole("heading", { level: 2, name: block, exact: true })).toBeVisible();
  const href = await page.locator("#training").getByRole("link", { name: /Excel/ }).getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.headers()["content-type"]).toContain("text/csv");
  expect(await res.text()).toContain("Trainingen gegeven");
});

test("matchstatistiek van een speler", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/groups");
  await page.getByRole("link", { name: /Jeugd A/ }).first().click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}$/);
  await page.goto((await page.getByRole("link", { name: "← TTC E2E" }).getAttribute("href"))!);
  await page.getByRole("link", { name: /^Alle spelers/ }).click();
  await page.goto((await page.getByRole("link", { name: "Peeters Lien" }).first().getAttribute("href"))!);
  await page.getByRole("link", { name: /Matchstatistiek/ }).click();
  await expect(page.getByRole("heading", { name: "Matchstatistiek" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Per klassement van de tegenstander" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Interclub en tornooien" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Uitslagen in sets" })).toBeVisible();
});

test("leidraad en oefenkaart openen", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/guide");
  await expect(page.getByRole("heading", { name: "Periodes in het seizoen" })).toBeVisible();
  await page.goto("/exercises?q=34");
  await page.getByRole("link", { name: /^34/ }).first().click();
  await expect(page.getByRole("heading", { name: "Balwegen" })).toBeVisible();
  await page.screenshot({ path: "test-results/screens/oefenkaart.png", fullPage: true });
  // Tapping the drawing opens it full screen; the cross closes it again.
  await page.getByRole("button", { name: "Tik om de tekening groot te zien" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/screens/oefenkaart-tekening-groot.png" });
  await dialog.getByRole("button", { name: "Sluiten" }).click();
  await expect(dialog).toBeHidden();
});

test("buitenlandse tegenstander toevoegen telt mee in head-to-head", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/matches");
  await page.getByRole("link", { name: /E2E Tornooi/ }).first().click();
  await expect(page.getByRole("heading", { name: "E2E Tornooi" })).toBeVisible();
  await page.getByRole("link", { name: /^Partijen/ }).click();
  await page.getByRole("button", { name: "+ Nieuwe buitenlandse tegenstander" }).click();
  await page.getByLabel("Naam", { exact: true }).first().fill("Jan Jansen");
  // The name of a select in a label also holds the chosen option ("Land 🇳🇱 Nederland").
  await page.getByRole("combobox", { name: /^Land/ }).first().selectOption("NL");
  await page.getByLabel("Klassement in zijn land").fill("1850 pt");
  await page.getByLabel(/Vergelijkbaar Belgisch klassement/).fill("C2");
  await page.getByRole("textbox", { name: /^Sets/ }).fill("11-8 11-9 11-5");
  await submitWith(page, "Toevoegen en beoordelen");
  await expect(page.getByRole("heading", { name: /tegen 🇳🇱 Jan Jansen/ })).toBeVisible();
  await page.getByRole("link", { name: /Alle partijen tegen deze tegenstander/ }).click();
  await expect(page.getByText("Jan Jansen").first()).toBeVisible();
});

test("partij taggen: werkpunt met oefeningen", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/matches");
  await page.getByRole("link", { name: /E2E Tornooi/ }).first().click();
  await page.getByRole("link", { name: /^Partijen/ }).click();
  await page.goto((await page.getByRole("link", { name: /Details en nota's/ }).first().getAttribute("href"))!);
  await page.goto((await page.getByRole("link", { name: /Partij taggen|Verder taggen/ }).getAttribute("href"))!);
  await expect(page.getByRole("heading", { name: "Partij taggen" })).toBeVisible();
  await expect(page.getByText("De video blijft op je toestel")).toBeVisible();
  // Five returns, four of them into the net: return becomes a work point.
  for (const outcome of ["Fout (net)", "Fout (net)", "Fout (net)", "Fout (net)", "Punt Lien"]) {
    await page.getByRole("button", { name: "Return", exact: true }).click();
    await page.getByRole("button", { name: outcome }).click();
  }
  await expect(page.getByText("1 – 4")).toBeVisible();
  await expect(page.getByText(/5 punten bewaard/)).toBeVisible();
  await page.getByRole("link", { name: "← Terug naar de partij" }).click();
  await expect(page.getByRole("heading", { name: "Analyse van de punten" })).toBeVisible();
  await expect(page.getByText("4 van de 5 fout.")).toBeVisible();
  await page.getByRole("button", { name: "Als persoonlijk doel" }).click();
  await expect(page.getByText("Het werkpunt staat bij de persoonlijke doelen.")).toBeVisible();
});

test("live: partij starten, punten tikken en meldingen aanzetten", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.getByRole("link", { name: /^Live:/ }).click();
  await expect(page.getByRole("heading", { name: "Live" })).toBeVisible();
  // The tournament of yesterday is still listed (finished matches stay 3 days).
  await page.getByRole("link", { name: /E2E Tornooi/ }).first().click();
  // The start form is closed by default (Nico): open it first.
  await page.getByText("Ik ben ter plaatse: partij starten").click();
  await page.getByRole("combobox", { name: "Speler", exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Tegenstander").fill("Live Tegenstander");
  await submitWith(page, "Start de partij");
  await expect(page).toHaveURL(/\/live\/game\/[0-9a-f-]{36}$/);
  const tap = page.getByRole("button", { name: /^Punt voor Lien/ });
  for (let i = 0; i < 11; i++) await tap.click();
  await expect(page.getByText("Sets 1 – 0")).toBeVisible();
  await page.getByRole("button", { name: "Setstand typen" }).click();
  await page.getByLabel("Lien Peeters", { exact: true }).fill("9");
  await page.getByLabel("Live Tegenstander", { exact: true }).fill("11");
  await page.getByRole("button", { name: "Bewaar" }).click();
  await expect(page.getByText("Sets 1 – 1")).toBeVisible();
  await page.getByRole("button", { name: "Ongedaan maken" }).click();
  await expect(page.getByText("Sets 1 – 0")).toBeVisible();
  // Saved on the server: the match page shows the game in progress.
  await page.getByRole("link", { name: /Terug/ }).click();
  await expect(page.getByText("1 – 0").first()).toBeVisible();
  await page.getByRole("button", { name: "Meldingen aan voor deze wedstrijd" }).click();
  await expect(page.getByText("Je krijgt een melding na elke set en na elke partij.")).toBeVisible();
});

test("reeks plannen: elke week, schoolvakantie overslaan", async ({ page }) => {
  await login(page, "trainer@e2e.test");
  await page.goto("/trainings/new");
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  await page.getByLabel("Datum", { exact: true }).fill(day(7));
  await page.getByLabel("Herhalen").selectOption({ label: "Elke week" });
  await page.getByLabel("Tot en met").fill(day(28));
  await expect(page.getByText("4 trainingen")).toBeVisible();
  // Nothing is skipped until the trainer ticks it.
  await page.getByLabel("Schoolvakanties").check();
  await expect(page.getByText("E2E vakantie")).toBeVisible();
  await expect(page.getByText("3 trainingen")).toBeVisible();
  await page.getByRole("button", { name: "Training aanmaken" }).click();
  await expect(page.getByText("De reeks is aangemaakt.")).toBeVisible();
});
