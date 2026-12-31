// Getting into the demo (docs/bloco-6.md): no invite and no passkey, only
// the API's demo routes call this.
import { and, count, eq, gte } from "drizzle-orm";
import type { Database } from "./client.js";
import { DEMO_PARTNERSHIP_NAME } from "./demo-seed.js";
import { partnerships } from "./schema.js";
import { type Device, openSession } from "./sessions.js";

/** A session for the visitor just seeded; the token goes in the cookie. */
export async function openDemoSession(
  db: Database,
  visitorMemberId: string,
  device: Device,
): Promise<string> {
  return db.transaction(
    async (tx) => (await openSession(tx, visitorMemberId, device)).token,
  );
}

/** How many visitors got a partnership since then, for the day's limit. */
export async function countDemoPartnershipsSince(
  db: Database,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(partnerships)
    .where(
      and(
        eq(partnerships.name, DEMO_PARTNERSHIP_NAME),
        gte(partnerships.createdAt, since),
      ),
    );
  return row!.total;
}
