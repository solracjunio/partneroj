// A pocket expense (plan section 5, "Novo gasto"), shared by the API and
// the web app: the form and the server refuse exactly the same values.
import { z } from "zod";

/**
 * Cents as a string of digits, never a JSON number: a bigint has no JSON
 * form, and a float would lose cents (ADR 0005). At most 12 digits, which
 * is below R$ 10 bilhões and far above any real expense.
 */
export const amountCents = z
  .string()
  .regex(/^[1-9]\d{0,11}$/, "a positive whole number of cents");

/**
 * What the partner sends. There is no "who paid": a pocket expense is
 * always paid by whoever is signed in, taken from the session, so nobody
 * can record an expense as paid by someone else.
 */
export const newExpense = z.object({
  projectId: z.uuid(),
  amountCents,
  categoryId: z.uuid(),
  /** When the money was spent, as YYYY-MM-DD. */
  occurredOn: z.iso.date(),
  description: z.string().trim().max(200).optional(),
});

export type NewExpense = z.infer<typeof newExpense>;

/** Either a partner's pocket or a partnership account, not both. */
export const flowSide = z.union([
  z.strictObject({ memberId: z.uuid() }),
  z.strictObject({ accountId: z.uuid() }),
]);

const accountEntryFields = {
  projectId: z.uuid(),
  amountCents,
  occurredOn: z.iso.date(),
  description: z.string().trim().max(200).optional(),
};

/**
 * A contribution (partner to account) or a withdrawal (account to partner),
 * plan section 3. Unlike an expense, the partner is a field: anyone who may
 * record can do it for another partner, who must have a weight in the
 * project. The author is still the session.
 */
export const newAccountEntry = z.object({
  ...accountEntryFields,
  accountId: z.uuid(),
  memberId: z.uuid(),
});

export type NewAccountEntry = z.infer<typeof newAccountEntry>;

export const newReimbursement = z.strictObject(newAccountEntry.shape);

export const newIncome = z.strictObject({
  ...accountEntryFields,
  to: flowSide,
});
export type NewIncome = z.infer<typeof newIncome>;

export const newInKindContribution = z.strictObject({
  ...accountEntryFields,
  memberId: z.uuid(),
});
export type NewInKindContribution = z.infer<typeof newInKindContribution>;

export const newTransfer = z.strictObject({
  ...accountEntryFields,
  fromAccountId: z.uuid(),
  toAccountId: z.uuid(),
});
export type NewTransfer = z.infer<typeof newTransfer>;

/**
 * The header with the phone's key for one draft: a save sent again with
 * the same key returns the expense already recorded instead of a second.
 * Optional, so a phone still on an older app keeps working.
 */
export const idempotencyKeyHeader = "Idempotency-Key";
export const idempotencyKey = z.uuid();

/** The recorded expense, as the API returns it. */
export interface RecordedExpense {
  id: string;
  amountCents: string;
  occurredOn: string;
}

/** The project to record into and its category buttons. */
export interface CurrentProject {
  /** Only a construction project has a settlement. */
  project: { id: string; name: string; kind: "construction" | "ongoing" };
  categories: { id: string; name: string }[];
  /** The server takes no receipt file, as in the demo. */
  receiptsOff?: true;
}

/**
 * "Desfazer" (ADR 0006): why the entry is undone. Required, and it goes
 * to the other partners with the notice.
 */
export const reverseEntryBody = z.object({
  reason: z.string().trim().min(1).max(200),
});

export type ReverseEntryBody = z.infer<typeof reverseEntryBody>;

/** The reversal, as the API returns it. */
export interface RecordedReversal {
  id: string;
  reversalOf: string;
  /** Negative: the original's amount with the sign inverted. */
  amountCents: string;
}

/** A member as the screens show them: who paid, who recorded, who undid. */
export interface MemberName {
  id: string;
  name: string;
}

type EntryReference = { id: string; name: string };

/**
 * The "Lançamento" screen (plan section 5): one entry with its receipts
 * and its derived status (ADR 0006).
 */
export interface EntryDetails {
  id: string;
  project: EntryReference;
  type: string;
  /** Cents as a string; negative on a reversal. */
  amountCents: string;
  occurredOn: string;
  accrualOn: string;
  category: string | null;
  categoryId: string | null;
  description: string | null;
  fromMember: MemberName | null;
  fromAccount: EntryReference | null;
  toMember: MemberName | null;
  toAccount: EntryReference | null;
  /** The same as fromMember; kept for the expense correction form. */
  paidBy: MemberName | null;
  author: MemberName;
  /** When it was recorded, as an ISO timestamp. */
  recordedAt: string;
  receipts: { id: string; contentType: string }[];
  status: "confirmed" | "reversed";
  /** On an entry that was undone: the reversal, who did it and why. */
  reversal: { id: string; reason: string; at: string; by: MemberName } | null;
  /** On a reversal: the entry it undoes. */
  reversalOf: string | null;
  /** Whether "Desfazer" is shown: decided by the server, not the screen. */
  canReverse: boolean;
  /** Whether "Adicionar comprovante" is shown: decided by the server too. */
  canAddReceipt: boolean;
  /** Whether "Discordo" is shown: the server checks what opening a ballot checks. */
  canContest: boolean;
  /** Members with weight in this entry's project; empty when it cannot be contested. */
  contestParticipants: { id: string; name: string }[];
  /** The partnership's rule for ballots on entries (ADR 0004). */
  ballotRule: "majority" | "unanimity";
  /** The ballot still open on this entry, if any. */
  openBallotId: string | null;
}
