import type { LedgerEntry } from "./reversal.js";

/** How much a ledger was used (block 6). */
export interface Usage {
  entryCount: number;
  /** Expenses only: in-kind contributions are not in it. */
  expenseTotal: bigint;
  /** Distinct accrual months with an entry. */
  monthCount: number;
}

/**
 * Counts what still stands: a reversed entry and its reversal are both
 * left out, so a mistake fixed adds nothing.
 */
export function usageOf(entries: readonly LedgerEntry[]): Usage {
  const reversed = new Set(entries.map((e) => e.reversalOf));
  const standing = entries.filter(
    (e) => e.reversalOf === undefined && !reversed.has(e.id),
  );
  const months = new Set<string>();
  let expenseTotal = 0n;
  for (const { id, type, amount, accrualOn } of standing) {
    // A row always has it; without one the month would be silently wrong.
    if (!accrualOn) throw new Error(`entry ${id} has no accrual day`);
    months.add(accrualOn.slice(0, "YYYY-MM".length));
    if (type === "expense") expenseTotal += amount;
  }
  return {
    entryCount: standing.length,
    expenseTotal,
    monthCount: months.size,
  };
}
