import { eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemoPartnership, type DemoSeed } from "./demo-seed.js";
import { countDemoPartnershipsSince, openDemoSession } from "./demo-session.js";
import { installJobQueue, startJobQueue } from "./jobs.js";
import { createPartnership } from "./partnerships.js";
import { partnerships } from "./schema.js";
import { findSession } from "./sessions.js";
import {
  connectAsApp,
  startTestDatabase,
  type AppConnection,
  type TestDatabase,
} from "./testing.js";

let t: TestDatabase;
let app: AppConnection;
let boss: PgBoss;
let demo: DemoSeed;

beforeAll(async () => {
  t = await startTestDatabase();
  await installJobQueue(t.connectionString);
  app = await connectAsApp(t);
  boss = await startJobQueue(app.connectionString, { sendOnly: true });
  demo = await seedDemoPartnership(app.db, boss, {
    today: "2027-05-20",
    saveReceipt: () => Promise.resolve(),
  });
  await createPartnership(app.db, {
    name: "Outra sociedade",
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
    ],
    actorId: null,
  });
});
afterAll(async () => {
  await boss?.stop({ graceful: false });
  await app?.db.$client.end();
  await t?.stop();
});

describe("openDemoSession", () => {
  it("signs the visitor in", async () => {
    const token = await openDemoSession(app.db, demo.visitorMemberId, {});

    expect((await findSession(app.db, token))?.memberId).toBe(
      demo.visitorMemberId,
    );
  });
});

describe("countDemoPartnershipsSince", () => {
  it("counts only the demo ones created from the moment given", async () => {
    const [row] = await t.db
      .select({ createdAt: partnerships.createdAt })
      .from(partnerships)
      .where(eq(partnerships.id, demo.partnershipId));
    const before = new Date(row!.createdAt.getTime() - 1000);
    const after = new Date(row!.createdAt.getTime() + 60_000);

    expect(await countDemoPartnershipsSince(app.db, before)).toBe(1);
    expect(await countDemoPartnershipsSince(app.db, after)).toBe(0);
  });
});
