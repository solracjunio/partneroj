// What the worker reads to send a push (plan section 4): what an entry
// says and whom to tell, then where each phone receives.
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Database } from "./client.js";
import { ballotRemindAt } from "./jobs.js";
import {
  activities,
  ballots,
  ballotVoters,
  categories,
  entries,
  members,
  projects,
  pushSubscriptions,
  sessions,
  votes,
} from "./schema.js";
import { liveSession } from "./sessions.js";

export interface EntryNotice {
  entryId: string;
  type: (typeof entries.$inferSelect)["type"];
  /** Cents; negative on a reversal (ADR 0006). */
  amount: bigint;
  category: string | null;
  description: string | null;
  authorName: string;
  /**
   * On a contribution or withdrawal: the partner it is for, when not the
   * author who recorded it; null otherwise.
   */
  partnerName: string | null;
  /** On a reversal, the entry it undoes, and why. */
  reversalOf: string | null;
  reversalReason: string | null;
  createdAt: Date;
  /**
   * The phones to tell: every other member of the partnership, readers
   * included, on each live session. Never the author.
   */
  subscriptionIds: string[];
}

/** The notice for an entry, or null when there is no such entry. */
export async function entryNotice(
  db: Database,
  entryId: string,
): Promise<EntryNotice | null> {
  const [row] = await db
    .select({
      entryId: entries.id,
      type: entries.type,
      amount: entries.amount,
      category: categories.name,
      description: entries.description,
      authorId: entries.authorId,
      authorName: members.name,
      partnershipId: projects.partnershipId,
      reversalOf: entries.reversalOf,
      reversalReason: entries.reversalReason,
      createdAt: entries.createdAt,
      fromMemberId: entries.fromMemberId,
      toMemberId: entries.toMemberId,
    })
    .from(entries)
    .innerJoin(projects, eq(projects.id, entries.projectId))
    .innerJoin(members, eq(members.id, entries.authorId))
    .leftJoin(categories, eq(categories.id, entries.categoryId))
    .where(eq(entries.id, entryId));
  if (row === undefined) return null;

  // Whose money a contribution or withdrawal is, when not the author's.
  const partnerId =
    row.type === "contribution"
      ? row.fromMemberId
      : row.type === "withdrawal"
        ? row.toMemberId
        : null;
  let partnerName: string | null = null;
  if (partnerId !== null && partnerId !== row.authorId) {
    const [partner] = await db
      .select({ name: members.name })
      .from(members)
      .where(eq(members.id, partnerId));
    partnerName = partner?.name ?? null;
  }

  return {
    entryId: row.entryId,
    type: row.type,
    amount: row.amount,
    category: row.category,
    description: row.description,
    authorName: row.authorName,
    partnerName,
    reversalOf: row.reversalOf,
    reversalReason: row.reversalReason,
    createdAt: row.createdAt,
    subscriptionIds: await subscribedPhones(
      db,
      row.partnershipId,
      row.authorId,
    ),
  };
}

/** A server action has no author to exclude from the partnership's phones. */
export async function emergencyNotice(db: Database, activityId: string) {
  const [row] = await db
    .select({
      partnershipId: activities.partnershipId,
      createdAt: activities.createdAt,
    })
    .from(activities)
    .where(
      and(
        eq(activities.id, activityId),
        eq(activities.action, "emergency_admin_created"),
      ),
    );
  if (row === undefined) return null;
  return {
    createdAt: row.createdAt,
    subscriptionIds: await subscribedPhones(db, row.partnershipId),
  };
}

/** Tell the partnership about a role change, except the member who made it. */
export async function roleChangeNotice(db: Database, activityId: string) {
  const [row] = await db
    .select({
      partnershipId: activities.partnershipId,
      actorId: activities.actorId,
      createdAt: activities.createdAt,
    })
    .from(activities)
    .where(
      and(
        eq(activities.id, activityId),
        inArray(activities.action, ["member_promoted", "member_demoted"]),
      ),
    );
  if (row === undefined || row.actorId === null) return null;
  return {
    createdAt: row.createdAt,
    subscriptionIds: await subscribedPhones(db, row.partnershipId, row.actorId),
  };
}

export interface BallotOpenedNotice {
  ballotId: string;
  kind: (typeof ballots.$inferSelect)["kind"];
  proposal: (typeof ballots.$inferSelect)["proposal"];
  openedByName: string;
  reason: string;
  createdAt: Date;
  closesAt: Date;
  /** Every other member's live phones in the partnership, readers included. */
  subscriptionIds: string[];
}

export async function ballotOpenedNotice(
  db: Database,
  ballotId: string,
): Promise<BallotOpenedNotice | null> {
  const [row] = await db
    .select({
      ballotId: ballots.id,
      partnershipId: ballots.partnershipId,
      kind: ballots.kind,
      proposal: ballots.proposal,
      openedBy: ballots.openedBy,
      openedByName: members.name,
      reason: ballots.reason,
      openedAt: ballots.openedAt,
      closesAt: ballots.closesAt,
    })
    .from(ballots)
    .innerJoin(members, eq(members.id, ballots.openedBy))
    .where(eq(ballots.id, ballotId));
  if (row === undefined) return null;

  return {
    ballotId: row.ballotId,
    kind: row.kind,
    proposal: row.proposal,
    openedByName: row.openedByName,
    reason: row.reason,
    createdAt: row.openedAt,
    closesAt: row.closesAt,
    subscriptionIds: await subscribedPhones(
      db,
      row.partnershipId,
      row.openedBy,
    ),
  };
}

export type BallotReminderNotice =
  | { status: "early"; remindAt: Date }
  | {
      status: "due";
      ballotId: string;
      kind: (typeof ballots.$inferSelect)["kind"];
      proposal: (typeof ballots.$inferSelect)["proposal"];
      openedByName: string;
      /** Anchor for the push TTL: closesAt - 24 h (so deadline is closesAt). */
      createdAt: Date;
      closesAt: Date;
      /** Live phones of frozen voters who have not cast a vote yet. */
      subscriptionIds: string[];
    };

/**
 * Reminder notice for a ballot 24 h before its deadline.
 * Returns null if the ballot does not exist, is already closed, or is already
 * past closesAt; returns { status: "early", remindAt } if now < remindAt.
 */
export async function ballotReminderNotice(
  db: Database,
  ballotId: string,
  now: Date,
): Promise<BallotReminderNotice | null> {
  const [row] = await db
    .select({
      ballotId: ballots.id,
      kind: ballots.kind,
      proposal: ballots.proposal,
      openedByName: members.name,
      closesAt: ballots.closesAt,
      outcome: ballots.outcome,
    })
    .from(ballots)
    .innerJoin(members, eq(members.id, ballots.openedBy))
    .where(eq(ballots.id, ballotId));
  if (row === undefined || row.outcome !== null || now >= row.closesAt) {
    return null;
  }

  const remindAt = ballotRemindAt(row.closesAt);
  if (now < remindAt) {
    return { status: "early", remindAt };
  }

  const phones = await db
    .select({ id: pushSubscriptions.id })
    .from(ballotVoters)
    .leftJoin(
      votes,
      and(
        eq(votes.ballotId, ballotVoters.ballotId),
        eq(votes.memberId, ballotVoters.memberId),
      ),
    )
    .innerJoin(sessions, eq(sessions.memberId, ballotVoters.memberId))
    .innerJoin(pushSubscriptions, eq(pushSubscriptions.sessionId, sessions.id))
    .where(
      and(
        eq(ballotVoters.ballotId, ballotId),
        isNull(votes.memberId),
        liveSession(),
      ),
    )
    .orderBy(asc(pushSubscriptions.id));

  return {
    status: "due",
    ballotId: row.ballotId,
    kind: row.kind,
    proposal: row.proposal,
    openedByName: row.openedByName,
    createdAt: remindAt,
    closesAt: row.closesAt,
    subscriptionIds: phones.map((p) => p.id),
  };
}

export interface BallotClosedNotice {
  ballotId: string;
  kind: (typeof ballots.$inferSelect)["kind"];
  proposal: (typeof ballots.$inferSelect)["proposal"];
  outcome: NonNullable<(typeof ballots.$inferSelect)["outcome"]>;
  outcomeReason: string | null;
  createdAt: Date;
  /** Every member's live phones in the partnership (including opener and readers). */
  subscriptionIds: string[];
}

export async function ballotClosedNotice(
  db: Database,
  ballotId: string,
): Promise<BallotClosedNotice | null> {
  const [row] = await db
    .select({
      ballotId: ballots.id,
      partnershipId: ballots.partnershipId,
      kind: ballots.kind,
      proposal: ballots.proposal,
      outcome: ballots.outcome,
      outcomeReason: ballots.outcomeReason,
      closedAt: ballots.closedAt,
    })
    .from(ballots)
    .where(eq(ballots.id, ballotId));
  if (row === undefined || row.outcome === null || row.closedAt === null) {
    return null;
  }

  return {
    ballotId: row.ballotId,
    kind: row.kind,
    proposal: row.proposal,
    outcome: row.outcome,
    outcomeReason: row.outcomeReason,
    createdAt: row.closedAt,
    subscriptionIds: await subscribedPhones(db, row.partnershipId),
  };
}

async function subscribedPhones(
  db: Database,
  partnershipId: string,
  except?: string,
) {
  const phones = await db
    .select({ id: pushSubscriptions.id })
    .from(pushSubscriptions)
    .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
    .innerJoin(members, eq(members.id, sessions.memberId))
    .where(
      and(
        eq(members.partnershipId, partnershipId),
        except === undefined ? undefined : ne(members.id, except),
        liveSession(),
      ),
    )
    .orderBy(asc(pushSubscriptions.id));
  return phones.map((p) => p.id);
}

export interface DeliveryTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Where to send, read at the moment of sending: null when the session was
 * revoked or went idle since the notice (a lost phone gets nothing more),
 * or when the subscription was removed.
 */
export async function deliveryTarget(
  db: Database,
  subscriptionId: string,
): Promise<DeliveryTarget | null> {
  const [row] = await db
    .select({
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
    .where(and(eq(pushSubscriptions.id, subscriptionId), liveSession()));
  return row ?? null;
}

/**
 * Removes a subscription the push service answered 404 or 410 for (plan
 * section 4). Only while it still has that endpoint: a phone that renewed
 * its subscription since keeps the new one.
 */
export async function forgetSubscription(
  db: Database,
  sent: { id: string; endpoint: string },
): Promise<void> {
  await db
    .delete(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.id, sent.id),
        eq(pushSubscriptions.endpoint, sent.endpoint),
      ),
    );
}
