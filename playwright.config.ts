import { defineConfig, devices } from "@playwright/test";

// Screen tests (G6): run against a local Supabase stack and a production build.
// See e2e/README.md. Locally: E2E_BASE_URL=http://localhost:3100 npx playwright test
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  workers: 1, // the tests share one test club
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    locale: "nl-BE",
    timezoneId: "Europe/Brussels",
    trace: "off",
    screenshot: "only-on-failure",
    ...(process.env.PW_CHROMIUM ? { launchOptions: { executablePath: process.env.PW_CHROMIUM } } : {}),
  },
  projects: [{ name: "gsm", use: { ...devices["Pixel 7"] } }],
});
