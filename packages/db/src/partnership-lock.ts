// The lock taken first by every write that checks rows other writes change:
// money out of an account, ballots and periods (docs/bloco-4.md). A pocket
// expense checks none of them, so it doesn't take it.
import { eq } from "drizzle-orm";
import type { Transaction } from "./jobs.js";
import { partnerships } from "./schema.js";

/**
 * Holds the partnership's row until the transaction ends, so writes whose
 * checks read each other's rows (an account's balance, whether a ballot is
 * open) run one after the other. It only orders them: the caller refuses
 * with what it reads after this, in later statements, which in READ
 * COMMITTED see what the one it waited for committed.
 *
 * NO KEY UPDATE, so inserts that merely reference the partnership don't
 * wait. Take it before any other row lock.
 */
export async function lockPartnership(
  tx: Transaction,
  partnershipId: string,
): Promise<void> {
  await tx
    .select({ id: partnerships.id })
    .from(partnerships)
    .where(eq(partnerships.id, partnershipId))
    .for("no key update");
}
