// Reading ballots for the API (docs/bloco-4.md): listing and inspecting
// ballots of a partnership, closing any expired ballot before responding so
// a stopped worker never leaves a past-deadline ballot open on screen.
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
} from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import {
  BALLOT_OUTCOME_REASONS,
  closeBallotIfDue,
  type BallotOutcomeReason,
} from "./ballot-closing.js";
import { countVotesByBallot } from "./ballot-read-tally.js";
import type { Database } from "./client.js";
import { memberBallotRole } from "./member-roles.js";
import {
  accounts,
  ballotProposedEntries,
  ballots,
  ballotVoters,
  categories,
  entries,
  members,
  votes,
} from "./schema.js";

export interface BallotEntrySummaryRow {
  id: string;
  type: (typeof entries.$inferSelect)["type"];
  amount: bigint;
  occurredOn: string;
  category: string | null;
  description: string | null;
}

export interface BallotSummaryRow {
  id: string;
  kind: (typeof ballots.$inferSelect)["kind"];
  entryId: string | null;
  entry: BallotEntrySummaryRow | null;
  targetMember: { id: string; name: string } | null;
  proposedRole: "partner" | "reader" | null;
  proposal: (typeof ballots.$inferSelect)["proposal"];
  rule: (typeof ballots.$inferSelect)["rule"];
  reason: string;
  openedBy: { id: string; name: string };
  openedAt: Date;
  closesAt: Date;
  status: "open" | "closed";
  outcome: (typeof ballots.$inferSelect)["outcome"];
  outcomeReason: BallotOutcomeReason | null;
  closedAt: Date | null;
  tally: { yes: number; no: number; electorate: number };
  myVote: "yes" | "no" | null;
  canVote: boolean;
}

export interface BallotPage {
  rows: BallotSummaryRow[];
  next: string | null;
}

export interface BallotElectorRow {
  member: { id: string; name: string };
  vote: "yes" | "no" | null;
  at: Date | null;
}

export interface BallotProposedEntryRow {
  type: (typeof ballotProposedEntries.$inferSelect)["type"];
  amount: bigint;
  occurredOn: string;
  accrualOn: string;
  fromMember: { id: string; name: string } | null;
  fromAccount: { id: string; name: string } | null;
  toMember: { id: string; name: string } | null;
  toAccount: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  description: string | null;
}

export interface BallotDetailsRow extends BallotSummaryRow {
  electorate: BallotElectorRow[];
  proposedEntry: BallotProposedEntryRow | null;
}

function parseOutcomeReason(stored: string | null): BallotOutcomeReason | null {
  return BALLOT_OUTCOME_REASONS.find((reason) => reason === stored) ?? null;
}

/**
 * Closes every open ballot of a partnership whose deadline has passed.
 * Scoped to the caller's partnership so one partnership never closes another's.
 */
export async function closeDueBallotsForPartnership(
  db: Database,
  boss: PgBoss,
  partnershipId: string,
  now = new Date(),
): Promise<void> {
  const due = await db
    .select({ id: ballots.id })
    .from(ballots)
    .where(
      and(
        eq(ballots.partnershipId, partnershipId),
        isNull(ballots.outcome),
        lte(ballots.closesAt, now),
      ),
    );
  for (const row of due) {
    await closeBallotIfDue(db, boss, row.id, { now });
  }
}

/**
 * Closes an open past-deadline ballot on a specific entry of the partnership,
 * if one exists. Called outside openEntryBallot's transaction so a refused
 * re-opening does not roll back the closing.
 */
export async function closeDueBallotForEntry(
  db: Database,
  boss: PgBoss,
  input: { entryId: string; partnershipId: string; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  const [due] = await db
    .select({ id: ballots.id })
    .from(ballots)
    .where(
      and(
        eq(ballots.entryId, input.entryId),
        eq(ballots.partnershipId, input.partnershipId),
        isNull(ballots.outcome),
        lte(ballots.closesAt, now),
      ),
    );
  if (due !== undefined) {
    await closeBallotIfDue(db, boss, due.id, { now });
  }
}

/**
 * Lists ballots of the partnership, newest first, after closing any expired
 * ones. Every member, readers included, can list them.
 */
export async function listBallots(
  db: Database,
  boss: PgBoss,
  input: {
    partnershipId: string;
    memberId: string;
    status?: "open" | "closed";
    before?: string;
    limit: number;
    now?: Date;
  },
): Promise<BallotPage> {
  await closeDueBallotsForPartnership(db, boss, input.partnershipId, input.now);

  const filters = [eq(ballots.partnershipId, input.partnershipId)];
  if (input.status === "open") filters.push(isNull(ballots.outcome));
  if (input.status === "closed") filters.push(isNotNull(ballots.outcome));
  if (input.before !== undefined) filters.push(lt(ballots.id, input.before));

  const fetched = await db
    .select()
    .from(ballots)
    .where(and(...filters))
    .orderBy(desc(ballots.id))
    .limit(input.limit + 1);

  const hasMore = fetched.length > input.limit;
  const page = hasMore ? fetched.slice(0, input.limit) : fetched;
  if (page.length === 0) return { rows: [], next: null };

  const rows = await hydrateSummaries(db, page, input.memberId);
  return { rows, next: hasMore ? page.at(-1)!.id : null };
}

/**
 * Details of one ballot of the partnership, or null if missing or another
 * partnership's. Closes the ballot first when it is open and past its deadline.
 */
export async function findBallotDetails(
  db: Database,
  boss: PgBoss,
  input: {
    ballotId: string;
    partnershipId: string;
    memberId: string;
    now?: Date;
  },
): Promise<BallotDetailsRow | null> {
  const now = input.now ?? new Date();
  const [check] = await db
    .select({
      id: ballots.id,
      outcome: ballots.outcome,
      closesAt: ballots.closesAt,
    })
    .from(ballots)
    .where(
      and(
        eq(ballots.id, input.ballotId),
        eq(ballots.partnershipId, input.partnershipId),
      ),
    );
  if (check === undefined) return null;

  if (check.outcome === null && check.closesAt <= now) {
    await closeBallotIfDue(db, boss, check.id, { now });
  }

  const [row] = await db
    .select()
    .from(ballots)
    .where(
      and(
        eq(ballots.id, input.ballotId),
        eq(ballots.partnershipId, input.partnershipId),
      ),
    );
  if (row === undefined) return null;

  const [summary] = await hydrateSummaries(db, [row], input.memberId);
  const electorate = await loadElectorate(db, row.id);
  const proposedEntry =
    row.proposal === "correct" ? await loadProposedEntry(db, row.id) : null;

  return { ...summary!, electorate, proposedEntry };
}

async function hydrateSummaries(
  db: Database,
  rows: (typeof ballots.$inferSelect)[],
  viewerId: string,
): Promise<BallotSummaryRow[]> {
  const ballotIds = rows.map((r) => r.id);
  const memberIds = new Set(rows.map((r) => r.openedBy));
  for (const { targetMemberId } of rows) {
    if (targetMemberId !== null) memberIds.add(targetMemberId);
  }
  const entryIds = [
    ...new Set(
      rows.map((r) => r.entryId).filter((id): id is string => id !== null),
    ),
  ];

  const [memberRows, entryMap, voterRows, voteRows] = await Promise.all([
    db
      .select({ id: members.id, name: members.name })
      .from(members)
      .where(inArray(members.id, [...memberIds])),
    loadEntrySummaries(db, entryIds),
    db
      .select({
        ballotId: ballotVoters.ballotId,
        memberId: ballotVoters.memberId,
      })
      .from(ballotVoters)
      .where(inArray(ballotVoters.ballotId, ballotIds)),
    db
      .select({
        ballotId: votes.ballotId,
        memberId: votes.memberId,
        approve: votes.approve,
      })
      .from(votes)
      .where(inArray(votes.ballotId, ballotIds)),
  ]);

  const memberMap = new Map(memberRows.map((m) => [m.id, m]));
  const votersByBallot = new Map<string, Set<string>>();
  for (const v of voterRows) {
    const set = votersByBallot.get(v.ballotId) ?? new Set<string>();
    set.add(v.memberId);
    votersByBallot.set(v.ballotId, set);
  }

  const votesByBallot = countVotesByBallot(voteRows, viewerId);

  return rows.map((row) => {
    const voters = votersByBallot.get(row.id) ?? new Set<string>();
    const counted = votesByBallot.get(row.id) ?? {
      yes: 0,
      no: 0,
      myVote: null,
    };
    const isOpen = row.outcome === null;
    return {
      id: row.id,
      kind: row.kind,
      entryId: row.entryId,
      entry: row.entryId === null ? null : (entryMap.get(row.entryId) ?? null),
      targetMember:
        row.targetMemberId === null
          ? null
          : (memberMap.get(row.targetMemberId) ?? null),
      proposedRole:
        row.targetMemberId === null
          ? null
          : memberBallotRole(voters.has(row.targetMemberId)),
      proposal: row.proposal,
      rule: row.rule,
      reason: row.reason,
      openedBy: memberMap.get(row.openedBy)!,
      openedAt: row.openedAt,
      closesAt: row.closesAt,
      status: isOpen ? "open" : "closed",
      outcome: row.outcome,
      outcomeReason: parseOutcomeReason(row.outcomeReason),
      closedAt: row.closedAt,
      tally: { yes: counted.yes, no: counted.no, electorate: voters.size },
      myVote: counted.myVote,
      canVote: isOpen && voters.has(viewerId) && counted.myVote === null,
    };
  });
}

async function loadEntrySummaries(
  db: Database,
  entryIds: string[],
): Promise<Map<string, BallotEntrySummaryRow>> {
  if (entryIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: entries.id,
      type: entries.type,
      amount: entries.amount,
      occurredOn: entries.occurredOn,
      category: categories.name,
      description: entries.description,
    })
    .from(entries)
    .leftJoin(categories, eq(categories.id, entries.categoryId))
    .where(inArray(entries.id, entryIds));
  return new Map(rows.map((r) => [r.id, r]));
}

async function loadElectorate(
  db: Database,
  ballotId: string,
): Promise<BallotElectorRow[]> {
  const rows = await db
    .select({
      memberId: members.id,
      memberName: members.name,
      approve: votes.approve,
      castAt: votes.castAt,
    })
    .from(ballotVoters)
    .innerJoin(members, eq(members.id, ballotVoters.memberId))
    .leftJoin(
      votes,
      and(
        eq(votes.ballotId, ballotVoters.ballotId),
        eq(votes.memberId, ballotVoters.memberId),
      ),
    )
    .where(eq(ballotVoters.ballotId, ballotId))
    .orderBy(asc(members.name), asc(members.id));

  return rows.map((r) => ({
    member: { id: r.memberId, name: r.memberName },
    vote: r.approve === null ? null : r.approve ? "yes" : "no",
    at: r.castAt,
  }));
}

async function loadProposedEntry(
  db: Database,
  ballotId: string,
): Promise<BallotProposedEntryRow | null> {
  const [row] = await db
    .select()
    .from(ballotProposedEntries)
    .where(eq(ballotProposedEntries.ballotId, ballotId));
  if (row === undefined) return null;

  const memberIds = [row.fromMemberId, row.toMemberId].filter(
    (id): id is string => id !== null,
  );
  const accountIds = [row.fromAccountId, row.toAccountId].filter(
    (id): id is string => id !== null,
  );

  // Do not filter archivedAt IS NULL on reads: a ballot's proposal must still
  // display its account or category name even if archived after opening.
  const [memberRows, accountRows, categoryRows] = await Promise.all([
    memberIds.length === 0
      ? []
      : db
          .select({ id: members.id, name: members.name })
          .from(members)
          .where(inArray(members.id, memberIds)),
    accountIds.length === 0
      ? []
      : db
          .select({ id: accounts.id, name: accounts.name })
          .from(accounts)
          .where(inArray(accounts.id, accountIds)),
    row.categoryId === null
      ? []
      : db
          .select({ id: categories.id, name: categories.name })
          .from(categories)
          .where(eq(categories.id, row.categoryId)),
  ]);

  const memberMap = new Map(memberRows.map((m) => [m.id, m]));
  const accountMap = new Map(accountRows.map((a) => [a.id, a]));
  const category = categoryRows[0] ?? null;

  return {
    type: row.type,
    amount: row.amount,
    occurredOn: row.occurredOn,
    accrualOn: row.accrualOn,
    fromMember:
      row.fromMemberId === null
        ? null
        : (memberMap.get(row.fromMemberId) ?? null),
    fromAccount:
      row.fromAccountId === null
        ? null
        : (accountMap.get(row.fromAccountId) ?? null),
    toMember:
      row.toMemberId === null ? null : (memberMap.get(row.toMemberId) ?? null),
    toAccount:
      row.toAccountId === null
        ? null
        : (accountMap.get(row.toAccountId) ?? null),
    category,
    description: row.description,
  };
}
