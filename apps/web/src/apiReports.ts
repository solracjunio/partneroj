import type {
  CategoryExpensesReport,
  MonthlyFlowReport,
} from "@partneroj/contracts";
import { call, json } from "./apiClient";

/** "Relatórios": the current project's, for every member. */
export const reportsApi = {
  categoryExpenses: () =>
    call(
      "/projects/current/reports/categories",
      {},
      json<CategoryExpensesReport>,
    ),

  monthlyFlow: () =>
    call("/projects/current/reports/monthly", {}, json<MonthlyFlowReport>),
};
