import type { ServerResponse } from "node:http";

import {
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import {
  countDemoPartnershipsSince,
  type Database,
  openDemoSession,
  type PgBoss,
  seedDemoPartnership,
} from "@partneroj/db";

import { sessionCookie } from "../auth/cookies.js";
import { describeDevice } from "../auth/device.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { RECEIPT_STORAGE, type ReceiptStorage } from "../receipts/storage.js";

/** Injection token of the limit; an object, so a test can lower it. */
export const DEMO_DAILY_LIMIT = Symbol("DEMO_DAILY_LIMIT");

const PER_ADDRESS_PER_MINUTE = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD where the visitors are. */
const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  );

/**
 * The demo's two routes (docs/bloco-6.md), served only in demo mode. They
 * need no session: each entry creates a fictitious partnership, so the
 * limits keep a script from filling the disk until the daily reset.
 */
@Controller()
export class DemoController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
    @Inject(RECEIPT_STORAGE) private readonly storage: ReceiptStorage,
    @Inject(DEMO_DAILY_LIMIT) private readonly limit: { max: number },
  ) {}

  /** How the app knows to offer "Entrar como visitante". */
  @Get("demo")
  @Header("Cache-Control", "no-store")
  status(): { demo: true } {
    return { demo: true };
  }

  @Post("auth/demo/enter")
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: PER_ADDRESS_PER_MINUTE, ttl: 60_000 } })
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  async enter(
    @Headers("user-agent") userAgent: string | undefined,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    // Two entries at once may both pass: the limit guards the disk, and
    // one partnership over it is no harm.
    if ((await countDemoPartnershipsSince(this.db, since)) >= this.limit.max) {
      throw new HttpException("demo_daily_limit", HttpStatus.TOO_MANY_REQUESTS);
    }
    const { visitorMemberId } = await seedDemoPartnership(this.db, this.boss, {
      today: today(),
      saveReceipt: (key, bytes) => this.storage.save(key, Buffer.from(bytes)),
    });
    const token = await openDemoSession(
      this.db,
      visitorMemberId,
      describeDevice(userAgent),
    );
    response.setHeader("Set-Cookie", sessionCookie(token));
  }
}
