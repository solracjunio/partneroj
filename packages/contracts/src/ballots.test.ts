import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ballotsQuery, castVoteBody, openEntryBallotBody } from "./ballots.js";

const ID_1 = "01a1c25b-7bf8-7cea-b37d-5194960ba97f";
const ID_2 = "01a1c25b-6e0e-789c-be70-3b6100b2b90e";
const ID_3 = "01a1c25b-5d0d-7111-8a11-111111111111";

const baseEntry = {
  amountCents: "15000",
  occurredOn: "2027-01-12",
};

describe("openEntryBallotBody", () => {
  it("accepts an archive proposal and trims the reason", () => {
    expect(
      openEntryBallotBody.parse({
        reason: "  lançamento duplicado  ",
        proposal: { kind: "archive" },
      }),
    ).toEqual({
      reason: "lançamento duplicado",
      proposal: { kind: "archive" },
    });
  });

  it("refuses blank or overly long reasons", () => {
    expect(
      openEntryBallotBody.safeParse({
        reason: "   ",
        proposal: { kind: "archive" },
      }).success,
    ).toBe(false);
    expect(
      openEntryBallotBody.safeParse({
        reason: "x".repeat(201),
        proposal: { kind: "archive" },
      }).success,
    ).toBe(false);
  });

  it("accepts each operational entry type in a correction proposal", () => {
    const validEntries = [
      {
        ...baseEntry,
        type: "expense",
        from: { memberId: ID_1 },
        categoryId: ID_2,
        description: " cimento ",
      },
      {
        ...baseEntry,
        type: "expense",
        from: { accountId: ID_1 },
        categoryId: ID_2,
        accrualOn: "2027-01-10",
      },
      {
        ...baseEntry,
        type: "income",
        to: { accountId: ID_1 },
      },
      {
        ...baseEntry,
        type: "income",
        to: { memberId: ID_1 },
        categoryId: ID_2,
      },
      {
        ...baseEntry,
        type: "in-kind",
        memberId: ID_1,
        categoryId: ID_2,
      },
      {
        ...baseEntry,
        type: "contribution",
        memberId: ID_1,
        accountId: ID_2,
      },
      {
        ...baseEntry,
        type: "withdrawal",
        accountId: ID_1,
        memberId: ID_2,
      },
      {
        ...baseEntry,
        type: "reimbursement",
        accountId: ID_1,
        memberId: ID_2,
      },
      {
        ...baseEntry,
        type: "transfer",
        fromAccountId: ID_1,
        toAccountId: ID_2,
      },
    ];

    for (const entry of validEntries) {
      const parsed = openEntryBallotBody.safeParse({
        reason: "valor errado",
        proposal: { kind: "correct", entry },
      });
      expect(parsed.success, `expected ${entry.type} to pass`).toBe(true);
    }
  });

  it("refuses opening, mismatched sides, extra fields, and self-transfers", () => {
    const invalidEntries = [
      // opening is not an operational entry type
      { ...baseEntry, type: "opening", memberId: ID_1, accountId: ID_2 },
      // expense with both memberId and accountId
      {
        ...baseEntry,
        type: "expense",
        from: { memberId: ID_1, accountId: ID_2 },
        categoryId: ID_3,
      },
      // expense missing categoryId
      { ...baseEntry, type: "expense", from: { memberId: ID_1 } },
      // expense with extra party field
      {
        ...baseEntry,
        type: "expense",
        from: { memberId: ID_1 },
        to: { accountId: ID_2 },
        categoryId: ID_3,
      },
      // transfer between the same account
      {
        ...baseEntry,
        type: "transfer",
        fromAccountId: ID_1,
        toAccountId: ID_1,
      },
      // contribution missing accountId
      { ...baseEntry, type: "contribution", memberId: ID_1 },
    ];

    for (const entry of invalidEntries) {
      const parsed = openEntryBallotBody.safeParse({
        reason: "correção",
        proposal: { kind: "correct", entry },
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("converts to JSON Schema for OpenAPI input", () => {
    const jsonSchema = z.toJSONSchema(openEntryBallotBody, { io: "input" });
    expect(jsonSchema).toHaveProperty("type", "object");
  });
});

describe("ballotsQuery", () => {
  it("accepts empty query, status filter, and before cursor", () => {
    expect(ballotsQuery.parse({})).toEqual({});
    expect(ballotsQuery.parse({ status: "open", before: ID_1 })).toEqual({
      status: "open",
      before: ID_1,
    });
    expect(ballotsQuery.parse({ status: "closed" })).toEqual({
      status: "closed",
    });
  });

  it("refuses unknown status or non-uuid before", () => {
    expect(ballotsQuery.safeParse({ status: "approved" }).success).toBe(false);
    expect(ballotsQuery.safeParse({ before: "not-a-uuid" }).success).toBe(
      false,
    );
  });
});

describe("castVoteBody", () => {
  it("accepts yes and no and refuses anything else", () => {
    expect(castVoteBody.parse({ vote: "yes" })).toEqual({ vote: "yes" });
    expect(castVoteBody.parse({ vote: "no" })).toEqual({ vote: "no" });
    expect(castVoteBody.safeParse({ vote: "abstain" }).success).toBe(false);
    expect(castVoteBody.safeParse({}).success).toBe(false);
  });
});
