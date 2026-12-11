import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { BallotsController } from "./ballots.controller.js";

@Module({
  controllers: [BallotsController],
  providers: [SessionGuard],
})
export class BallotsModule {}
