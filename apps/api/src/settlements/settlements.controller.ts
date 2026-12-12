import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import type { ProjectSettlement } from "@partneroj/contracts";
import {
  announceSettlement,
  type Database,
  type PgBoss,
  projectSettlement,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { isUuid } from "../validation/uuid.js";

@Controller("projects/:projectId/settlement")
@UseGuards(SessionGuard)
export class SettlementsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  async read(
    @CurrentMember() member: SessionMember,
    @Param("projectId") projectId: string,
  ): Promise<ProjectSettlement> {
    const result = isUuid(projectId)
      ? await projectSettlement(this.db, this.boss, {
          projectId,
          partnershipId: member.partnershipId,
        })
      : null;
    if (result === null) throw new NotFoundException("project-not-found");
    if (result.state === "not-announced") return result;
    const notice = {
      announcedAt: result.announcedAt.toISOString(),
      availableAt: result.availableAt.toISOString(),
    };
    if (result.state === "pending") return { state: "pending", ...notice };
    return {
      state: "ready",
      ...notice,
      transfers: result.transfers.map(({ kind, from, to, amount }) => ({
        kind,
        from:
          "partner" in from
            ? { memberId: from.partner }
            : { accountId: from.account },
        to: { memberId: to.partner },
        amountCents: amount.toString(),
      })),
    };
  }

  @Post("announce")
  @HttpCode(204)
  async announce(
    @CurrentMember() member: SessionMember,
    @Param("projectId") projectId: string,
  ): Promise<void> {
    if (member.role !== "admin") throw new ForbiddenException();
    const result = isUuid(projectId)
      ? await announceSettlement(this.db, {
          projectId,
          memberId: member.memberId,
          partnershipId: member.partnershipId,
        })
      : "project-not-found";
    if (result === "not-admin") throw new ForbiddenException();
    if (result === "project-not-found") throw new NotFoundException(result);
  }
}
