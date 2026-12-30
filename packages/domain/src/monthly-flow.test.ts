import { describe, expect, it } from "vitest";
import { monthlyFlow } from "./monthly-flow.js";
import type { LedgerEntry } from "./reversal.js";

const expense = (
  id: string,
  accrualOn: string,
  amount: bigint,
): LedgerEntry => ({
  id,
  type: "expense",
  amount,
  accrualOn,
  from: { partner: "A" },
});

describe("monthlyFlow", () => {
  it("totals expenses, income and in-kind by accrual month, newest first", () => {
    expect(
      monthlyFlow([
        expense("e1", "2027-01-12", 100n),
        expense("e2", "2027-01-31", 1n),
        expense("e3", "2027-02-01", 7n),
        {
          id: "i1",
          type: "income",
          amount: 50n,
          accrualOn: "2027-01-02",
          to: { partner: "A" },
        },
        {
          id: "k1",
          type: "in-kind",
          amount: 9n,
          accrualOn: "2026-12-30",
          partner: "A",
        },
      ]),
    ).toEqual([
      { month: "2027-02", expense: 7n, income: 0n, inKind: 0n },
      { month: "2027-01", expense: 101n, income: 50n, inKind: 0n },
      { month: "2026-12", expense: 0n, income: 0n, inKind: 9n },
    ]);
  });

  it("keeps a month with only income", () => {
    expect(
      monthlyFlow([
        {
          id: "i1",
          type: "income",
          amount: 50n,
          accrualOn: "2027-03-05",
          to: { account: "bank" },
        },
      ]),
    ).toEqual([{ month: "2027-03", expense: 0n, income: 50n, inKind: 0n }]);
  });

  it("leaves out money that only moves between partners and accounts", () => {
    const side = { accrualOn: "2027-01-12", amount: 10n };
    const moved = { ...side, partner: "A", account: "bank" };
    expect(
      monthlyFlow([
        { id: "1", type: "opening", ...moved },
        { id: "2", type: "contribution", ...moved },
        { id: "3", type: "withdrawal", ...moved },
        { id: "4", type: "reimbursement", ...moved },
        {
          id: "5",
          type: "transfer",
          ...side,
          fromAccount: "bank",
          toAccount: "cash",
        },
      ]),
    ).toEqual([]);
  });

  it("drops a month whose only movement was reversed", () => {
    const wrong = expense("e1", "2027-01-12", 100n);
    expect(
      monthlyFlow([
        wrong,
        { ...wrong, id: "e2", amount: -100n, reversalOf: "e1" },
      ]),
    ).toEqual([]);
  });

  it("refuses an entry without an accrual day", () => {
    expect(() =>
      monthlyFlow([{ ...expense("e1", "", 1n), accrualOn: undefined }]),
    ).toThrow(/e1/);
  });
});
