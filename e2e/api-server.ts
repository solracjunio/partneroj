// The API the E2E tests run against: a throwaway Postgres, prepared as a
// deploy does it, and the built API in demo mode. Playwright starts this as
// one of its web servers and stops it with SIGTERM.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appLogin, prepareDatabase } from "@partneroj/db";
import { startTestDatabase } from "@partneroj/db/testing";

const APP_PASSWORD = "e2e-only";

const database = await startTestDatabase();
await prepareDatabase(database.connectionString, APP_PASSWORD);

// The app logs in as in production, not as the owner of the tables.
const url = new URL(database.connectionString);
url.username = appLogin;
url.password = APP_PASSWORD;

const uploads = await mkdtemp(join(tmpdir(), "partneroj-e2e-"));

const api = spawn(process.execPath, ["apps/api/dist/main.js"], {
  cwd: join(import.meta.dirname, ".."),
  stdio: "inherit",
  // Only what the API needs: nothing from the developer's shell, such as
  // VAPID keys, gets in.
  env: {
    DATABASE_URL: url.toString(),
    DEMO_MODE: "true",
    PUBLIC_URL: "http://localhost:4173",
    PORT: "3000",
    UPLOADS_DIR: uploads,
  },
});

process.once("SIGTERM", () => api.kill("SIGTERM"));
process.once("SIGINT", () => api.kill("SIGTERM"));

api.once("exit", (code) => {
  void Promise.all([
    database.stop(),
    rm(uploads, { recursive: true, force: true }),
  ]).then(() => process.exit(code ?? 0));
});
