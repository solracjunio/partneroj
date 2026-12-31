import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectBalances } from "./balances.js";
import { castVote } from "./ballot-votes.js";
import { seedDemoPartnership, type DemoSeed } from "./demo-seed.js";
import { installJobQueue, startJobQueue } from "./jobs.js";
import {
  ballots,
  entries,
  members,
  partnerships,
  projects,
  receipts,
  votes,
} from "./schema.js";
import {
  connectAsApp,
  startTestDatabase,
  type AppConnection,
  type TestDatabase,
} from "./testing.js";

const TODAY = "2027-05-20";

let t: TestDatabase;
let app: AppConnection;
let boss: PgBoss;
let demo: DemoSeed;
const saved = new Map<string, Uint8Array>();

const seed = () =>
  seedDemoPartnership(app.db, boss, {
    today: TODAY,
    saveReceipt: (key, bytes) => {
      saved.set(key, bytes);
      return Promise.resolve();
    },
  });

beforeAll(async () => {
  t = await startTestDatabase();
  await installJobQueue(t.connectionString);
  app = await connectAsApp(t);
  boss = await startJobQueue(app.connectionString, { sendOnly: true });
  demo = await seed();
});
afterAll(async () => {
  await boss?.stop({ graceful: false });
  await app?.db.$client.end();
  await t?.stop();
});

const entriesOf = (partnershipId: string) =>
  t.db
    .select({
      id: entries.id,
      type: entries.type,
      occurredOn: entries.occurredOn,
      authorId: entries.authorId,
    })
    .from(entries)
    .innerJoin(projects, eq(projects.id, entries.projectId))
    .where(eq(projects.partnershipId, partnershipId));

describe("seedDemoPartnership", () => {
  it("makes the visitor a partner beside 2 admins, deciding by unanimity", async () => {
    const [partnership] = await t.db
      .select()
      .from(partnerships)
      .where(eq(partnerships.id, demo.partnershipId));
    const rows = await t.db
      .select({ id: members.id, role: members.role })
      .from(members)
      .where(eq(members.partnershipId, demo.partnershipId));

    expect(partnership!.entryBallotRule).toBe("unanimity");
    expect(rows.map((m) => m.role).sort()).toEqual([
      "admin",
      "admin",
      "partner",
    ]);
    expect(rows.find((m) => m.id === demo.visitorMemberId)!.role).toBe(
      "partner",
    );
  });

  it("balances to the cent, with no account overdrawn", async () => {
    const balances = (await projectBalances(app.db, demo.partnershipId))!;
    const sum = (rows: { balance: bigint }[]) =>
      rows.reduce((total, row) => total + row.balance, 0n);

    expect(sum(balances.partners)).toBe(sum(balances.accounts));
    expect(balances.accounts).toHaveLength(2);
    for (const account of balances.accounts) {
      expect(account.balance).toBeGreaterThan(0n);
    }
  });

  it("spreads entries over the months before today, none in the future", async () => {
    const rows = await entriesOf(demo.partnershipId);
    const dates = rows.map((e) => e.occurredOn).sort();
    const months = new Set(dates.map((d) => d.slice(0, 7)));

    expect(months.size).toBeGreaterThanOrEqual(4);
    expect(dates[0]! >= "2027-01-01").toBe(true);
    expect(dates.at(-1)! <= TODAY).toBe(true);
    expect(new Set(rows.map((e) => e.type))).toEqual(
      new Set([
        "contribution",
        "expense",
        "in-kind",
        "transfer",
        "reimbursement",
      ]),
    );
  });

  it("saves 2 receipts whose files match their rows", async () => {
    const rows = await t.db
      .select({
        key: receipts.storageKey,
        sha256: receipts.sha256,
        sizeBytes: receipts.sizeBytes,
        partnershipId: projects.partnershipId,
      })
      .from(receipts)
      .innerJoin(entries, eq(entries.id, receipts.entryId))
      .innerJoin(projects, eq(projects.id, entries.projectId))
      .where(eq(projects.partnershipId, demo.partnershipId));

    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const bytes = saved.get(row.key)!;
      expect(bytes.length).toBe(row.sizeBytes);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(row.sha256);
    }
  });

  it("leaves a ballot waiting only for the visitor, whose vote decides it", async () => {
    const mine = await seed();
    const ballot = async () => {
      const [row] = await t.db
        .select({ outcome: ballots.outcome })
        .from(ballots)
        .where(eq(ballots.id, mine.ballotId));
      return row!;
    };
    const cast = await t.db
      .select({ memberId: votes.memberId, approve: votes.approve })
      .from(votes)
      .where(and(eq(votes.ballotId, mine.ballotId)));

    expect((await ballot()).outcome).toBeNull();
    expect(cast.map((v) => v.approve)).toEqual([true, true]);
    expect(cast.map((v) => v.memberId)).not.toContain(mine.visitorMemberId);

    await castVote(
      app.db,
      boss,
      { memberId: mine.visitorMemberId, partnershipId: mine.partnershipId },
      { ballotId: mine.ballotId, vote: "yes" },
    );
    expect((await ballot()).outcome).toBe("approved");
  });

  it("gives each call its own partnership, sharing no entry or member", async () => {
    const other = await seed();
    const ids = async (partnershipId: string) =>
      (await entriesOf(partnershipId)).flatMap((e) => [e.id, e.authorId]);
    const first = new Set(await ids(demo.partnershipId));
    const second = await ids(other.partnershipId);

    expect(other.partnershipId).not.toBe(demo.partnershipId);
    expect(second.length).toBeGreaterThan(0);
    expect(second.filter((id) => first.has(id))).toEqual([]);
  });
});
