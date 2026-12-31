// The "Relatórios" (block 5B). All amounts are cents as strings
// (ADR 0005): summed by the server, only formatted by the app.

/** One line of the expenses by category. */
export interface CategoryExpense {
  /** Null, as `name`, on the line of the expenses without a category. */
  categoryId: string | null;
  name: string | null;
  totalCents: string;
}

export interface CategoryExpensesReport {
  project: { id: string; name: string };
  /** By name, archived categories included; "no category" last. */
  categories: CategoryExpense[];
  /** Every expense; in-kind contributions are not in it. */
  totalCents: string;
  inKindCents: string;
}

/** One month, by accrual. */
export interface MonthlyFlow {
  /** "YYYY-MM". */
  month: string;
  expenseCents: string;
  incomeCents: string;
  inKindCents: string;
}

export interface MonthlyFlowReport {
  project: { id: string; name: string };
  /** Newest first; a month with nothing is left out. */
  months: MonthlyFlow[];
}

/**
 * How much the partnership used the app, over every project (block 6).
 * For admins only.
 */
export interface UsageReport {
  /** Entries that stand: neither a reversal nor a reversed one. */
  entryCount: number;
  /** The expenses among them; in-kind contributions are not in it. */
  expenseCents: string;
  /** Distinct accrual months with one of them. */
  monthCount: number;
}
