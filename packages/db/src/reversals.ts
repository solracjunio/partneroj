// "Desfazer" (plan section 5, ADR 0006): an entry is never changed; it is
// undone by a reversal, a new entry with the sign inverted. The rules are
// the domain's (createReversal); this file loads what they need and writes
// the result in the same transaction.
import {
  createReversal,
  DomainError,
  isReversalErrorCode,
  type ReversalErrorCode,
} from "@partneroj/domain";
import { and, eq, isNull } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { accountsActive } from "./accounts-categories.js";
import { closeBallotIfDue, closeBallotIfDueIn } from "./ballot-closing.js";
import type { Database } from "./client.js";
import type { Transaction } from "./jobs.js";
import { recordEntryIn, type Entry } from "./record-entry.js";
import { loadLedger } from "./ledger.js";
import { lockPartnership } from "./partnership-lock.js";
import { isUniqueViolation } from "./pg-errors.js";
import { isAccrualClosed } from "./project-periods.js";
import { ballots, entries, projects } from "./schema.js";

/** Why a reversal was refused; the API turns each into a response. */
export type ReversalRefusal =
  | ReversalErrorCode
  | "not-author"
  | "account-archived"
  | "period-closed"
  | "settlement-announced";

export class ReversalRefused extends Error {
  constructor(readonly reason: ReversalRefusal) {
    super(reason);
    this.name = "ReversalRefused";
  }
}

/** The longest reason, the same as an expense's description. */
export const MAX_REASON_LENGTH = 200;

/**
 * Undoes an entry of the actor's partnership, with its feed row, audit and
 * push job (recordEntryIn). Only the author may undo their own entry (ADR
 * 0006); the others will contest through a vote.
 *
 * The domain refuses a missing reason, a second reversal, a reversal of a
 * reversal, the entry a ballot corrected and an account left below zero;
 * this file refuses one that would move money through an archived account
 * (restore it first). The partnership's lock runs two requests one after
 * the other; the unique index on reversal_of stays as the database's own
 * guarantee of one reversal per entry.
 */
export async function reverseEntry(
  db: Database,
  boss: PgBoss,
  actor: { memberId: string; partnershipId: string },
  request: { entryId: string; reason: string },
): Promise<Entry> {
  if (request.reason.trim().length > MAX_REASON_LENGTH) {
    throw new RangeError("reason too long");
  }

  // Close any already-due ballot in its own transaction first so that if the
  // reversal is then refused (e.g. already-reversed by an approved ballot,
  // or account-overdrawn/account-archived), the ballot's closing is not
  // rolled back with the reversal. Scoped to this partnership and author so
  // unauthorized callers never close someone else's ballot.
  const [openBallot] = await db
    .select({ id: ballots.id })
    .from(ballots)
    .innerJoin(entries, eq(entries.id, ballots.entryId))
    .where(
      and(
        eq(ballots.entryId, request.entryId),
        eq(ballots.partnershipId, actor.partnershipId),
        eq(entries.authorId, actor.memberId),
        isNull(ballots.outcome),
      ),
    );
  if (openBallot !== undefined) {
    await closeBallotIfDue(db, boss, openBallot.id);
  }

  try {
    return await db.transaction((tx) => reverseIn(tx, boss, actor, request));
  } catch (error) {
    // If the ballot crossed its deadline between the pre-close and a failed
    // reversal transaction, make sure its closing still sticks.
    if (openBallot !== undefined) {
      await closeBallotIfDue(db, boss, openBallot.id);
    }
    if (isUniqueViolation(error)) throw new ReversalRefused("already-reversed");
    // Only a reversal's own refusals are answers; any other code is a bug.
    if (error instanceof DomainError && isReversalErrorCode(error.code))
      throw new ReversalRefused(error.code);
    throw error;
  }
}

async function reverseIn(
  tx: Transaction,
  boss: PgBoss,
  actor: { memberId: string; partnershipId: string },
  request: { entryId: string; reason: string },
): Promise<Entry> {
  // Two undos of different entries could each find the account covered.
  await lockPartnership(tx, actor.partnershipId);
  const now = new Date();
  const [found] = await tx
    .select({ entry: entries, announcedAt: projects.settlementAnnouncedAt })
    .from(entries)
    .innerJoin(projects, eq(projects.id, entries.projectId))
    .where(
      and(
        eq(entries.id, request.entryId),
        eq(projects.partnershipId, actor.partnershipId),
      ),
    );
  // Another partnership's entry looks the same as one that doesn't exist.
  if (found === undefined) throw new ReversalRefused("entry-not-found");
  const original = found.entry;
  if (original.authorId !== actor.memberId) {
    throw new ReversalRefused("not-author");
  }
  if (found.announcedAt !== null) {
    throw new ReversalRefused("settlement-announced");
  }
  if (await isAccrualClosed(tx, original.projectId, original.accrualOn)) {
    throw new ReversalRefused("period-closed");
  }

  // A category may be archived: the reversal carries the original's to
  // cancel it in the reports, and a category holds no money.
  if (
    !(await accountsActive(tx, [original.fromAccountId, original.toAccountId]))
  ) {
    throw new ReversalRefused("account-archived");
  }

  // The project's whole ledger: the domain looks for an earlier reversal
  // and simulates the balances with this one. The partners' version has
  // one project and no shared account, so the project is all it needs.
  const ledger = await loadLedger(tx, original.projectId);

  const reversal = createReversal(ledger.entries, ledger.weights, {
    // The database gives the real id (uuidv7); the domain only needs one
    // that no entry has.
    id: "new",
    originalId: original.id,
    reason: request.reason,
  });

  const recorded = await recordEntryIn(tx, boss, {
    projectId: original.projectId,
    type: original.type,
    amount: reversal.amount,
    // The same dates as the original: the reversal cancels it in the same
    // period and on the same day of the reports.
    occurredOn: original.occurredOn,
    accrualOn: original.accrualOn,
    fromMemberId: original.fromMemberId,
    fromAccountId: original.fromAccountId,
    toMemberId: original.toMemberId,
    toAccountId: original.toAccountId,
    categoryId: original.categoryId,
    description: original.description,
    authorId: actor.memberId,
    source: "app",
    reversalOf: original.id,
    reversalReason: reversal.reason!,
    // Explicit app clock so reversedAt matches `now` in closeBallotIfDueIn.
    createdAt: now,
  });

  const [openBallot] = await tx
    .select({ id: ballots.id })
    .from(ballots)
    .where(and(eq(ballots.entryId, original.id), isNull(ballots.outcome)));
  if (openBallot !== undefined) {
    await closeBallotIfDueIn(tx, boss, openBallot.id, now);
  }

  return recorded;
}
