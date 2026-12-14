import type { EntryDetails } from "@partneroj/contracts";
import { describe, expect, it } from "vitest";

import { canCorrect, readContest } from "./contest";

const joao = { id: "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09", name: "João" };
const category = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a10";

const entry = (overrides: Partial<EntryDetails> = {}): EntryDetails => ({
  id: "e1",
  project: { id: "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a11", name: "Casa" },
  type: "expense",
  amountCents: "15000",
  occurredOn: "2027-01-11",
  accrualOn: "2027-01-11",
  category: "Material",
  categoryId: category,
  description: null,
  fromMember: joao,
  fromAccount: null,
  toMember: null,
  toAccount: null,
  paidBy: joao,
  author: joao,
  recordedAt: "2027-01-12T09:54:00.000Z",
  receipts: [],
  status: "confirmed",
  reversal: null,
  reversalOf: null,
  canReverse: false,
  canAddReceipt: false,
  canContest: true,
  contestParticipants: [joao],
  ballotRule: "majority",
  openBallotId: null,
  ...overrides,
});

const draft = {
  amount: "120,50",
  categoryId: category,
  occurredOn: "2027-01-10",
  description: " cimento ",
};

describe("canCorrect", () => {
  it("keeps account expenses and unsupported types out of correction", () => {
    expect(canCorrect(entry())).toBe(true);
    expect(canCorrect(entry({ paidBy: null }))).toBe(false);
    expect(canCorrect(entry({ type: "income" }))).toBe(true);
    expect(canCorrect(entry({ type: "unknown" }))).toBe(false);
  });
});

describe("readContest", () => {
  it("proposes a transfer without a project ID or a redundant accrual date", () => {
    const accountId = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a12";
    const toAccountId = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a13";
    const movement = {
      ...draft,
      accountId,
      toAccountId,
      memberId: "",
      destination: "",
    };
    expect(
      readContest(entry({ type: "transfer", paidBy: null }), {
        mode: "correct",
        reason: "conta equivocada",
        draft: movement,
      }),
    ).toEqual({
      ok: true,
      body: {
        reason: "conta equivocada",
        proposal: {
          kind: "correct",
          entry: {
            type: "transfer",
            amountCents: "12050",
            occurredOn: "2027-01-10",
            description: "cimento",
            fromAccountId: accountId,
            toAccountId,
          },
        },
      },
    });
  });

  const accountId = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a12";
  it.each([
    { type: "contribution", sides: { accountId, memberId: joao.id } },
    { type: "withdrawal", sides: { accountId, memberId: joao.id } },
    { type: "reimbursement", sides: { accountId, memberId: joao.id } },
    {
      type: "income",
      destination: "account",
      sides: { to: { accountId }, categoryId: category },
    },
    {
      type: "income",
      destination: "pocket",
      sides: { to: { memberId: joao.id }, categoryId: category },
    },
    { type: "in-kind", sides: { memberId: joao.id, categoryId: category } },
  ])(
    "proposes $type $destination with exactly its own sides",
    ({ type, sides, destination }) => {
      const movement = {
        ...draft,
        accountId,
        toAccountId: accountId,
        memberId: joao.id,
        destination,
      };
      expect(
        readContest(entry({ type, accrualOn: "2027-01-01" }), {
          mode: "correct",
          reason: "ajuste",
          draft: movement,
        }),
      ).toEqual({
        ok: true,
        body: {
          reason: "ajuste",
          proposal: {
            kind: "correct",
            entry: {
              type,
              amountCents: "12050",
              occurredOn: "2027-01-10",
              accrualOn: "2027-01-01",
              description: "cimento",
              ...sides,
            },
          },
        },
      });
    },
  );

  it("archives with the reason trimmed", () => {
    expect(
      readContest(entry(), {
        mode: "archive",
        reason: "  não é da obra ",
        draft,
      }),
    ).toEqual({
      ok: true,
      body: { reason: "não é da obra", proposal: { kind: "archive" } },
    });
  });

  it("needs a reason, of at most 200 letters", () => {
    for (const reason of ["   ", "a".repeat(201)]) {
      expect(readContest(entry(), { mode: "archive", reason, draft })).toEqual({
        ok: false,
        problems: ["reason"],
      });
    }
  });

  it("proposes the corrected expense, keeping who paid", () => {
    expect(
      readContest(entry(), { mode: "correct", reason: "valor errado", draft }),
    ).toEqual({
      ok: true,
      body: {
        reason: "valor errado",
        proposal: {
          kind: "correct",
          entry: {
            type: "expense",
            amountCents: "12050",
            occurredOn: "2027-01-10",
            description: "cimento",
            from: { memberId: joao.id },
            categoryId: category,
          },
        },
      },
    });
  });

  it("lists every problem of a correction, reason first", () => {
    expect(
      readContest(entry(), {
        mode: "correct",
        reason: "",
        draft: { ...draft, amount: "", categoryId: null },
      }),
    ).toEqual({ ok: false, problems: ["reason", "amount", "category"] });
  });

  it("ignores the correction fields when only archiving", () => {
    const result = readContest(entry(), {
      mode: "archive",
      reason: "x",
      draft: { ...draft, amount: "" },
    });
    expect(result.ok).toBe(true);
  });
});
