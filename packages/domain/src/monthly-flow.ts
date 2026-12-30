import type { LedgerEntry } from "./reversal.js";

/** What one month of the project cost and earned, in cents. */
export interface MonthFlow {
  /** "YYYY-MM", by accrual. */
  month: string;
  expense: bigint;
  income: bigint;
  inKind: bigint;
}

/**
 * Expenses, income and in-kind contributions by accrual month, newest
 * first. The other types only move money between partners and accounts,
 * or record what was there already (ADR 0007). Reversals add with their
 * sign, and a month that ends at zero is left out.
 */
export function monthlyFlow(entries: readonly LedgerEntry[]): MonthFlow[] {
  const months = new Map<string, MonthFlow>();
  for (const { id, type, amount, accrualOn } of entries) {
    if (type !== "expense" && type !== "income" && type !== "in-kind") continue;
    // A row always has it; without one the month would be silently wrong.
    if (!accrualOn) throw new Error(`entry ${id} has no accrual day`);
    const month = accrualOn.slice(0, "YYYY-MM".length);
    const flow = months.get(month) ?? {
      month,
      expense: 0n,
      income: 0n,
      inKind: 0n,
    };
    flow[type === "in-kind" ? "inKind" : type] += amount;
    months.set(month, flow);
  }
  return [...months.values()]
    .filter((f) => f.expense !== 0n || f.income !== 0n || f.inKind !== 0n)
    .sort((a, b) => b.month.localeCompare(a.month));
}
