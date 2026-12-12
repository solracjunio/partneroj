import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { BallotsController } from "./ballots.controller.js";
import { MemberBallotsController } from "./member-ballots.controller.js";

@Module({
  controllers: [BallotsController, MemberBallotsController],
  providers: [SessionGuard],
})
export class BallotsModule {}
