import type {
  CategoryExpensesReport,
  MonthlyFlowReport,
  UsageReport,
} from "@partneroj/contracts";
import { call, json } from "./apiClient";

/**
 * "Relatórios": the current project's, for every member, and the
 * partnership's usage, for admins.
 */
export const reportsApi = {
  categoryExpenses: () =>
    call(
      "/projects/current/reports/categories",
      {},
      json<CategoryExpensesReport>,
    ),

  monthlyFlow: () =>
    call("/projects/current/reports/monthly", {}, json<MonthlyFlowReport>),

  usage: () => call("/reports/usage", {}, json<UsageReport>),
};
