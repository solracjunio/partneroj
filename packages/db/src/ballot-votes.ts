// Voting (plan section 3, "Votação"): one yes or no per voter of the
// frozen electorate, never changed, while the ballot is open. Whether it
// is open is the domain's tally, not only the outcome recorded: a ballot
// whose result can't change any more, whose deadline passed or whose
// entry the author reversed is closed, even before block 4's job records
// it.
import { tallyBallot } from "@partneroj/domain";
import { and, eq, isNull, lte } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import {
  closeBallotIfDue,
  closeBallotIfDueIn,
  loadBallot,
} from "./ballot-closing.js";
import type { Database } from "./client.js";
import { lockPartnership } from "./partnership-lock.js";
import { isForeignKeyViolation, isUniqueViolation } from "./pg-errors.js";
import { auditLog, ballots, votes } from "./schema.js";

export { loadBallot };

/** Why a vote was refused; the API turns each into a response. */
export type VoteRefusal =
  "ballot-not-found" | "ballot-closed" | "already-voted" | "not-voter";

export class VoteRefused extends Error {
  constructor(readonly reason: VoteRefusal) {
    super(reason);
    this.name = "VoteRefused";
  }
}

/**
 * Records the actor's vote on a ballot of their partnership while it is
 * open. The database keeps the rest: the foreign key to ballot_voters
 * refuses anyone outside the frozen electorate, and the primary key a
 * second vote, even two sent at the same moment.
 */
export async function castVote(
  db: Database,
  boss: PgBoss,
  actor: { memberId: string; partnershipId: string },
  request: { ballotId: string; vote: "yes" | "no" },
): Promise<void> {
  // Close an already-expired ballot in its own transaction first so that when
  // the vote is refused with ballot-closed, the closing is not rolled back.
  const [due] = await db
    .select({ id: ballots.id })
    .from(ballots)
    .where(
      and(
        eq(ballots.id, request.ballotId),
        eq(ballots.partnershipId, actor.partnershipId),
        isNull(ballots.outcome),
        lte(ballots.closesAt, new Date()),
      ),
    );
  if (due !== undefined) {
    await closeBallotIfDue(db, boss, due.id);
  }

  try {
    await db.transaction(async (tx) => {
      // First, so a vote and the closing of its ballot never overlap.
      await lockPartnership(tx, actor.partnershipId);
      const [found] = await tx
        .select({ outcome: ballots.outcome })
        .from(ballots)
        .where(
          and(
            eq(ballots.id, request.ballotId),
            eq(ballots.partnershipId, actor.partnershipId),
          ),
        );
      // Another partnership's ballot looks the same as one that doesn't exist.
      if (found === undefined) throw new VoteRefused("ballot-not-found");
      if (found.outcome !== null) throw new VoteRefused("ballot-closed");
      const ballot = (await loadBallot(tx, request.ballotId))!;
      const now = new Date();
      // Whether the proposal still applies only matters once it is
      // approved, and then the ballot is closed either way.
      if (tallyBallot(ballot, now, () => true).state === "closed") {
        throw new VoteRefused("ballot-closed");
      }
      const approve = request.vote === "yes";
      await tx.insert(votes).values({
        ballotId: request.ballotId,
        memberId: actor.memberId,
        approve,
        // The moment the tally judged it in time, not the database's
        // clock: on a clock a little ahead, a vote judged in time could be
        // stored after the deadline, and the tally would drop it.
        castAt: now,
      });
      await tx.insert(auditLog).values({
        partnershipId: actor.partnershipId,
        actorId: actor.memberId,
        action: "ballot.vote",
        entityId: request.ballotId,
        after: { approve },
      });
      // If this vote decided the ballot, close and apply in the same transaction.
      await closeBallotIfDueIn(tx, boss, request.ballotId, now);
    });
  } catch (error) {
    if (error instanceof VoteRefused && error.reason === "ballot-closed") {
      // If the ballot crossed its deadline between the pre-check and the
      // transaction, persist its closing outside the rolled-back tx.
      await closeBallotIfDue(db, boss, request.ballotId);
      throw error;
    }
    if (isUniqueViolation(error)) throw new VoteRefused("already-voted");
    if (isForeignKeyViolation(error)) throw new VoteRefused("not-voter");
    throw error;
  }
}
