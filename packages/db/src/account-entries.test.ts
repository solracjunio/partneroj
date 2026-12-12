import { and, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveChoice,
  ChoiceRefused,
  createChoice,
} from "./accounts-categories.js";
import {
  AccountEntryRefused,
  type AccountEntry,
  recordAccountEntry,
} from "./account-entries.js";
import { installJobQueue, startJobQueue } from "./jobs.js";
import { lockPartnership } from "./partnership-lock.js";
import { createPartnership } from "./partnerships.js";
import type { Entry } from "./record-entry.js";
import { createProject } from "./projects.js";
import { entryNotice } from "./push-notices.js";
import { activities, auditLog, entries } from "./schema.js";
import {
  connectAsApp,
  startTestDatabase,
  type AppConnection,
  type TestDatabase,
  waitForALockWait,
} from "./testing.js";

let t: TestDatabase;
let app: AppConnection;
let boss: PgBoss;
beforeAll(async () => {
  t = await startTestDatabase();
  await installJobQueue(t.connectionString);
  app = await connectAsApp(t);
  boss = await startJobQueue(app.connectionString, { sendOnly: true });
});
afterAll(async () => {
  await boss?.stop({ graceful: false });
  await app?.db.$client.end();
  await t?.stop();
});

/** Ana and Bruno (weight 1 each) and Davi, a reader without weight. */
async function seed(name = "Obra Teste") {
  const p = await createPartnership(app.db, {
    name,
    members: [
      { name: "Ana", role: "admin" },
      { name: "Bruno", role: "admin" },
      { name: "Davi", role: "reader" },
    ],
    actorId: null,
  });
  const [ana, bruno, davi] = p.members.map((m) => m.id) as [
    string,
    string,
    string,
  ];
  const project = await createProject(app.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [ana, bruno].map((memberId) => ({ memberId, weight: 1 })),
    actorId: null,
  });
  const as = (memberId: string) => ({ memberId, partnershipId: p.id });
  const actor = as(ana);
  const bank = await createChoice(app.db, actor, "account", "Banco");
  return {
    partnershipId: p.id,
    projectId: project.id,
    ana: actor,
    bruno: as(bruno),
    davi: as(davi),
    accountId: bank.id,
  };
}
type Seed = Awaited<ReturnType<typeof seed>>;

const request = (
  s: Seed,
  who: { memberId: string },
  overrides: Partial<AccountEntry> = {},
): AccountEntry => ({
  type: "contribution",
  projectId: s.projectId,
  accountId: s.accountId,
  memberId: who.memberId,
  amount: 10000n,
  occurredOn: "2027-01-12",
  ...overrides,
});

const put = (s: Seed, amount = 10000n) =>
  recordAccountEntry(
    app.db,
    boss,
    s.ana,
    request(s, s.ana, { amount, type: "contribution" }),
  );
const take = (s: Seed, amount: bigint, author = s.ana) =>
  recordAccountEntry(
    app.db,
    boss,
    author,
    request(s, author, { amount, type: "withdrawal" }),
  );

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "recorded";
  } catch (error) {
    if (error instanceof AccountEntryRefused) return error.reason;
    throw error;
  }
}

async function entriesOf(s: Seed) {
  return t.db.select().from(entries).where(eq(entries.projectId, s.projectId));
}

describe("recordAccountEntry", () => {
  it("records a contribution from the partner to the account, with its feed row and audit", async () => {
    const s = await seed();
    const row = await put(s);
    expect(row).toMatchObject({
      type: "contribution",
      amount: 10000n,
      fromMemberId: s.ana.memberId,
      toAccountId: s.accountId,
      fromAccountId: null,
      toMemberId: null,
      authorId: s.ana.memberId,
      source: "app",
    });
    const feed = await t.db
      .select()
      .from(activities)
      .where(eq(activities.entryId, row.id));
    expect(feed).toHaveLength(1);
    const audit = await t.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.entityId, row.id), eq(auditLog.action, "entry.record")),
      );
    expect(audit).toHaveLength(1);
  });

  it("records a withdrawal from the account to the partner while it is covered", async () => {
    const s = await seed();
    await put(s, 10000n);
    const row = await take(s, 4000n);
    expect(row).toMatchObject({
      type: "withdrawal",
      fromAccountId: s.accountId,
      toMemberId: s.ana.memberId,
      fromMemberId: null,
      toAccountId: null,
    });
  });

  it("lets one partner record for another, as the author", async () => {
    const s = await seed();
    const row = await recordAccountEntry(
      app.db,
      boss,
      s.ana,
      request(s, s.bruno),
    );
    expect(row).toMatchObject({
      fromMemberId: s.bruno.memberId,
      authorId: s.ana.memberId,
    });
  });

  it("refuses a withdrawal that would leave the account below zero, writing nothing", async () => {
    const s = await seed();
    await put(s, 10000n);
    expect(await refusal(take(s, 10001n))).toBe("account-overdrawn");
    expect(await entriesOf(s)).toHaveLength(1);
  });

  it("waits for the partnership's lock and then sees what committed meanwhile", async () => {
    const s = await seed();
    await put(s, 10000n);
    let pending: Promise<string> | undefined;
    // Another withdrawal is written but not committed, holding the lock:
    // without it, this one would read the ledger as it was and pass.
    await t.db.transaction(async (tx) => {
      await lockPartnership(tx, s.partnershipId);
      await tx.insert(entries).values({
        projectId: s.projectId,
        type: "withdrawal",
        amount: 6000n,
        occurredOn: "2027-01-12",
        accrualOn: "2027-01-12",
        fromAccountId: s.accountId,
        toMemberId: s.bruno.memberId,
        authorId: s.bruno.memberId,
        source: "app",
      });
      pending = refusal(take(s, 6000n));
      await waitForALockWait(t);
    });
    expect(await pending).toBe("account-overdrawn");
    expect(await entriesOf(s)).toHaveLength(2);
  });

  it("answers a replay that committed while it waited for the lock with that entry, not a refusal", async () => {
    const s = await seed();
    await put(s, 10000n);
    const key = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09";
    let pending: Promise<Entry> | undefined;
    // The first copy is written but not committed: the second misses it in
    // its first lookup, waits for the lock, and finds it only after.
    await t.db.transaction(async (tx) => {
      await lockPartnership(tx, s.partnershipId);
      await tx.insert(entries).values({
        projectId: s.projectId,
        type: "withdrawal",
        amount: 10000n,
        occurredOn: "2027-01-12",
        accrualOn: "2027-01-12",
        fromAccountId: s.accountId,
        toMemberId: s.ana.memberId,
        authorId: s.ana.memberId,
        source: "app",
        idempotencyKey: key,
      });
      pending = recordAccountEntry(
        app.db,
        boss,
        s.ana,
        request(s, s.ana, {
          type: "withdrawal",
          amount: 10000n,
          idempotencyKey: key,
        }),
      );
      await waitForALockWait(t);
    });
    const replayed = await pending!;
    expect(replayed.type).toBe("withdrawal");
    expect(await entriesOf(s)).toHaveLength(2);
  });

  it("refuses a partner without a weight in the project", async () => {
    const s = await seed();
    expect(
      await refusal(
        recordAccountEntry(app.db, boss, s.ana, request(s, s.davi)),
      ),
    ).toBe("member-without-weight");
    expect(await entriesOf(s)).toHaveLength(0);
  });

  it("refuses an account or a project of another partnership as if it did not exist", async () => {
    const s = await seed();
    const other = await seed("Outra Obra");
    expect(
      await refusal(
        recordAccountEntry(
          app.db,
          boss,
          s.ana,
          request(s, s.ana, { accountId: other.accountId }),
        ),
      ),
    ).toBe("account-not-found");
    expect(
      await refusal(
        recordAccountEntry(
          app.db,
          boss,
          s.ana,
          request(s, s.ana, { projectId: other.projectId }),
        ),
      ),
    ).toBe("project-not-found");
  });

  it("refuses an archived account", async () => {
    const s = await seed();
    await archiveChoice(app.db, s.ana, "account", s.accountId);
    expect(await refusal(put(s))).toBe("account-not-found");
  });

  it("refuses to archive an account after a concurrent credit commits", async () => {
    const s = await seed();
    let pending: Promise<string> | undefined;
    await t.db.transaction(async (tx) => {
      await lockPartnership(tx, s.partnershipId);
      pending = archiveChoice(
        app.db,
        s.ana,
        "account",
        s.accountId.toUpperCase(),
      ).then(
        () => "archived",
        (error: unknown) => {
          if (error instanceof ChoiceRefused) return error.reason;
          throw error;
        },
      );
      const first = await Promise.race([
        pending,
        waitForALockWait(t).then(() => "waiting"),
      ]);
      expect(first).toBe("waiting");
      await tx.insert(entries).values({
        projectId: s.projectId,
        type: "income",
        amount: 4000n,
        occurredOn: "2027-01-12",
        accrualOn: "2027-01-12",
        toAccountId: s.accountId,
        authorId: s.ana.memberId,
        source: "app",
      });
    });
    expect(await pending).toBe("account-not-empty");
  });

  it("returns the same entry for the same key, and refuses a different one", async () => {
    const s = await seed();
    const key = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09";
    const first = await recordAccountEntry(
      app.db,
      boss,
      s.ana,
      request(s, s.ana, { idempotencyKey: key }),
    );
    const again = await recordAccountEntry(
      app.db,
      boss,
      s.ana,
      request(s, s.ana, { idempotencyKey: key }),
    );
    expect(again.id).toBe(first.id);
    expect(await entriesOf(s)).toHaveLength(1);
    expect(
      await refusal(
        recordAccountEntry(
          app.db,
          boss,
          s.ana,
          request(s, s.ana, { idempotencyKey: key, type: "withdrawal" }),
        ),
      ),
    ).toBe("key-reused");
    expect(
      await refusal(
        recordAccountEntry(
          app.db,
          boss,
          s.ana,
          request(s, s.ana, { idempotencyKey: key, amount: 9n }),
        ),
      ),
    ).toBe("key-reused");
  });

  it("stores the description trimmed, and null when empty", async () => {
    const s = await seed();
    const a = await recordAccountEntry(
      app.db,
      boss,
      s.ana,
      request(s, s.ana, { description: "  parcela 1 " }),
    );
    const b = await recordAccountEntry(
      app.db,
      boss,
      s.ana,
      request(s, s.ana, { description: "   " }),
    );
    expect(a.description).toBe("parcela 1");
    expect(b.description).toBeNull();
  });

  it("tells the others whose money it is, only when it is not the author's", async () => {
    const s = await seed();
    const own = await put(s);
    const forBruno = await recordAccountEntry(
      app.db,
      boss,
      s.ana,
      request(s, s.bruno),
    );
    const out = await take(s, 1000n, s.ana);
    expect((await entryNotice(app.db, own.id))?.partnerName).toBeNull();
    expect((await entryNotice(app.db, forBruno.id))?.partnerName).toBe("Bruno");
    expect((await entryNotice(app.db, out.id))?.partnerName).toBeNull();
  });
});
