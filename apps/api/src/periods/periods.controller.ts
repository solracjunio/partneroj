import {
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  closePeriod,
  type Database,
  type PgBoss,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { isUuid } from "../validation/uuid.js";

@Controller("periods")
@UseGuards(SessionGuard)
export class PeriodsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
  ) {}

  @Post(":periodId/close")
  @HttpCode(204)
  async close(
    @CurrentMember() member: SessionMember,
    @Param("periodId") periodId: string,
  ): Promise<void> {
    if (member.role !== "admin") throw new ForbiddenException();
    const result = isUuid(periodId)
      ? await closePeriod(this.db, this.boss, {
          periodId,
          memberId: member.memberId,
          partnershipId: member.partnershipId,
        })
      : "period-not-found";
    switch (result) {
      case "not-admin":
        throw new ForbiddenException();
      case "period-not-found":
        throw new NotFoundException(result);
      case "period-closed":
      case "ballot-open":
        throw new ConflictException(result);
    }
  }
}
