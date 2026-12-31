import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { ReportsController } from "./reports.controller.js";
import { UsageController } from "./usage.controller.js";

@Module({
  controllers: [ReportsController, UsageController],
  providers: [SessionGuard],
})
export class ReportsModule {}
