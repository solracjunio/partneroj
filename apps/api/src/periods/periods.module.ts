import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { PeriodsController } from "./periods.controller.js";

@Module({
  controllers: [PeriodsController],
  providers: [SessionGuard],
})
export class PeriodsModule {}
