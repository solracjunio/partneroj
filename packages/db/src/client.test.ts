import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createDatabase, type Database } from "./client.js";
import { startTestDatabase, type TestDatabase } from "./testing.js";

let t: TestDatabase;
let db: Database;
beforeAll(async () => {
  t = await startTestDatabase();
  db = createDatabase(t.connectionString);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await db?.$client.end();
  await t?.stop();
});

async function backendPid(): Promise<number> {
  const { rows } = await db.$client.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  return rows[0]!.pid;
}

describe("createDatabase", () => {
  it("logs a lost idle connection and opens another", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lost = await backendPid();

    // As when Postgres restarts: the server ends a connection that sits
    // idle in the pool, so no query is there to take the error.
    await t.db.$client.query("select pg_terminate_backend($1)", [lost]);

    await vi.waitFor(() => {
      expect(log).toHaveBeenCalledWith(
        "postgres pool",
        "57P01",
        "terminating connection due to administrator command",
      );
    });
    expect(await backendPid()).not.toBe(lost);
  });
});
