import { Module } from "@nestjs/common";

import { AuditModule } from "./audit/audit.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { BalancesModule } from "./balances/balances.module.js";
import { BallotsModule } from "./ballots/ballots.module.js";
import { ChoicesModule } from "./choices/choices.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { isDemo } from "./demo/demo-config.js";
import { DemoModule } from "./demo/demo.module.js";
import { DocsModule } from "./docs/docs.module.js";
import { EntriesModule } from "./entries/entries.module.js";
import { FeedModule } from "./feed/feed.module.js";
import { HealthController } from "./health/health.controller.js";
import { JobsModule } from "./jobs/jobs.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { PeriodsModule } from "./periods/periods.module.js";
import { ReceiptsModule } from "./receipts/receipts.module.js";
import { ReportsModule } from "./project-reports/reports.module.js";
import { SettlementsModule } from "./settlements/settlements.module.js";

@Module({
  imports: [
    DatabaseModule,
    JobsModule,
    AuditModule,
    AuthModule,
    BalancesModule,
    BallotsModule,
    ChoicesModule,
    DocsModule,
    EntriesModule,
    FeedModule,
    NotificationsModule,
    PeriodsModule,
    ReceiptsModule,
    ReportsModule,
    SettlementsModule,
    // Read as the API starts: outside the demo these routes don't exist.
    ...(isDemo(process.env) ? [DemoModule] : []),
  ],
  controllers: [HealthController],
})
export class AppModule {}
