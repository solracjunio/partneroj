import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  openMemberBallotBody,
  type MemberBallotCandidate,
  type OpenedBallot,
  type OpenMemberBallotBody,
} from "@partneroj/contracts";
import {
  memberBallotCandidates,
  MemberBallotRefused,
  openMemberBallot,
  type Database,
  type PgBoss,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { isUuid } from "../validation/uuid.js";
import { ZodBody } from "../validation/zod-body.pipe.js";

@Controller("members")
@UseGuards(SessionGuard)
export class MemberBallotsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
  ) {}

  @Get("ballot-candidates")
  @Header("Cache-Control", "no-store")
  candidates(
    @CurrentMember() actor: SessionMember,
  ): Promise<MemberBallotCandidate[]> {
    if (actor.role === "reader") throw new ForbiddenException("not-voter");
    return memberBallotCandidates(this.db, actor.partnershipId);
  }

  @Post(":memberId/ballots")
  async open(
    @CurrentMember() actor: SessionMember,
    @Param("memberId") memberId: string,
    @Body(new ZodBody(openMemberBallotBody)) body: OpenMemberBallotBody,
  ): Promise<OpenedBallot> {
    if (!isUuid(memberId)) throw new NotFoundException("member-not-found");
    try {
      const result = await openMemberBallot(this.db, this.boss, actor, {
        memberId,
        reason: body.reason,
      });
      return { id: result.ballotId, closesAt: result.closesAt.toISOString() };
    } catch (error) {
      if (!(error instanceof MemberBallotRefused)) throw error;
      switch (error.reason) {
        case "member-not-found":
          throw new NotFoundException(error.reason);
        case "not-voter":
          throw new ForbiddenException(error.reason);
        case "ballot-open":
          throw new ConflictException(error.reason);
      }
    }
  }
}
