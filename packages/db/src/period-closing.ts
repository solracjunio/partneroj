import { and, asc, between, eq, isNull, or } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { closeBallotIfDueIn } from "./ballot-closing.js";
import type { Database } from "./client.js";
import { lockPartnership } from "./partnership-lock.js";
import { auditJson } from "./record-entry.js";
import {
  auditLog,
  ballotProposedEntries,
  ballots,
  entries,
  members,
  periods,
  projects,
} from "./schema.js";

type ClosePeriodResult =
  "closed" | "period-not-found" | "not-admin" | "period-closed" | "ballot-open";

export async function closePeriod(
  db: Database,
  boss: PgBoss,
  input: { partnershipId: string; memberId: string; periodId: string },
): Promise<ClosePeriodResult> {
  return db.transaction(async (tx) => {
    await lockPartnership(tx, input.partnershipId);
    const [actor] = await tx
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          eq(members.id, input.memberId),
          eq(members.partnershipId, input.partnershipId),
          eq(members.role, "admin"),
        ),
      );
    if (actor === undefined) return "not-admin";

    const [found] = await tx
      .select({ period: periods })
      .from(periods)
      .innerJoin(projects, eq(projects.id, periods.projectId))
      .where(
        and(
          eq(periods.id, input.periodId),
          eq(projects.partnershipId, input.partnershipId),
          eq(projects.kind, "ongoing"),
        ),
      );
    const period = found?.period;
    if (period === undefined) return "period-not-found";
    if (period.closedAt !== null) return "period-closed";

    const now = new Date();
    const candidates = await tx
      .select({ id: ballots.id })
      .from(ballots)
      .innerJoin(entries, eq(entries.id, ballots.entryId))
      .leftJoin(
        ballotProposedEntries,
        eq(ballotProposedEntries.ballotId, ballots.id),
      )
      .where(
        and(
          eq(ballots.partnershipId, input.partnershipId),
          eq(entries.projectId, period.projectId),
          isNull(ballots.outcome),
          or(
            between(entries.accrualOn, period.startsOn, period.endsOn),
            between(
              ballotProposedEntries.accrualOn,
              period.startsOn,
              period.endsOn,
            ),
          ),
        ),
      )
      .orderBy(asc(ballots.closesAt), asc(ballots.id));

    let blocked = false;
    for (const ballot of candidates) {
      const result = await closeBallotIfDueIn(tx, boss, ballot.id, now);
      if (result?.state === "open") blocked = true;
    }
    // Commit any completed ballots even if another one blocks the period.
    if (blocked) return "ballot-open";

    const closed = { closedBy: actor.id, closedAt: now };
    await tx.update(periods).set(closed).where(eq(periods.id, period.id));
    await tx.insert(auditLog).values({
      partnershipId: input.partnershipId,
      actorId: actor.id,
      action: "period.close",
      entityId: period.id,
      before: { closedBy: null, closedAt: null },
      after: auditJson(closed),
    });
    return "closed";
  });
}
