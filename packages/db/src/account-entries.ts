// Contributions and withdrawals (plan section 3, "Fluxos de dinheiro"): a
// partner puts money into a partnership account, or takes money out of it.
// Everyone who votes may record both, for any partner with a weight in the
// project; the protection is the notice to the others and the ballot.
//
// Like a reversal, both move an account's balance, so they start with the
// partnership's lock and check the ledger read after it: two withdrawals
// at the same moment can't both find the account covered.
import { DomainError, assertCanRecord } from "@partneroj/domain";
import { and, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import type { Database } from "./client.js";
import { assertPartiesOf, EntryBallotRefused } from "./entry-ballots.js";
import type { Transaction } from "./jobs.js";
import { loadLedger, toDomainEntry } from "./ledger.js";
import { lockPartnership } from "./partnership-lock.js";
import { isUniqueViolation } from "./pg-errors.js";
import { recordEntryIn, type Entry } from "./record-entry.js";
import { entries, projects } from "./schema.js";

/** Why the entry was refused; the API turns each into a response. */
export type AccountEntryRefusal =
  | "project-not-found"
  | "member-without-weight"
  | "account-not-found"
  | "account-overdrawn"
  /** The author already used this key for a different entry. */
  | "key-reused";

export class AccountEntryRefused extends Error {
  constructor(readonly reason: AccountEntryRefusal) {
    super(reason);
    this.name = "AccountEntryRefused";
  }
}

export interface AccountEntry {
  /** A contribution is partner to account; a withdrawal, account to partner. */
  type: "contribution" | "withdrawal";
  projectId: string;
  accountId: string;
  /** The partner who puts the money in, or takes it out. */
  memberId: string;
  /** Cents, positive (ADR 0005). */
  amount: bigint;
  occurredOn: string;
  description?: string | undefined;
  /** As in recordExpense: the same save sent again returns the same entry. */
  idempotencyKey?: string | undefined;
}

interface Actor {
  memberId: string;
  partnershipId: string;
}

/**
 * Records a contribution or a withdrawal with its feed row, audit and push
 * job (recordEntryIn). The author is the session; the partner is a field of
 * the request, since one may record for another.
 */
export async function recordAccountEntry(
  db: Database,
  boss: PgBoss,
  actor: Actor,
  request: AccountEntry,
): Promise<Entry> {
  if (request.amount <= 0n) throw new RangeError("amount must be positive");
  try {
    return await db.transaction((tx) => recordIn(tx, boss, actor, request));
  } catch (error) {
    const key = request.idempotencyKey;
    if (isUniqueViolation(error) && key !== undefined) {
      const earlier = await findByKey(db, actor.memberId, key);
      if (earlier !== undefined) return same(earlier, request);
    }
    if (error instanceof EntryBallotRefused) {
      // assertPartiesOf's refusals, in this module's words.
      if (
        error.reason === "member-without-weight" ||
        error.reason === "account-not-found"
      ) {
        throw new AccountEntryRefused(error.reason);
      }
    }
    if (error instanceof DomainError && error.code === "account-overdrawn") {
      throw new AccountEntryRefused("account-overdrawn");
    }
    throw error;
  }
}

async function recordIn(
  tx: Transaction,
  boss: PgBoss,
  actor: Actor,
  request: AccountEntry,
): Promise<Entry> {
  if (request.idempotencyKey !== undefined) {
    const earlier = await findByKey(tx, actor.memberId, request.idempotencyKey);
    if (earlier !== undefined) return same(earlier, request);
  }
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.id, request.projectId),
        eq(projects.partnershipId, actor.partnershipId),
      ),
    );
  if (project === undefined) throw new AccountEntryRefused("project-not-found");

  // The lock first, then everything below reads the committed state.
  await lockPartnership(tx, actor.partnershipId);
  // The same save may have committed while this one waited for the lock:
  // asked again, so a replay is answered with the entry, not with a refusal
  // for the balance that entry itself used.
  if (request.idempotencyKey !== undefined) {
    const earlier = await findByKey(tx, actor.memberId, request.idempotencyKey);
    if (earlier !== undefined) return same(earlier, request);
  }

  const contribution = request.type === "contribution";
  const movement = {
    type: request.type,
    amount: request.amount,
    occurredOn: request.occurredOn,
    accrualOn: request.occurredOn,
    description: storedDescription(request),
    fromMemberId: contribution ? request.memberId : null,
    fromAccountId: contribution ? null : request.accountId,
    toMemberId: contribution ? null : request.memberId,
    toAccountId: contribution ? request.accountId : null,
    categoryId: null,
  };
  // The partner has a weight in this project and the account is the
  // partnership's and not archived: the same checks as a proposal's.
  await assertPartiesOf(tx, actor, project.id, movement);

  const ledger = await loadLedger(tx, project.id);
  assertCanRecord(
    ledger.entries,
    ledger.weights,
    toDomainEntry(movement, "the new entry"),
  );

  return recordEntryIn(tx, boss, {
    ...movement,
    description: movement.description ?? undefined,
    projectId: project.id,
    authorId: actor.memberId,
    source: "app",
    idempotencyKey: request.idempotencyKey,
  });
}

function storedDescription(request: AccountEntry): string | null {
  const description = request.description?.trim();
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
 * The entry recorded earlier under the same key, when the request is the
 * same save. A different one under an old key is a bug: refused, never
 * answered with the old entry as if it were the new one.
 */
function same(earlier: Entry, request: AccountEntry): Entry {
  const partner =
    request.type === "contribution"
      ? earlier.fromMemberId === request.memberId &&
        earlier.toAccountId === request.accountId
      : earlier.toMemberId === request.memberId &&
        earlier.fromAccountId === request.accountId;
  const equal =
    earlier.type === request.type &&
    earlier.projectId === request.projectId &&
    earlier.amount === request.amount &&
    earlier.occurredOn === request.occurredOn &&
    earlier.description === storedDescription(request) &&
    partner;
  if (!equal) throw new AccountEntryRefused("key-reused");
  return earlier;
}
