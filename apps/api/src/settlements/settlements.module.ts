import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { SettlementsController } from "./settlements.controller.js";

@Module({
  controllers: [SettlementsController],
  providers: [SessionGuard],
})
export class SettlementsModule {}
