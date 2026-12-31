// The "Relatórios" of block 5B: the current project's expenses by category
// and its monthly flow, computed by the domain from the whole ledger, as
// the balances are.
import {
  type MonthFlow,
  monthlyFlow,
  totalsByCategory,
  type Usage,
  usageOf,
} from "@partneroj/domain";
import { eq } from "drizzle-orm";
import type { Database } from "./client.js";
import { newestProject } from "./expenses.js";
import { loadLedger } from "./ledger.js";
import { categories, projects } from "./schema.js";

export interface CategoryTotal {
  /** Null on the line of the expenses without a category. */
  categoryId: string | null;
  name: string | null;
  total: bigint;
}

export interface CategoryReport {
  project: { id: string; name: string };
  /** By name, archived ones included; "no category" last. */
  categories: CategoryTotal[];
  /** Expenses only. */
  total: bigint;
  /** In-kind contributions, outside the total. */
  inKind: bigint;
}

export interface MonthlyReport {
  project: { id: string; name: string };
  months: MonthFlow[];
}

const sum = (values: Iterable<bigint>) =>
  [...values].reduce((total, value) => total + value, 0n);

/** Null when the partnership, taken from the session, has no project. */
export async function categoryReport(
  db: Database,
  partnershipId: string,
): Promise<CategoryReport | null> {
  const project = await newestProject(db, partnershipId);
  if (project === null) return null;

  const totals = totalsByCategory((await loadLedger(db, project.id)).entries);
  const expenses = totals.get("expense") ?? new Map<string, bigint>();
  const names = new Map(
    (
      await db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.partnershipId, partnershipId))
    ).map((c) => [c.id, c.name]),
  );

  const lines = [...expenses]
    .filter(([, total]) => total !== 0n)
    .map(([id, total]) => ({
      // The domain totals the entries without a category under "".
      categoryId: id === "" ? null : id,
      name: id === "" ? null : names.get(id)!,
      total,
    }))
    .sort((a, b) => {
      if (a.name === null) return 1;
      if (b.name === null) return -1;
      return a.name.localeCompare(b.name, "pt-BR");
    });

  return {
    project,
    categories: lines,
    total: sum(expenses.values()),
    inKind: sum(totals.get("in-kind")?.values() ?? []),
  };
}

/** Null as categoryReport. */
export async function monthlyReport(
  db: Database,
  partnershipId: string,
): Promise<MonthlyReport | null> {
  const project = await newestProject(db, partnershipId);
  if (project === null) return null;
  const ledger = await loadLedger(db, project.id);
  return { project, months: monthlyFlow(ledger.entries) };
}

/** All zeros when the partnership has no project. */
export async function usageReport(
  db: Database,
  partnershipId: string,
): Promise<Usage> {
  const owned = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.partnershipId, partnershipId));
  const ledgers = await Promise.all(owned.map(({ id }) => loadLedger(db, id)));
  return usageOf(ledgers.flatMap((ledger) => ledger.entries));
}
