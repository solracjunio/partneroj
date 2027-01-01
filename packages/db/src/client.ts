import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export type Database = NodePgDatabase<typeof schema> & { $client: pg.Pool };

/**
 * One pool per process. pg-boss keeps its own pool for its maintenance,
 * but a job that announces an entry is sent on the entry's transaction
 * (see jobs.ts).
 */
export function createDatabase(connectionString: string): Database {
  const pool = new pg.Pool({ connectionString });
  // A connection lost while idle (Postgres restarted) has no query to
  // reject, so the pool emits the error, and with no listener Node would
  // end the process. The pool already dropped it and opens another when
  // needed. Not the whole error: pg-pool hangs the client on it.
  pool.on("error", (error: Error & { code?: string }) => {
    console.error("postgres pool", error.code, error.message);
  });
  return drizzle({ client: pool, schema, casing: "snake_case" });
}
