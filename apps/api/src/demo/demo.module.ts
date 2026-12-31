import { Module } from "@nestjs/common";

import { ReceiptsModule } from "../receipts/receipts.module.js";
import { DEMO_DAILY_LIMIT, DemoController } from "./demo.controller.js";

/** Imported only in demo mode (app.module.ts). */
@Module({
  imports: [ReceiptsModule],
  controllers: [DemoController],
  providers: [{ provide: DEMO_DAILY_LIMIT, useValue: { max: 200 } }],
})
export class DemoModule {}
