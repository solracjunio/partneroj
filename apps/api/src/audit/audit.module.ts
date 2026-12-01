import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { AuditController } from "./audit.controller.js";

@Module({
  controllers: [AuditController],
  providers: [SessionGuard],
})
export class AuditModule {}
