import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import type { Database } from "./client.js";
import type { Transaction } from "./jobs.js";
import { periods } from "./schema.js";

/** Writers call this after taking the partnership lock. */
export async function isAccrualClosed(
  db: Database | Transaction,
  projectId: string,
  accrualOn: string,
): Promise<boolean> {
  const [closed] = await db
    .select({ id: periods.id })
    .from(periods)
    .where(
      and(
        eq(periods.projectId, projectId),
        isNotNull(periods.closedAt),
        lte(periods.startsOn, accrualOn),
        gte(periods.endsOn, accrualOn),
      ),
    )
    .limit(1);
  return closed !== undefined;
}
