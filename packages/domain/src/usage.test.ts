import { describe, expect, it } from "vitest";
import type { LedgerEntry } from "./reversal.js";
import { usageOf } from "./usage.js";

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

const inKind: LedgerEntry = {
  id: "k1",
  type: "in-kind",
  amount: 9n,
  accrualOn: "2027-03-01",
  partner: "A",
};

describe("usageOf", () => {
  it("counts every entry and month, and sums only the expenses", () => {
    expect(
      usageOf([
        expense("e1", "2027-01-12", 100n),
        expense("e2", "2027-01-31", 1n),
        expense("e3", "2027-02-01", 7n),
        inKind,
      ]),
    ).toEqual({ entryCount: 4, expenseTotal: 108n, monthCount: 3 });
  });

  it("leaves out a reversed entry and its reversal, months included", () => {
    expect(
      usageOf([
        expense("e1", "2027-01-12", 100n),
        expense("e2", "2027-02-01", 7n),
        {
          ...expense("r2", "2027-03-01", -7n),
          reversalOf: "e2",
          reason: "duplicated",
        },
      ]),
    ).toEqual({ entryCount: 1, expenseTotal: 100n, monthCount: 1 });
  });

  it("refuses an entry without an accrual day, naming it", () => {
    expect(() =>
      usageOf([
        { id: "e9", type: "expense", amount: 1n, from: { partner: "A" } },
      ]),
    ).toThrow("entry e9 has no accrual day");
  });

  it("is all zeros for an empty ledger", () => {
    expect(usageOf([])).toEqual({
      entryCount: 0,
      expenseTotal: 0n,
      monthCount: 0,
    });
  });
});
