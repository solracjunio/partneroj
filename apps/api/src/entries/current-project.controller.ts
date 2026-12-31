import {
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  UseGuards,
} from "@nestjs/common";
import { type CurrentProject } from "@partneroj/contracts";
import {
  currentProject,
  type Database,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { isDemo } from "../demo/demo-config.js";

@Controller("projects/current")
@UseGuards(SessionGuard)
export class CurrentProjectController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The project to record into and the "O que foi" buttons. */
  @Get()
  @Header("Cache-Control", "no-store")
  async current(
    @CurrentMember() member: SessionMember,
  ): Promise<CurrentProject> {
    const current = await currentProject(this.db, member.partnershipId);
    if (current === null) throw new NotFoundException("no_project");
    return isDemo(process.env) ? { ...current, receiptsOff: true } : current;
  }
}
