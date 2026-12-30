import {
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  UseGuards,
} from "@nestjs/common";
import type {
  CategoryExpensesReport,
  MonthlyFlowReport,
} from "@partneroj/contracts";
import {
  categoryReport,
  type Database,
  monthlyReport,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";

/**
 * "Relatórios" of the current project, for every member, readers
 * included. The partnership is the session's.
 */
@Controller("projects/current/reports")
@UseGuards(SessionGuard)
export class ReportsController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get("categories")
  @Header("Cache-Control", "no-store")
  async byCategory(
    @CurrentMember() member: SessionMember,
  ): Promise<CategoryExpensesReport> {
    const found = await categoryReport(this.db, member.partnershipId);
    if (found === null) throw new NotFoundException("no_project");
    return {
      project: found.project,
      categories: found.categories.map(({ categoryId, name, total }) => ({
        categoryId,
        name,
        totalCents: total.toString(),
      })),
      totalCents: found.total.toString(),
      inKindCents: found.inKind.toString(),
    };
  }

  @Get("monthly")
  @Header("Cache-Control", "no-store")
  async monthly(
    @CurrentMember() member: SessionMember,
  ): Promise<MonthlyFlowReport> {
    const found = await monthlyReport(this.db, member.partnershipId);
    if (found === null) throw new NotFoundException("no_project");
    return {
      project: found.project,
      months: found.months.map((m) => ({
        month: m.month,
        expenseCents: m.expense.toString(),
        incomeCents: m.income.toString(),
        inKindCents: m.inKind.toString(),
      })),
    };
  }
}
