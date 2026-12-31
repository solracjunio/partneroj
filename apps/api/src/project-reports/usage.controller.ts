import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  UseGuards,
} from "@nestjs/common";
import type { UsageReport } from "@partneroj/contracts";
import { type Database, type SessionMember, usageReport } from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";

/**
 * The usage report: the whole partnership, not the current project, and
 * for admins only. The partnership is the session's.
 */
@Controller("reports")
@UseGuards(SessionGuard)
export class UsageController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get("usage")
  @Header("Cache-Control", "no-store")
  async usage(@CurrentMember() member: SessionMember): Promise<UsageReport> {
    if (member.role !== "admin") throw new ForbiddenException();
    const found = await usageReport(this.db, member.partnershipId);
    return {
      entryCount: found.entryCount,
      expenseCents: found.expenseTotal.toString(),
      monthCount: found.monthCount,
    };
  }
}
