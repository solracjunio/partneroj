import {
  computeBalances,
  settle,
  settlementParticipants,
  type Transfer,
} from "@partneroj/domain";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { closeBallotIfDueIn } from "./ballot-closing.js";
import type { Database } from "./client.js";
import type { Transaction } from "./jobs.js";
import { loadLedger } from "./ledger.js";
import { lockPartnership } from "./partnership-lock.js";
import { auditJson } from "./record-entry.js";
import { auditLog, ballots, entries, members, projects } from "./schema.js";

type ProjectScope = { partnershipId: string; projectId: string };
const NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

type Notice = { announcedAt: Date; availableAt: Date };
type ProjectSettlement =
  | { state: "not-announced" }
  | ({ state: "pending" } & Notice)
  | ({ state: "ready"; transfers: Transfer[] } & Notice);

async function findConstruction(tx: Transaction, scope: ProjectScope) {
  const [project] = await tx
    .select({
      announcedAt: projects.settlementAnnouncedAt,
      // Read after taking the lock, not the time the transaction began.
      nowMs: sql`extract(epoch from clock_timestamp()) * 1000`.mapWith(Number),
    })
    .from(projects)
    .where(
      and(
        eq(projects.id, scope.projectId),
        eq(projects.partnershipId, scope.partnershipId),
        eq(projects.kind, "construction"),
      ),
    );
  return project;
}

export async function announceSettlement(
  db: Database,
  input: ProjectScope & { memberId: string },
): Promise<"announced" | "not-admin" | "project-not-found"> {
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

    const project = await findConstruction(tx, input);
    if (project === undefined) return "project-not-found";
    if (project.announcedAt !== null) return "announced";

    const update = { settlementAnnouncedAt: new Date(project.nowMs) };
    await tx
      .update(projects)
      .set(update)
      .where(eq(projects.id, input.projectId));
    await tx.insert(auditLog).values({
      partnershipId: input.partnershipId,
      actorId: actor.id,
      action: "settlement.announce",
      entityId: input.projectId,
      before: { settlementAnnouncedAt: null },
      after: auditJson(update),
    });
    return "announced";
  });
}

/**
 * A settlement is a suggestion derived from the frozen ledger, not a
 * payment or a stored balance. With the write lock held, an approved ballot's
 * correction is either included in that ledger or the settlement is pending.
 */
export async function projectSettlement(
  db: Database,
  boss: PgBoss,
  input: ProjectScope,
): Promise<ProjectSettlement | null> {
  return db.transaction(async (tx) => {
    await lockPartnership(tx, input.partnershipId);
    const project = await findConstruction(tx, input);
    if (project === undefined) return null;
    if (project.announcedAt === null) return { state: "not-announced" };
    const notice = {
      announcedAt: project.announcedAt,
      availableAt: new Date(project.announcedAt.getTime() + NOTICE_MS),
    };
    const now = new Date(project.nowMs);
    if (now < notice.availableAt) return { state: "pending", ...notice };
    if (await hasPendingBallots(tx, boss, input, now)) {
      return { state: "pending", ...notice };
    }

    const ledger = await loadLedger(tx, input.projectId);
    const balances = computeBalances(ledger.entries, ledger.weights);
    const transfers = settle(settlementParticipants(balances));
    return { state: "ready", ...notice, transfers };
  });
}

async function hasPendingBallots(
  tx: Transaction,
  boss: PgBoss,
  scope: ProjectScope,
  now: Date,
): Promise<boolean> {
  const candidates = await tx
    .select({ id: ballots.id })
    .from(ballots)
    .innerJoin(entries, eq(entries.id, ballots.entryId))
    .where(
      and(
        eq(ballots.partnershipId, scope.partnershipId),
        eq(entries.projectId, scope.projectId),
        isNull(ballots.outcome),
      ),
    )
    .orderBy(asc(ballots.closesAt), asc(ballots.id));
  let pending = false;
  for (const { id } of candidates) {
    const result = await closeBallotIfDueIn(tx, boss, id, now);
    if (result?.state === "open") pending = true;
  }
  return pending;
}
