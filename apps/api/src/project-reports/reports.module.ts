import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { ReportsController } from "./reports.controller.js";

@Module({
  controllers: [ReportsController],
  providers: [SessionGuard],
})
export class ReportsModule {}
