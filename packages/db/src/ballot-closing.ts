// Closing a ballot and applying its outcome (plan section 3, "Votação";
// docs/bloco-4.md). One place closes every ballot: after a deciding vote,
// after the author reverses the entry, at the deadline job, or on a read
// after the deadline. Idempotent under the partnership lock.
import {
  proposalApplies,
  tallyBallot,
  type Ballot,
  type Outcome,
  type Proposal,
} from "@partneroj/domain";
import { and, asc, eq, isNull, lte } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { accountsActive } from "./accounts-categories.js";
import type { Database } from "./client.js";
import { queueBallotClosedNotification, type Transaction } from "./jobs.js";
import { loadLedger, toDomainEntry } from "./ledger.js";
import { applyMemberBallotRole, memberBallotRole } from "./member-roles.js";
import { lockPartnership } from "./partnership-lock.js";
import { auditJson, recordEntryIn } from "./record-entry.js";
import {
  auditLog,
  ballotProposedEntries,
  ballots,
  ballotVoters,
  entries,
  votes,
} from "./schema.js";

/**
 * The ballot as the domain counts it (tallyBallot): its rule, frozen
 * electorate, deadline, votes, and when the entry's author reversed it,
 * if they did. Undefined for a ballot that doesn't exist.
 */
export async function loadBallot(
  db: Database | Transaction,
  ballotId: string,
): Promise<Ballot | undefined> {
  const [row] = await db
    .select({
      rule: ballots.rule,
      closesAt: ballots.closesAt,
      entryId: ballots.entryId,
    })
    .from(ballots)
    .where(eq(ballots.id, ballotId));
  if (row === undefined) return undefined;

  const electorate = await db
    .select({ memberId: ballotVoters.memberId })
    .from(ballotVoters)
    .where(eq(ballotVoters.ballotId, ballotId));
  const cast = await db
    .select({
      voter: votes.memberId,
      approve: votes.approve,
      at: votes.castAt,
    })
    .from(votes)
    // In no order: the tally sorts them by time.
    .where(eq(votes.ballotId, ballotId));

  return {
    rule: row.rule,
    electorate: electorate.map((v) => v.memberId),
    closesAt: row.closesAt,
    votes: cast.map((v) => ({
      voter: v.voter,
      vote: v.approve ? "yes" : "no",
      at: v.at,
    })),
    reversedAt:
      row.entryId === null ? undefined : await reversedAt(db, row.entryId),
  };
}

/** When the entry was reversed: an entry has at most one reversal. */
async function reversedAt(
  db: Database | Transaction,
  entryId: string,
): Promise<Date | undefined> {
  const [reversal] = await db
    .select({ at: entries.createdAt })
    .from(entries)
    .where(eq(entries.reversalOf, entryId));
  return reversal?.at;
}

export const BALLOT_OUTCOME_REASONS = [
  "account-archived",
  "account-overdrawn",
  "member-role-changed",
  "too-few-admins",
] as const;

export type BallotOutcomeReason = (typeof BALLOT_OUTCOME_REASONS)[number];

function parseOutcomeReason(stored: string | null): BallotOutcomeReason | null {
  return BALLOT_OUTCOME_REASONS.find((reason) => reason === stored) ?? null;
}

export type CloseBallotResult =
  | { state: "open"; yes: number; no: number; closesAt: Date }
  | {
      state: "closed";
      outcome: Outcome;
      outcomeReason: BallotOutcomeReason | null;
      closedAt: Date;
      /** True when a previous call had already recorded the outcome. */
      alreadyClosed: boolean;
    };

/**
 * Closes a ballot if it is due (decided, moot or past its deadline) and
 * applies an approved proposal in the same transaction. Returns undefined
 * if the ballot does not exist.
 */
export async function closeBallotIfDue(
  db: Database,
  boss: PgBoss,
  ballotId: string,
  options: { now?: Date } = {},
): Promise<CloseBallotResult | undefined> {
  // partnership_id is immutable (migration 0015), so a lockless pre-read
  // is safe both to short-circuit already-closed ballots and to learn
  // which partnership to lock.
  const [found] = await db
    .select({
      partnershipId: ballots.partnershipId,
      outcome: ballots.outcome,
      outcomeReason: ballots.outcomeReason,
      closedAt: ballots.closedAt,
    })
    .from(ballots)
    .where(eq(ballots.id, ballotId));
  if (found === undefined) return undefined;
  if (found.outcome !== null) {
    return {
      state: "closed",
      outcome: found.outcome,
      outcomeReason: parseOutcomeReason(found.outcomeReason),
      closedAt: found.closedAt!,
      alreadyClosed: true,
    };
  }

  const now = options.now ?? new Date();
  return db.transaction(async (tx) => {
    await lockPartnership(tx, found.partnershipId);
    return closeBallotIfDueIn(tx, boss, ballotId, now);
  });
}

/**
 * Same as closeBallotIfDue, inside a transaction that already holds
 * lockPartnership(tx, partnershipId).
 */
export async function closeBallotIfDueIn(
  tx: Transaction,
  boss: PgBoss,
  ballotId: string,
  now: Date,
): Promise<CloseBallotResult | undefined> {
  const [row] = await tx.select().from(ballots).where(eq(ballots.id, ballotId));
  if (row === undefined) return undefined;
  if (row.outcome !== null) {
    return {
      state: "closed",
      outcome: row.outcome,
      outcomeReason: parseOutcomeReason(row.outcomeReason),
      closedAt: row.closedAt!,
      alreadyClosed: true,
    };
  }

  const domainBallot = (await loadBallot(tx, ballotId))!;
  // Pre-tally synchronously: only an approved ballot needs async ledger
  // and account checks.
  const prelim = tallyBallot(domainBallot, now, () => true);
  if (prelim.state === "open") {
    return {
      state: "open",
      yes: prelim.yes,
      no: prelim.no,
      closesAt: row.closesAt,
    };
  }

  let outcome: Outcome = prelim.outcome;
  let outcomeReason: BallotOutcomeReason | null = null;
  let closedAt = prelim.closedAt;

  if (prelim.outcome === "approved") {
    if (row.kind === "member") {
      const target = row.targetMemberId!;
      outcomeReason = await applyMemberBallotRole(
        tx,
        row.partnershipId,
        target,
        memberBallotRole(domainBallot.electorate.includes(target)),
      );
      if (outcomeReason !== null) outcome = "no-effect";
    } else {
      ({ outcome, outcomeReason, closedAt } = await resolveApprovedBallot(
        tx,
        boss,
        row,
        domainBallot,
        now,
      ));
    }
  }

  await tx
    .update(ballots)
    .set({ outcome, outcomeReason, closedAt })
    .where(eq(ballots.id, row.id));

  await tx.insert(auditLog).values({
    partnershipId: row.partnershipId,
    actorId: null,
    action: "ballot.close",
    entityId: row.id,
    before: { outcome: null, outcomeReason: null, closedAt: null },
    after: auditJson({ outcome, outcomeReason, closedAt }),
  });

  await queueBallotClosedNotification(boss, tx, row.id);

  return {
    state: "closed",
    outcome,
    outcomeReason,
    closedAt,
    alreadyClosed: false,
  };
}

/**
 * Closes every open ballot whose deadline has already passed (used when the
 * worker starts up, before consuming queued reminders). Returns how many
 * ballots transitioned from open to closed.
 */
export async function closeDueBallots(
  db: Database,
  boss: PgBoss,
  options: { now?: Date } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const due = await db
    .select({ id: ballots.id })
    .from(ballots)
    .where(and(isNull(ballots.outcome), lte(ballots.closesAt, now)))
    .orderBy(asc(ballots.closesAt));

  let closed = 0;
  for (const row of due) {
    const result = await closeBallotIfDue(db, boss, row.id, { now });
    if (result?.state === "closed" && !result.alreadyClosed) {
      closed += 1;
    }
  }
  return closed;
}

type BallotRow = typeof ballots.$inferSelect;
type EntryRow = typeof entries.$inferSelect;
type ProposedEntryRow = typeof ballotProposedEntries.$inferSelect;

async function resolveApprovedBallot(
  tx: Transaction,
  boss: PgBoss,
  row: BallotRow,
  domainBallot: Ballot,
  now: Date,
): Promise<{
  outcome: Outcome;
  outcomeReason: BallotOutcomeReason | null;
  closedAt: Date;
}> {
  if (row.kind !== "entry" || row.entryId === null || row.proposal === null) {
    throw new Error(`Applying a ${row.kind} ballot is not implemented yet`);
  }

  const [original] = await tx
    .select()
    .from(entries)
    .where(eq(entries.id, row.entryId));
  if (original === undefined) {
    throw new Error(`Entry ${row.entryId} for ballot ${row.id} not found`);
  }

  const proposed = await loadProposedEntry(tx, row);
  const outcomeReason = await checkProposalApplicability(
    tx,
    row.id,
    original,
    proposed,
  );
  const finalTally = tallyBallot(
    domainBallot,
    now,
    () => outcomeReason === null,
  );
  if (finalTally.state !== "closed") {
    throw new Error(`Ballot ${row.id} unexpectedly reopened during close`);
  }

  if (finalTally.outcome === "approved") {
    await recordBallotEntries(tx, boss, row, original, proposed);
  }

  return {
    outcome: finalTally.outcome,
    outcomeReason,
    closedAt: finalTally.closedAt,
  };
}

async function loadProposedEntry(
  tx: Transaction,
  row: BallotRow,
): Promise<ProposedEntryRow | undefined> {
  if (row.proposal !== "correct") return undefined;
  const [proposed] = await tx
    .select()
    .from(ballotProposedEntries)
    .where(eq(ballotProposedEntries.ballotId, row.id));
  if (proposed === undefined) {
    throw new Error(`Proposed entry for ballot ${row.id} not found`);
  }
  return proposed;
}

async function checkProposalApplicability(
  tx: Transaction,
  ballotId: string,
  original: EntryRow,
  proposed: ProposedEntryRow | undefined,
): Promise<BallotOutcomeReason | null> {
  // Only accounts are re-checked on close: a category holds no balance
  // (archiving it only hides it from new drafts) and was already checked
  // active when the ballot opened.
  const accountIds = [
    original.fromAccountId,
    original.toAccountId,
    ...(proposed ? [proposed.fromAccountId, proposed.toAccountId] : []),
  ];
  if (!(await accountsActive(tx, accountIds))) {
    return "account-archived";
  }

  const ledger = await loadLedger(tx, original.projectId);
  const domainProposal: Proposal =
    proposed === undefined
      ? { kind: "archive" }
      : {
          kind: "correct",
          entry: {
            ...toDomainEntry(proposed, `proposed entry of ballot ${ballotId}`),
            accrualOn: proposed.accrualOn,
          },
        };
  if (
    !proposalApplies(
      ledger.entries,
      ledger.weights,
      original.id,
      domainProposal,
    )
  ) {
    return "account-overdrawn";
  }
  return null;
}

async function recordBallotEntries(
  tx: Transaction,
  boss: PgBoss,
  row: BallotRow,
  original: EntryRow,
  proposed: ProposedEntryRow | undefined,
): Promise<void> {
  await recordEntryIn(tx, boss, {
    projectId: original.projectId,
    type: original.type,
    amount: -original.amount,
    occurredOn: original.occurredOn,
    accrualOn: original.accrualOn,
    fromMemberId: original.fromMemberId,
    fromAccountId: original.fromAccountId,
    toMemberId: original.toMemberId,
    toAccountId: original.toAccountId,
    categoryId: original.categoryId,
    description: original.description,
    authorId: original.authorId,
    source: "ballot",
    createdByBallotId: row.id,
    reversalOf: original.id,
    reversalReason: row.reason,
  });

  if (proposed !== undefined) {
    await recordEntryIn(tx, boss, {
      projectId: original.projectId,
      type: proposed.type,
      amount: proposed.amount,
      occurredOn: proposed.occurredOn,
      accrualOn: proposed.accrualOn,
      fromMemberId: proposed.fromMemberId,
      fromAccountId: proposed.fromAccountId,
      toMemberId: proposed.toMemberId,
      toAccountId: proposed.toAccountId,
      categoryId: proposed.categoryId,
      description: proposed.description,
      authorId: original.authorId,
      source: "ballot",
      createdByBallotId: row.id,
    });
  }
}
