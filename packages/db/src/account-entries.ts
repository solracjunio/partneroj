// Operational money movements other than expenses (plan section 3).
// Everyone who votes may record them, for any partner with a weight in the
// project; the protection is the notice to the others and the ballot.
//
// A movement can change an account's balance. Take the partnership lock
// before reading the ledger so two simultaneous outflows cannot spend
// the same funds.
import { DomainError, assertCanRecord } from "@partneroj/domain";
import { and, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import type { Database } from "./client.js";
import { assertPartiesOf, EntryBallotRefused } from "./entry-ballots.js";
import type { Transaction } from "./jobs.js";
import { loadLedger, toDomainEntry, type EntryMovement } from "./ledger.js";
import { lockPartnership } from "./partnership-lock.js";
import { isUniqueViolation } from "./pg-errors.js";
import { isAccrualClosed } from "./project-periods.js";
import { recordEntryIn, type Entry } from "./record-entry.js";
import { entries, projects } from "./schema.js";

/** Why the entry was refused; the API turns each into a response. */
export type AccountEntryRefusal =
  | "project-not-found"
  | "member-without-weight"
  | "account-not-found"
  | "account-overdrawn"
  | "same-account"
  | "period-closed"
  | "settlement-announced"
  /** The author already used this key for a different entry. */
  | "key-reused";

export class AccountEntryRefused extends Error {
  constructor(readonly reason: AccountEntryRefusal) {
    super(reason);
    this.name = "AccountEntryRefused";
  }
}

interface EntryFields {
  projectId: string;
  /** Cents, positive (ADR 0005). */
  amount: bigint;
  occurredOn: string;
  description?: string | undefined;
  /** As in recordExpense: the same save sent again returns the same entry. */
  idempotencyKey?: string | undefined;
}

interface PartnerAccountParties {
  accountId: string;
  memberId: string;
}

type ContributionOrWithdrawal = "contribution" | "withdrawal";

export type AccountEntry = EntryFields &
  PartnerAccountParties & { type: ContributionOrWithdrawal };

export type AccountMovement =
  | (PartnerAccountParties & {
      type: ContributionOrWithdrawal | "reimbursement";
    })
  | { type: "in-kind"; memberId: string }
  | { type: "transfer"; fromAccountId: string; toAccountId: string }
  | {
      type: "income";
      to: { memberId: string } | { accountId: string };
    };

type MovementRequest = EntryFields & AccountMovement;

interface Actor {
  memberId: string;
  partnershipId: string;
}

/**
 * Records a money movement with its feed row, audit and push
 * job (recordEntryIn). The author is the session; the partner is a field of
 * the request, since one may record for another.
 */
export async function recordAccountEntry(
  db: Database,
  boss: PgBoss,
  actor: Actor,
  request: MovementRequest,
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
  request: MovementRequest,
): Promise<Entry> {
  if (request.idempotencyKey !== undefined) {
    const earlier = await findByKey(tx, actor.memberId, request.idempotencyKey);
    if (earlier !== undefined) return same(earlier, request);
  }
  // The lock first, then everything below reads the committed state.
  await lockPartnership(tx, actor.partnershipId);
  // The same save may have committed while this one waited for the lock:
  // asked again, so a replay is answered with the entry, not with a refusal
  // for the balance that entry itself used.
  if (request.idempotencyKey !== undefined) {
    const earlier = await findByKey(tx, actor.memberId, request.idempotencyKey);
    if (earlier !== undefined) return same(earlier, request);
  }
  const [project] = await tx
    .select({ id: projects.id, announcedAt: projects.settlementAnnouncedAt })
    .from(projects)
    .where(
      and(
        eq(projects.id, request.projectId),
        eq(projects.partnershipId, actor.partnershipId),
      ),
    );
  if (project === undefined) throw new AccountEntryRefused("project-not-found");
  if (project.announcedAt !== null) {
    throw new AccountEntryRefused("settlement-announced");
  }

  const movement = {
    type: request.type,
    amount: request.amount,
    occurredOn: request.occurredOn,
    accrualOn: request.occurredOn,
    description: storedDescription(request),
    ...partiesFor(request),
    categoryId: null,
  };
  // The partner has a weight in this project and the account is the
  // partnership's and not archived: the same checks as a proposal's.
  await assertPartiesOf(tx, actor, project.id, movement);
  if (
    movement.type === "transfer" &&
    movement.fromAccountId === movement.toAccountId
  ) {
    throw new AccountEntryRefused("same-account");
  }
  if (await isAccrualClosed(tx, project.id, movement.accrualOn)) {
    throw new AccountEntryRefused("period-closed");
  }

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

/** PostgreSQL canonicalizes UUIDs; the ledger and replay checks compare strings. */
function partiesFor(
  request: AccountMovement,
): Omit<EntryMovement, "type" | "amount"> {
  const empty = {
    fromMemberId: null,
    fromAccountId: null,
    toMemberId: null,
    toAccountId: null,
  };
  switch (request.type) {
    case "contribution":
      return {
        ...empty,
        fromMemberId: request.memberId.toLowerCase(),
        toAccountId: request.accountId.toLowerCase(),
      };
    case "withdrawal":
    case "reimbursement":
      return {
        ...empty,
        fromAccountId: request.accountId.toLowerCase(),
        toMemberId: request.memberId.toLowerCase(),
      };
    case "income":
      return "memberId" in request.to
        ? { ...empty, toMemberId: request.to.memberId.toLowerCase() }
        : { ...empty, toAccountId: request.to.accountId.toLowerCase() };
    case "in-kind":
      return { ...empty, fromMemberId: request.memberId.toLowerCase() };
    case "transfer":
      return {
        ...empty,
        fromAccountId: request.fromAccountId.toLowerCase(),
        toAccountId: request.toAccountId.toLowerCase(),
      };
  }
}

function storedDescription(request: EntryFields): string | null {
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
function same(earlier: Entry, request: MovementRequest): Entry {
  const parties = partiesFor(request);
  const equal =
    earlier.type === request.type &&
    earlier.projectId === request.projectId.toLowerCase() &&
    earlier.amount === request.amount &&
    earlier.occurredOn === request.occurredOn &&
    earlier.description === storedDescription(request) &&
    earlier.fromMemberId === parties.fromMemberId &&
    earlier.fromAccountId === parties.fromAccountId &&
    earlier.toMemberId === parties.toMemberId &&
    earlier.toAccountId === parties.toAccountId;
  if (!equal) throw new AccountEntryRefused("key-reused");
  return earlier;
}
