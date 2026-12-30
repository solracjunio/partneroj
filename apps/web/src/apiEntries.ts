import type {
  Choice,
  CurrentProject,
  EntryDetails,
  NewAccountEntry,
  NewExpense,
  NewIncome,
  NewInKindContribution,
  NewTransfer,
  ProjectBalances,
  RecordedExpense,
  RecordedReversal,
  ReverseEntryBody,
} from "@partneroj/contracts";
import { idempotencyKeyHeader } from "@partneroj/contracts";
import { call, json, readRefusal, request, type Result } from "./apiClient";

export interface AddedReceipt {
  id: string;
  contentType: string;
  sizeBytes: number;
}

async function readMovement(
  response: Response,
): Promise<Result<RecordedExpense>> {
  if (response.ok) {
    const saved = await json<RecordedExpense | null>(response).catch(
      () => null,
    );
    // The server may have saved it even when the response was truncated.
    return typeof saved?.id === "string"
      ? { ok: true, value: saved }
      : { ok: false, failure: "error" };
  }
  return readRefusal(response);
}

const movementPaths = {
  contribution: "/entries/contributions",
  withdrawal: "/entries/withdrawals",
  income: "/entries/incomes",
  "in-kind": "/entries/in-kind-contributions",
  transfer: "/entries/transfers",
  reimbursement: "/entries/reimbursements",
} as const;

export type MovementSubmission =
  | {
      kind: "contribution" | "withdrawal" | "reimbursement";
      body: NewAccountEntry;
    }
  | { kind: "income"; body: NewIncome }
  | { kind: "in-kind"; body: NewInKindContribution }
  | { kind: "transfer"; body: NewTransfer };

const entryRequest = (
  body: NewExpense | MovementSubmission["body"],
  key: string,
): RequestInit => ({
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    [idempotencyKeyHeader]: key,
  },
  body: JSON.stringify(body),
});

/** Recording, reading and undoing entries, and what their forms need. */
export const entriesApi = {
  /** The project to record into and the category buttons. */
  currentProject: () => call("/projects/current", {}, json<CurrentProject>),

  accounts: () => call("/accounts", {}, json<Choice[]>),

  categories: () => call("/categories", {}, json<Choice[]>),

  recordMovement: ({ kind, body }: MovementSubmission, key: string) =>
    request(movementPaths[kind], entryRequest(body, key), readMovement),

  /**
   * "Fiz um gasto": who paid is the session, not the body. The key is the
   * draft's: sent again after a lost answer, the server returns the expense
   * it already recorded instead of a second one.
   */
  recordExpense: (body: NewExpense, key: string) =>
    request("/entries/expenses", entryRequest(body, key), readMovement),

  /** "Saldos": the current project's balances, for every member. */
  balances: () => call("/projects/current/balances", {}, json<ProjectBalances>),

  /** The "Lançamento" screen: one entry, its receipts and status. */
  entry: (entryId: string) =>
    call(`/entries/${encodeURIComponent(entryId)}`, {}, json<EntryDetails>),

  /** "Desfazer": only the author, with a reason (ADR 0006). */
  reverseEntry: (entryId: string, body: ReverseEntryBody) =>
    request<RecordedReversal>(
      `/entries/${encodeURIComponent(entryId)}/reverse`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      async (response) =>
        response.ok
          ? { ok: true, value: await json<RecordedReversal>(response) }
          : readRefusal(response),
    ),

  /** The receipt of an entry: the body is the file itself. */
  addReceipt: (entryId: string, file: Blob) =>
    call(
      `/entries/${encodeURIComponent(entryId)}/receipts`,
      {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      },
      json<AddedReceipt>,
    ),
};
