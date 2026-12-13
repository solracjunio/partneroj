// The "Lançamento" screen (plan section 5): one entry of the reader's
// partnership, with its parties, receipts and derived status.
import { and, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "./client.js";
import { contestState } from "./entry-ballots.js";
import { isAccrualClosed } from "./project-periods.js";
import {
  accounts,
  categories,
  entries,
  members,
  partnerships,
  projects,
  receipts,
  weights,
} from "./schema.js";

const fromAccounts = alias(accounts, "from_accounts");
const toAccounts = alias(accounts, "to_accounts");

type NamedRef = { id: string; name: string };

export interface EntryDetailsRow {
  id: string;
  project: NamedRef;
  type: (typeof entries.$inferSelect)["type"];
  amount: bigint;
  occurredOn: string;
  accrualOn: string;
  category: string | null;
  categoryId: string | null;
  description: string | null;
  fromMember: NamedRef | null;
  fromAccount: NamedRef | null;
  toMember: NamedRef | null;
  toAccount: NamedRef | null;
  paidBy: NamedRef | null;
  author: NamedRef;
  createdAt: Date;
  receipts: { id: string; contentType: string }[];
  /** The reversal of this entry, if it was undone. */
  reversal: {
    id: string;
    reason: string;
    createdAt: Date;
    by: { id: string; name: string };
  } | null;
  reversalOf: string | null;
  /**
   * Whether the reader may undo it: their own entry, not a reversal and
   * not undone yet. The same checks reverseEntry makes (ADR 0006), so the
   * button only shows when the request would pass; the domain still
   * decides, and refuses an account left below zero.
   */
  canReverse: boolean;
  /**
   * Whether the reader could open a ballot on it now: the checks of
   * openEntryBallot, so "Discordo" shows only when it would be accepted.
   */
  canContest: boolean;
  contestParticipants: NamedRef[];
  /**
   * The rule a ballot opened now would follow (ADR 0004): the screen says
   * what it takes to pass before the reader opens one.
   */
  ballotRule: (typeof partnerships.$inferSelect)["entryBallotRule"];
  /** The ballot still open on it, if any. */
  openBallotId: string | null;
}

/**
 * The entry, when it belongs to the reader's partnership; null otherwise.
 * The partnership is a WHERE of the query, as everywhere: another
 * partnership's id is "not found", never "forbidden".
 */
export async function findEntryDetails(
  db: Database,
  input: { entryId: string; partnershipId: string; memberId: string },
): Promise<EntryDetailsRow | null> {
  const [row] = await db
    .select({
      id: entries.id,
      projectId: entries.projectId,
      projectName: projects.name,
      announcedAt: projects.settlementAnnouncedAt,
      accrualOn: entries.accrualOn,
      type: entries.type,
      amount: entries.amount,
      occurredOn: entries.occurredOn,
      description: entries.description,
      authorId: entries.authorId,
      createdAt: entries.createdAt,
      reversalOf: entries.reversalOf,
      createdByBallotId: entries.createdByBallotId,
      categoryId: categories.id,
      category: categories.name,
      fromMemberId: entries.fromMemberId,
      toMemberId: entries.toMemberId,
      fromAccount: { id: fromAccounts.id, name: fromAccounts.name },
      toAccount: { id: toAccounts.id, name: toAccounts.name },
      ballotRule: partnerships.entryBallotRule,
    })
    .from(entries)
    .innerJoin(projects, eq(projects.id, entries.projectId))
    .innerJoin(partnerships, eq(partnerships.id, projects.partnershipId))
    // Archived choices still belong to the history, not to the form options.
    .leftJoin(
      categories,
      and(
        eq(categories.id, entries.categoryId),
        eq(categories.partnershipId, projects.partnershipId),
      ),
    )
    .leftJoin(
      fromAccounts,
      and(
        eq(fromAccounts.id, entries.fromAccountId),
        eq(fromAccounts.partnershipId, projects.partnershipId),
      ),
    )
    .leftJoin(
      toAccounts,
      and(
        eq(toAccounts.id, entries.toAccountId),
        eq(toAccounts.partnershipId, projects.partnershipId),
      ),
    )
    .where(
      and(
        eq(entries.id, input.entryId),
        eq(projects.partnershipId, input.partnershipId),
      ),
    );
  if (row === undefined) return null;

  const names = new Map(
    (
      await db
        .select({ id: members.id, name: members.name })
        .from(members)
        .where(
          and(
            inArray(
              members.id,
              [row.authorId, row.fromMemberId, row.toMemberId].filter(
                (id) => id !== null,
              ),
            ),
            eq(members.partnershipId, input.partnershipId),
          ),
        )
    ).map((m) => [m.id, m]),
  );
  const named = (id: string | null) =>
    id === null ? null : (names.get(id) ?? null);

  const files = await db
    .select({ id: receipts.id, contentType: receipts.contentType })
    .from(receipts)
    .where(eq(receipts.entryId, row.id))
    .orderBy(receipts.id);

  // The reversal of this entry, if any: the status is derived (ADR 0006).
  const [undone] = await db
    .select({
      id: entries.id,
      reason: entries.reversalReason,
      createdAt: entries.createdAt,
      byId: members.id,
      byName: members.name,
    })
    .from(entries)
    .innerJoin(members, eq(members.id, entries.authorId))
    .where(eq(entries.reversalOf, row.id));

  // A reversal, or an entry already undone, can't be contested: the row
  // says so, and the ledger is not worth loading to find it out.
  const contest =
    row.reversalOf !== null || undone !== undefined
      ? { canContest: false, openBallotId: null }
      : await contestState(db, input, row.id);

  const e = row;
  const fromMember = named(e.fromMemberId);
  const contestParticipants = contest.canContest
    ? await db
        .select({ id: members.id, name: members.name })
        .from(weights)
        .innerJoin(members, eq(members.id, weights.memberId))
        .where(
          and(
            eq(weights.projectId, e.projectId),
            eq(members.partnershipId, input.partnershipId),
          ),
        )
        .orderBy(members.name, members.id)
    : [];
  return {
    id: e.id,
    project: { id: e.projectId, name: e.projectName },
    type: e.type,
    amount: e.amount,
    occurredOn: e.occurredOn,
    accrualOn: e.accrualOn,
    category: e.category,
    categoryId: e.categoryId,
    description: e.description,
    fromMember,
    fromAccount: e.fromAccount,
    toMember: named(e.toMemberId),
    toAccount: e.toAccount,
    paidBy: fromMember,
    author: names.get(e.authorId)!,
    createdAt: e.createdAt,
    receipts: files,
    reversal:
      undone === undefined
        ? null
        : {
            id: undone.id,
            reason: undone.reason!,
            createdAt: undone.createdAt,
            by: { id: undone.byId, name: undone.byName },
          },
    reversalOf: e.reversalOf,
    canReverse:
      e.authorId === input.memberId &&
      e.announcedAt === null &&
      e.reversalOf === null &&
      e.createdByBallotId === null &&
      undone === undefined &&
      !(await isAccrualClosed(db, e.projectId, e.accrualOn)),
    canContest: contest.canContest,
    contestParticipants,
    ballotRule: row.ballotRule,
    openBallotId: contest.openBallotId,
  };
}
