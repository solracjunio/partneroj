// A pocket expense (plan section 5, "Fiz um gasto"): the partner paid
// with their own money, so it counts as their contribution and the
// expense is split among everyone by weight.
import { and, desc, eq, isNull } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { listChoices } from "./accounts-categories.js";
import type { Database } from "./client.js";
import type { Transaction } from "./jobs.js";
import { lockPartnership } from "./partnership-lock.js";
import { isUniqueViolation } from "./pg-errors.js";
import { isAccrualClosed } from "./project-periods.js";
import { recordEntryIn, type Entry } from "./record-entry.js";
import { categories, entries, projects, weights } from "./schema.js";

/** The project to record into, and the partnership's category buttons. */
export interface ProjectForEntries {
  project: { id: string; name: string; kind: "construction" | "ongoing" };
  categories: { id: string; name: string }[];
}

/**
 * The partnership's newest project and its categories, or null when it
 * has no project yet. One project at a time is all the partners' version
 * needs; choosing among several comes with the full app (block 5 of the
 * plan's later phase).
 */
export async function currentProject(
  db: Database,
  partnershipId: string,
): Promise<ProjectForEntries | null> {
  const project = await newestProject(db, partnershipId);
  if (project === null) return null;
  const [{ kind } = { kind: "construction" as const }] = await db
    .select({ kind: projects.kind })
    .from(projects)
    .where(eq(projects.id, project.id));
  // The buttons: the archived categories are left out.
  const buttons = await listChoices(db, partnershipId, "category");
  return {
    project: { ...project, kind },
    categories: buttons.map(({ id, name }) => ({ id, name })),
  };
}

/**
 * The project the partners' version works in: the partnership's newest.
 * "Fiz um gasto" records into it and the balances are of it.
 */
export async function newestProject(
  db: Database,
  partnershipId: string,
): Promise<{ id: string; name: string } | null> {
  const [project] = await db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(eq(projects.partnershipId, partnershipId))
    .orderBy(desc(projects.createdAt))
    .limit(1);
  return project ?? null;
}

/** Why an expense was refused; the API turns each into a response. */
export type ExpenseRefusal =
  | "project-not-found"
  | "category-not-found"
  | "payer-without-weight"
  | "period-closed"
  | "settlement-announced"
  /** The payer already used this key for a different expense. */
  | "key-reused";

export class ExpenseRefused extends Error {
  constructor(readonly reason: ExpenseRefusal) {
    super(reason);
    this.name = "ExpenseRefused";
  }
}

export interface PocketExpense {
  projectId: string;
  /** Cents, positive (ADR 0005). */
  amount: bigint;
  categoryId: string;
  occurredOn: string;
  description?: string | undefined;
  /**
   * The phone's key for this draft: the same save sent again returns the
   * expense it already recorded instead of a second one.
   */
  idempotencyKey?: string | undefined;
}

/**
 * Records an expense paid from the payer's pocket, with its feed row,
 * audit and push job (recordEntryIn). The payer comes from the session,
 * never from the request.
 *
 * The checks run in the same transaction as the insert, and each one is a
 * WHERE on the payer's partnership: a project or category of another
 * partnership is "not found", whatever the caller forgot to check.
 *
 * With a key, a save already recorded returns that expense, and nothing is
 * written again. Two copies arriving at the same moment can both miss the
 * lookup; the unique index on (author, key) lets only one insert, its
 * transaction rolls back whole (no second feed row, audit or push), and
 * the loser returns the winner's expense.
 */
export async function recordExpense(
  db: Database,
  boss: PgBoss,
  payer: { memberId: string; partnershipId: string },
  expense: PocketExpense,
): Promise<Entry> {
  if (expense.amount <= 0n) throw new RangeError("amount must be positive");

  try {
    return await db.transaction((tx) => recordIn(tx, boss, payer, expense));
  } catch (error) {
    const key = expense.idempotencyKey;
    if (key === undefined || !isUniqueViolation(error)) throw error;
    const earlier = await findByKey(db, payer.memberId, key);
    if (earlier === undefined) throw error;
    return sameExpense(earlier, expense);
  }
}

async function recordIn(
  tx: Transaction,
  boss: PgBoss,
  payer: { memberId: string; partnershipId: string },
  expense: PocketExpense,
): Promise<Entry> {
  if (expense.idempotencyKey !== undefined) {
    const earlier = await findByKey(tx, payer.memberId, expense.idempotencyKey);
    if (earlier !== undefined) return sameExpense(earlier, expense);
  }
  await lockPartnership(tx, payer.partnershipId);
  if (expense.idempotencyKey !== undefined) {
    const earlier = await findByKey(tx, payer.memberId, expense.idempotencyKey);
    if (earlier !== undefined) return sameExpense(earlier, expense);
  }
  const [project] = await tx
    .select({ id: projects.id, announcedAt: projects.settlementAnnouncedAt })
    .from(projects)
    .where(
      and(
        eq(projects.id, expense.projectId),
        eq(projects.partnershipId, payer.partnershipId),
      ),
    );
  if (project === undefined) throw new ExpenseRefused("project-not-found");
  if (project.announcedAt !== null) {
    throw new ExpenseRefused("settlement-announced");
  }

  const [category] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.id, expense.categoryId),
        eq(categories.partnershipId, payer.partnershipId),
        // Its button is gone: only a screen left open can still send it.
        // An expense moments before the archive is no harm: a category
        // holds no money, so there is nothing to lock here.
        isNull(categories.archivedAt),
      ),
    );
  if (category === undefined) throw new ExpenseRefused("category-not-found");

  // The payer's money becomes a contribution, and contributions are
  // counted per weight: a member without a weight in the project (a
  // reader, or someone added later) can't be the payer.
  const [weight] = await tx
    .select({ id: weights.id })
    .from(weights)
    .where(
      and(
        eq(weights.projectId, project.id),
        eq(weights.memberId, payer.memberId),
      ),
    );
  if (weight === undefined) throw new ExpenseRefused("payer-without-weight");
  if (await isAccrualClosed(tx, project.id, expense.occurredOn)) {
    throw new ExpenseRefused("period-closed");
  }

  return recordEntryIn(tx, boss, {
    projectId: project.id,
    type: "expense",
    amount: expense.amount,
    occurredOn: expense.occurredOn,
    // The partners' version records by cash date; accrual dates that
    // differ come with the other entry types.
    accrualOn: expense.occurredOn,
    fromMemberId: payer.memberId,
    categoryId: category.id,
    description: storedDescription(expense) ?? undefined,
    authorId: payer.memberId,
    source: "app",
    idempotencyKey: expense.idempotencyKey,
  });
}

/** The description as it is stored: trimmed, and null when empty. */
function storedDescription(expense: PocketExpense): string | null {
  const description = expense.description?.trim();
  return description === undefined || description === "" ? null : description;
}

async function findByKey(
  db: Database | Transaction,
  authorId: string,
  key: string,
): Promise<Entry | undefined> {
  const [row] = await db
    .select()
    .from(entries)
    .where(
      and(eq(entries.authorId, authorId), eq(entries.idempotencyKey, key)),
    );
  return row;
}

/**
 * The expense recorded earlier under the same key, when the request is the
 * same save. The phone makes a new key whenever the draft changes, so a
 * different expense under an old key is a bug: refused, never answered
 * with the old expense as if it were the new one.
 */
function sameExpense(earlier: Entry, expense: PocketExpense): Entry {
  const same =
    earlier.type === "expense" &&
    earlier.projectId === expense.projectId &&
    earlier.amount === expense.amount &&
    earlier.categoryId === expense.categoryId &&
    earlier.occurredOn === expense.occurredOn &&
    earlier.description === storedDescription(expense);
  if (!same) throw new ExpenseRefused("key-reused");
  return earlier;
}
