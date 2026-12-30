// The routes of entries and their receipts, part of openapi.ts.
import {
  idempotencyKey,
  idempotencyKeyHeader,
  newAccountEntry,
  newExpense,
  newIncome,
  newInKindContribution,
  newReimbursement,
  newTransfer,
  reverseEntryBody,
} from "@partneroj/contracts";

import {
  badBody,
  id,
  json,
  noStore,
  type OpenApiDocument,
  type Operation,
  schema,
  unauthorized,
} from "./openapi-parts.js";

function recordMovement(
  summary: string,
  description: string,
  body: Parameters<typeof json>[0],
  refusals: string,
): { post: Operation } {
  return {
    post: {
      summary,
      description: `${description} The author is whoever is signed in. Replaying the same request with the same \`${idempotencyKeyHeader}\` returns the entry already recorded.`,
      tags: ["Entries"],
      parameters: [
        {
          name: idempotencyKeyHeader,
          in: "header",
          description: "The phone's key for this draft.",
          schema: schema(idempotencyKey),
        },
      ],
      requestBody: json(body),
      responses: {
        "201": { description: "`id`, `amountCents`, `occurredOn`." },
        "400": { description: "Invalid body or idempotency key." },
        ...unauthorized,
        "403": { description: "A reader." },
        "409": {
          description:
            "`key-reused` (the key came with a different entry), `period-closed`, or `settlement-announced`.",
        },
        "422": { description: `\`project-not-found\`, ${refusals}.` },
      },
    },
  };
}

export function entryRoutes(): OpenApiDocument["paths"] {
  return {
      "/entries/expenses": {
        post: {
          summary: "Record a pocket expense",
          description: `Paid by whoever is signed in, from their own money: it counts as their contribution. Sent again with the same \`${idempotencyKeyHeader}\`, it returns the expense already recorded.`,
          tags: ["Entries"],
          parameters: [
            {
              name: idempotencyKeyHeader,
              in: "header",
              description: "The phone's key for this draft.",
              schema: schema(idempotencyKey),
            },
          ],
          requestBody: json(newExpense),
          responses: {
            "201": { description: "`id`, `amountCents`, `occurredOn`." },
            ...badBody,
            ...unauthorized,
            "403": { description: "A reader; or `payer-without-weight`." },
            "409": {
              description:
                "`key-reused` (the key came with a different expense), `period-closed`, or `settlement-announced`.",
            },
            "422": {
              description:
                "`project-not-found`, `category-not-found` (another partnership's, or archived).",
            },
          },
        },
      },
      "/entries/contributions": recordMovement(
        "Record a contribution",
        "A partner with a weight in the project puts money into an active partnership account.",
        newAccountEntry,
        "`account-not-found`, `member-without-weight`, `account-overdrawn`",
      ),
      "/entries/withdrawals": recordMovement(
        "Record a withdrawal",
        "A partner with a weight in the project takes money out of an active partnership account.",
        newAccountEntry,
        "`account-not-found`, `member-without-weight`, `account-overdrawn`",
      ),
      "/entries/incomes": recordMovement(
        "Record income",
        "Credits one active partnership account or the pocket of a partner with a weight in the project.",
        newIncome,
        "`account-not-found`, `member-without-weight`, `account-overdrawn`",
      ),
      "/entries/in-kind-contributions": recordMovement(
        "Record an in-kind contribution",
        "Records the agreed value of goods from a partner with a weight in the project. No cash account moves.",
        newInKindContribution,
        "`member-without-weight`, `account-overdrawn`",
      ),
      "/entries/transfers": recordMovement(
        "Record a transfer",
        "Moves funds between two different active partnership accounts.",
        newTransfer,
        "`account-not-found`, `same-account`, `account-overdrawn`",
      ),
      "/entries/reimbursements": recordMovement(
        "Record a reimbursement",
        "Pays a partner with a weight in the project out of an active partnership account.",
        newReimbursement,
        "`account-not-found`, `member-without-weight`, `account-overdrawn`",
      ),
      "/entries/{entryId}": {
        get: {
          summary: "One entry",
          description: `The entry with its receipts and its status (ADR 0006). ${noStore}`,
          tags: ["Entries"],
          parameters: [id("entryId", "An entry of the partnership.")],
          responses: {
            "200": {
              description:
                "The entry with its original project, occurrence date and accrual date, movement sides (member or account IDs and names), category ID and name, author, reversal and receipts. Archived accounts and categories remain visible in history. `contestParticipants` lists members with weight in the original project only when `canContest` is true.",
            },
            ...unauthorized,
            "404": { description: "`entry-not-found`." },
          },
        },
      },
      "/entries/{entryId}/reverse": {
        post: {
          summary: "Undo an entry",
          description:
            "Only its author. The entry stays; a reversal with the sign inverted cancels it.",
          tags: ["Entries"],
          parameters: [id("entryId", "An entry of the partnership.")],
          requestBody: json(reverseEntryBody),
          responses: {
            "201": {
              description: "`id`, `reversalOf`, `amountCents` (negative).",
            },
            ...badBody,
            ...unauthorized,
            "403": { description: "`not-author`." },
            "404": { description: "`entry-not-found`." },
            "409": {
              description:
                "`already-reversed`, `reversal-of-reversal`, `corrected-by-ballot`, `period-closed`, `settlement-announced`, or `account-archived` (restore the account first).",
            },
            "422": { description: "`reason-required`, `account-overdrawn`." },
          },
        },
      },
      "/entries/{entryId}/receipts": {
        post: {
          summary: "Attach a receipt",
          description:
            "A photo (JPEG, PNG, WebP or HEIF) or a PDF, up to 10 MB, by who recorded the entry. The body is the file itself; its kind is read from its first bytes.",
          tags: ["Receipts"],
          parameters: [id("entryId", "An entry of the partnership.")],
          requestBody: {
            required: true,
            // What the file is comes from its first bytes, never from the
            // Content-Type the client sends.
            content: {
              "application/octet-stream": {
                schema: { type: "string", format: "binary" },
              },
            },
          },
          responses: {
            "201": { description: "`id`, `contentType`, `sizeBytes`." },
            ...unauthorized,
            "403": { description: "Not who recorded the entry." },
            "404": { description: "Not an entry of the partnership." },
            "413": { description: "Larger than 10 MB." },
            "415": { description: "Not a photo or PDF, by its content." },
          },
        },
      },
      "/receipts/{receiptId}": {
        get: {
          summary: "Download a receipt",
          description: "The file, cached privately: a receipt never changes.",
          tags: ["Receipts"],
          parameters: [id("receiptId", "A receipt of the partnership.")],
          responses: {
            "200": { description: "The file." },
            ...unauthorized,
            "404": { description: "Not a receipt of the partnership." },
          },
        },
      },
  };
}
