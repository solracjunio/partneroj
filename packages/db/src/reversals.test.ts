import { eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { archiveChoice, createChoice } from "./accounts-categories.js";
import { recordExpense } from "./expenses.js";
import { installJobQueue, queues, startJobQueue } from "./jobs.js";
import { lockPartnership } from "./partnership-lock.js";
import { createPartnership } from "./partnerships.js";
import { addCategories, createProject } from "./projects.js";
import { ReversalRefused, reverseEntry } from "./reversals.js";
import {
  accounts,
  activities,
  auditLog,
  categories,
  entries,
} from "./schema.js";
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

/** João and Maria (weight 1 each) in a project, and João's R$ 150 expense. */
async function seed(name = "Obra Teste") {
  const p = await createPartnership(app.db, {
    name,
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
    ],
    actorId: null,
  });
  const [joao, maria] = p.members.map((m) => m.id);
  const project = await createProject(app.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [
      { memberId: joao!, weight: 1 },
      { memberId: maria!, weight: 1 },
    ],
    actorId: null,
  });
  await addCategories(app.db, {
    partnershipId: p.id,
    names: ["Material"],
    actorId: null,
  });
  const [material] = await t.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.partnershipId, p.id));
  const expense = await recordExpense(
    app.db,
    boss,
    { memberId: joao!, partnershipId: p.id },
    {
      projectId: project.id,
      amount: 15000n,
      categoryId: material!.id,
      occurredOn: "2027-01-12",
      description: "cimento",
    },
  );
  return {
    partnershipId: p.id,
    joao: { memberId: joao!, partnershipId: p.id },
    maria: { memberId: maria!, partnershipId: p.id },
    expense,
  };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ReversalRefused) return error.reason;
    throw error;
  }
  return "reversed";
}

const undo = (
  actor: { memberId: string; partnershipId: string },
  entryId: string,
  reason = " lancei duas vezes ",
) => reverseEntry(app.db, boss, actor, { entryId, reason });

const reversalsOf = (entryId: string) =>
  t.db.select().from(entries).where(eq(entries.reversalOf, entryId));

describe("reverseEntry", () => {
  it("records the same entry with the sign inverted, by the author", async () => {
    const s = await seed();
    const row = await undo(s.joao, s.expense.id);
    expect(row).toMatchObject({
      projectId: s.expense.projectId,
      type: "expense",
      amount: -15000n,
      occurredOn: "2027-01-12",
      accrualOn: "2027-01-12",
      fromMemberId: s.joao.memberId,
      categoryId: s.expense.categoryId,
      description: "cimento",
      authorId: s.joao.memberId,
      source: "app",
      reversalOf: s.expense.id,
      reversalReason: "lancei duas vezes",
    });
  });

  it("adds it to the feed, the audit and the push queue", async () => {
    const s = await seed();
    const row = await undo(s.joao, s.expense.id);
    const [activity] = await t.db
      .select()
      .from(activities)
      .where(eq(activities.entryId, row.id));
    expect(activity).toMatchObject({
      action: "entry_reversed",
      actorId: s.joao.memberId,
    });
    const [audit] = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, row.id));
    expect(audit!.action).toBe("entry.reverse");
    const jobs = await boss.fetch(queues.entryNotification, { batchSize: 50 });
    expect(jobs.map((j) => (j.data as { entryId: string }).entryId)).toContain(
      row.id,
    );
  });

  it("refuses someone who is not the author, writing nothing", async () => {
    const s = await seed();
    expect(await refusal(undo(s.maria, s.expense.id))).toBe("not-author");
    expect(await reversalsOf(s.expense.id)).toEqual([]);
  });

  it("refuses an entry of another partnership as not found", async () => {
    const s = await seed();
    const other = await seed("Outra Obra");
    // Same name and role, other partnership: the WHERE tells them apart.
    expect(await refusal(undo(s.joao, other.expense.id))).toBe(
      "entry-not-found",
    );
    expect(await reversalsOf(other.expense.id)).toEqual([]);
  });

  it("refuses a blank reason", async () => {
    const s = await seed();
    expect(await refusal(undo(s.joao, s.expense.id, "   "))).toBe(
      "reason-required",
    );
  });

  it("refuses a second reversal and a reversal of a reversal", async () => {
    const s = await seed();
    const first = await undo(s.joao, s.expense.id);
    expect(await refusal(undo(s.joao, s.expense.id))).toBe("already-reversed");
    expect(await refusal(undo(s.joao, first.id))).toBe("reversal-of-reversal");
  });

  it("lets only one of two reversals at the same moment through", async () => {
    const s = await seed();
    const results = await Promise.all([
      refusal(undo(s.joao, s.expense.id)),
      refusal(undo(s.joao, s.expense.id)),
    ]);
    expect(results.sort()).toEqual(["already-reversed", "reversed"]);
    expect(await reversalsOf(s.expense.id)).toHaveLength(1);
  });
});

describe("reverseEntry and archived accounts", () => {
  /**
   * João puts R$ 100 in the cash box and moves it to the bank: the box is
   * empty, so it can be archived, and undoing either entry would put
   * money back in or take it out of the box.
   */
  async function seedEmptiedBox() {
    const s = await seed();
    const box = await createChoice(app.db, s.joao, "account", "Caixa");
    const bank = await createChoice(app.db, s.joao, "account", "Banco");
    const base = {
      projectId: s.expense.projectId,
      occurredOn: "2027-01-13",
      accrualOn: "2027-01-13",
      authorId: s.joao.memberId,
      source: "app" as const,
      amount: 10000n,
    };
    const [contribution] = await t.db
      .insert(entries)
      .values({
        ...base,
        type: "contribution",
        fromMemberId: s.joao.memberId,
        toAccountId: box.id,
      })
      .returning();
    const [transfer] = await t.db
      .insert(entries)
      .values({
        ...base,
        type: "transfer",
        fromAccountId: box.id,
        toAccountId: bank.id,
      })
      .returning();
    return { ...s, box, contribution: contribution!, transfer: transfer! };
  }

  // The box is the transfer's "from" side and the contribution's "to".
  it.each(["transfer", "contribution"] as const)(
    "refuses to undo the %s of an archived account, writing nothing",
    async (which) => {
      const s = await seedEmptiedBox();
      await archiveChoice(app.db, s.joao, "account", s.box.id);
      const entry = s[which];
      expect(await refusal(undo(s.joao, entry.id))).toBe("account-archived");
      expect(await reversalsOf(entry.id)).toHaveLength(0);
    },
  );

  it("undoes it once the account is restored", async () => {
    const s = await seedEmptiedBox();
    await archiveChoice(app.db, s.joao, "account", s.box.id);
    await t.db
      .update(accounts)
      .set({ archivedAt: null })
      .where(eq(accounts.id, s.box.id));
    expect(await refusal(undo(s.joao, s.transfer.id))).toBe("reversed");
  });

  // A category holds no money, and the reversal must carry the original's
  // category to cancel it in the reports.
  it("undoes an expense whose category is archived", async () => {
    const s = await seed();
    await archiveChoice(app.db, s.joao, "category", s.expense.categoryId!);
    const row = await undo(s.joao, s.expense.id);
    expect(row.categoryId).toBe(s.expense.categoryId);
  });

  // Archiving reads the balance under the account's row lock; the undo
  // reads the account under a shared lock, so one waits for the other.
  it("waits for an archive in flight, and then refuses", async () => {
    const s = await seedEmptiedBox();
    let pending: Promise<string> | undefined;
    await t.db.transaction(async (tx) => {
      await tx
        .update(accounts)
        .set({ archivedAt: new Date() })
        .where(eq(accounts.id, s.box.id));
      pending = refusal(undo(s.joao, s.transfer.id));
      await waitForALockWait(t);
    });
    expect(await pending).toBe("account-archived");
    expect(await reversalsOf(s.transfer.id)).toHaveLength(0);
  });
});

describe("reverseEntry and the partnership's lock", () => {
  /** João puts R$ 100 in the cash box twice and takes R$ 100 out. */
  async function seedBox() {
    const s = await seed();
    const box = await createChoice(app.db, s.joao, "account", "Caixa");
    const base = {
      projectId: s.expense.projectId,
      occurredOn: "2027-01-13",
      accrualOn: "2027-01-13",
      authorId: s.joao.memberId,
      source: "app" as const,
      amount: 10000n,
    };
    const contribution = {
      ...base,
      type: "contribution" as const,
      fromMemberId: s.joao.memberId,
      toAccountId: box.id,
    };
    const [first, second] = await t.db
      .insert(entries)
      .values([contribution, contribution])
      .returning();
    await t.db.insert(entries).values({
      ...base,
      type: "withdrawal",
      fromAccountId: box.id,
      toMemberId: s.joao.memberId,
    });
    return { ...s, first: first!, second: second! };
  }

  // Either undo leaves the box at zero; both would leave it below.
  it("waits for another undo in flight, and then refuses to overdraw", async () => {
    const s = await seedBox();
    let pending: Promise<string> | undefined;
    await t.db.transaction(async (tx) => {
      await lockPartnership(tx, s.partnershipId);
      await tx.insert(entries).values({
        ...s.first,
        id: undefined,
        createdAt: undefined,
        amount: -s.first.amount,
        reversalOf: s.first.id,
        reversalReason: "lancei duas vezes",
      });
      pending = refusal(undo(s.joao, s.second.id));
      await waitForALockWait(t);
    });
    expect(await pending).toBe("account-overdrawn");
    expect(await reversalsOf(s.second.id)).toHaveLength(0);
  });
});
