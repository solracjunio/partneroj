// End-to-end tests (docs/bloco-6.md): the built web app and API, in demo
// mode, in a phone-sized Chromium. `pnpm e2e` builds first.
import { defineConfig, devices } from "@playwright/test";

const WEB = "http://localhost:4173";
const root = "..";

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  forbidOnly: Boolean(process.env["CI"]),
  // The demo takes a few entries a minute from one address, and every test
  // is one entry: a retry would only hide a flaky step.
  retries: 0,
  workers: 1,
  reporter: [
    ["list"],
    ["html", { outputFolder: "../playwright-report", open: "never" }],
  ],
  use: {
    ...devices["Pixel 7"],
    baseURL: WEB,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    // The worker would answer from its cache instead of the server.
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node e2e/api-server.ts",
      cwd: root,
      url: "http://localhost:3000/health",
      // A dev API already on the port is not the one under test.
      reuseExistingServer: false,
      // Time to pull the Postgres image on a cold machine.
      timeout: 120_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    },
    {
      // Serves the built app and proxies /api, as Caddy does.
      command: "pnpm --filter @partneroj/web preview --port 4173 --strictPort",
      cwd: root,
      url: WEB,
      reuseExistingServer: false,
    },
  ],
});
