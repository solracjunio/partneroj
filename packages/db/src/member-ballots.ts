import { closesAt } from "@partneroj/domain";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { closeBallotIfDueIn } from "./ballot-closing.js";
import type { Database } from "./client.js";
import { queueBallotOpened, type Transaction } from "./jobs.js";
import { lockPartnership } from "./partnership-lock.js";
import { auditJson } from "./record-entry.js";
import { MAX_REASON_LENGTH } from "./reversals.js";
import { auditLog, ballots, ballotVoters, members } from "./schema.js";

type MemberBallotRefusal = "member-not-found" | "not-voter" | "ballot-open";

export class MemberBallotRefused extends Error {
  constructor(readonly reason: MemberBallotRefusal) {
    super(reason);
  }
}

function partnershipMembers(db: Database | Transaction, partnershipId: string) {
  return db
    .select({ id: members.id, name: members.name, role: members.role })
    .from(members)
    .where(eq(members.partnershipId, partnershipId))
    .orderBy(asc(members.name), asc(members.id));
}

export function memberBallotCandidates(db: Database, partnershipId: string) {
  return partnershipMembers(db, partnershipId);
}

export async function openMemberBallot(
  db: Database,
  boss: PgBoss,
  actor: { memberId: string; partnershipId: string },
  request: { memberId: string; reason: string },
): Promise<{ ballotId: string; closesAt: Date }> {
  const reason = request.reason.trim();
  if (reason.length === 0 || reason.length > MAX_REASON_LENGTH) {
    throw new RangeError("invalid ballot reason length");
  }
  const result = await db.transaction(async (tx) => {
    await lockPartnership(tx, actor.partnershipId);
    let roster = await partnershipMembers(tx, actor.partnershipId);
    const canOpen = () =>
      roster.some((m) => m.id === actor.memberId && m.role !== "reader");
    if (!canOpen()) return "not-voter";
    if (!roster.some((m) => m.id === request.memberId))
      return "member-not-found";

    const openedAt = new Date();
    const [previous] = await tx
      .select({ id: ballots.id })
      .from(ballots)
      .where(
        and(
          eq(ballots.partnershipId, actor.partnershipId),
          eq(ballots.targetMemberId, request.memberId),
          isNull(ballots.outcome),
        ),
      );
    if (previous !== undefined) {
      const prior = await closeBallotIfDueIn(tx, boss, previous.id, openedAt);
      if (prior?.state === "open") return "ballot-open";
      roster = await partnershipMembers(tx, actor.partnershipId);
      if (!canOpen()) return "not-voter";
    }

    const [ballot] = await tx
      .insert(ballots)
      .values({
        partnershipId: actor.partnershipId,
        kind: "member",
        targetMemberId: request.memberId,
        rule: "majority",
        openedBy: actor.memberId,
        reason,
        openedAt,
        closesAt: closesAt(openedAt),
      })
      .returning();
    const electorate = roster.filter((m) => m.role !== "reader");
    await tx
      .insert(ballotVoters)
      .values(
        electorate.map(({ id }) => ({ ballotId: ballot!.id, memberId: id })),
      );
    await tx.insert(auditLog).values({
      partnershipId: actor.partnershipId,
      actorId: actor.memberId,
      action: "ballot.open",
      entityId: ballot!.id,
      after: auditJson(ballot!),
    });
    const opened = { ballotId: ballot!.id, closesAt: ballot!.closesAt };
    await queueBallotOpened(boss, tx, opened);
    return opened;
  });
  // A refusal after closing the previous ballot must not roll it back.
  if (typeof result === "string") throw new MemberBallotRefused(result);
  return result;
}
