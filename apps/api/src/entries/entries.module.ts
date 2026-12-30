import { Module } from "@nestjs/common";

import { SessionGuard } from "../auth/session.guard.js";
import { CurrentProjectController } from "./current-project.controller.js";
import { EntriesController } from "./entries.controller.js";
import { RecordEntriesController } from "./record-entries.controller.js";

@Module({
  controllers: [
    CurrentProjectController,
    RecordEntriesController,
    EntriesController,
  ],
  providers: [SessionGuard],
})
export class EntriesModule {}
