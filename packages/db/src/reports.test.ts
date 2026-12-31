import type { PgBoss } from "pg-boss";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { castVote } from "./ballot-votes.js";
import { openEntryBallot } from "./entry-ballots.js";
import { recordExpense } from "./expenses.js";
import { installJobQueue, startJobQueue } from "./jobs.js";
import { createPartnership } from "./partnerships.js";
import { addCategories, createProject } from "./projects.js";
import { categoryReport, monthlyReport, usageReport } from "./reports.js";
import { reverseEntry } from "./reversals.js";
import { categories, entries } from "./schema.js";
import {
  type AppConnection,
  connectAsApp,
  startTestDatabase,
  type TestDatabase,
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

/** Three partners of equal weight and two categories. */
async function seed(name: string) {
  const p = await createPartnership(app.db, {
    name,
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
      { name: "Ana", role: "partner" },
    ],
    actorId: null,
  });
  const [joao, maria, ana] = p.members.map((m) => m.id) as [
    string,
    string,
    string,
  ];
  const project = await createProject(app.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [joao, maria, ana].map((memberId) => ({ memberId, weight: 1 })),
    actorId: null,
  });
  await addCategories(app.db, {
    partnershipId: p.id,
    names: ["Material", "Areia"],
    actorId: null,
  });
  const found = await t.db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(eq(categories.partnershipId, p.id));
  const byName = Object.fromEntries(found.map((c) => [c.name, c.id]));
  return {
    partnershipId: p.id,
    projectId: project.id,
    material: byName["Material"]!,
    sand: byName["Areia"]!,
    joao,
    maria,
    ana,
    as: (memberId: string) => ({ memberId, partnershipId: p.id }),
  };
}

type Seed = Awaited<ReturnType<typeof seed>>;

const spend = (
  s: Seed,
  amount: bigint,
  categoryId: string,
  occurredOn = "2027-01-12",
) =>
  recordExpense(app.db, boss, s.as(s.joao), {
    projectId: s.projectId,
    amount,
    categoryId,
    occurredOn,
  });

/** A row the recording functions don't make: no category, or in kind. */
const insert = (s: Seed, type: "expense" | "in-kind", amount: bigint) =>
  t.db.insert(entries).values({
    projectId: s.projectId,
    type,
    amount,
    occurredOn: "2027-01-12",
    accrualOn: "2027-01-12",
    fromMemberId: s.joao,
    authorId: s.joao,
    source: "app",
  });

describe("the reports of the current project", () => {
  it("totals expenses by category, by name, with no category last", async () => {
    const s = await seed("Obra Categorias");
    await insert(s, "expense", 7n);
    await insert(s, "in-kind", 900n);
    await spend(s, 100n, s.material);
    await spend(s, 20n, s.sand);
    await t.db
      .update(categories)
      .set({ archivedAt: new Date() })
      .where(eq(categories.id, s.sand));

    expect(await categoryReport(app.db, s.partnershipId)).toEqual({
      project: { id: s.projectId, name: "Casa" },
      categories: [
        { categoryId: s.sand, name: "Areia", total: 20n },
        { categoryId: s.material, name: "Material", total: 100n },
        { categoryId: null, name: null, total: 7n },
      ],
      total: 127n,
      inKind: 900n,
    });
  });

  it("cancels a reversed expense in its category and month", async () => {
    const s = await seed("Obra Estorno");
    await spend(s, 100n, s.material);
    const wrong = await spend(s, 50n, s.sand, "2027-02-03");
    await reverseEntry(app.db, boss, s.as(s.joao), {
      entryId: wrong.id,
      reason: "duplicado",
    });

    const report = await categoryReport(app.db, s.partnershipId);
    expect(report!.categories.map((c) => c.name)).toEqual(["Material"]);
    expect(report!.total).toBe(100n);
    expect((await monthlyReport(app.db, s.partnershipId))!.months).toEqual([
      { month: "2027-01", expense: 100n, income: 0n, inKind: 0n },
    ]);
  });

  it("counts only the new value after a correction by ballot", async () => {
    const s = await seed("Obra Correção");
    const original = await spend(s, 35000n, s.material);
    const { ballotId } = await openEntryBallot(app.db, boss, s.as(s.maria), {
      entryId: original.id,
      reason: "Valor era 250",
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amount: 25000n,
          occurredOn: "2027-01-12",
          accrualOn: "2027-01-12",
          fromMemberId: s.joao,
          categoryId: s.sand,
        },
      },
    });
    for (const voter of [s.maria, s.ana]) {
      await castVote(app.db, boss, s.as(voter), { ballotId, vote: "yes" });
    }

    const report = await categoryReport(app.db, s.partnershipId);
    expect(report!.categories).toEqual([
      { categoryId: s.sand, name: "Areia", total: 25000n },
    ]);
  });

  it("reads only the partnership's own project", async () => {
    const theirs = await seed("Obra Deles");
    await spend(theirs, 500n, theirs.material);
    const ours = await seed("Obra Nossa");

    expect(await categoryReport(app.db, ours.partnershipId)).toMatchObject({
      project: { id: ours.projectId },
      categories: [],
      total: 0n,
      inKind: 0n,
    });
    expect((await monthlyReport(app.db, ours.partnershipId))!.months).toEqual(
      [],
    );
  });

  it("is null without a project", async () => {
    const p = await createPartnership(app.db, {
      name: "Sem Projeto",
      members: [
        { name: "João", role: "admin" },
        { name: "Maria", role: "admin" },
      ],
      actorId: null,
    });
    expect(await categoryReport(app.db, p.id)).toBeNull();
    expect(await monthlyReport(app.db, p.id)).toBeNull();
  });
});

describe("the usage report", () => {
  it("covers every project of the partnership, without what was reversed", async () => {
    const s = await seed("Obra Uso");
    const second = await createProject(app.db, {
      partnershipId: s.partnershipId,
      name: "Sítio",
      kind: "ongoing",
      startsOn: "2027-01-11",
      weights: [{ memberId: s.joao, weight: 1 }],
      actorId: null,
    });
    await spend(s, 100n, s.material);
    await spend({ ...s, projectId: second.id }, 20n, s.sand, "2027-02-03");
    await insert(s, "in-kind", 900n);
    const wrong = await spend(s, 50n, s.sand, "2027-03-03");
    await reverseEntry(app.db, boss, s.as(s.joao), {
      entryId: wrong.id,
      reason: "duplicado",
    });
    const other = await seed("Obra Alheia");
    await spend(other, 500n, other.material);

    expect(await usageReport(app.db, s.partnershipId)).toEqual({
      entryCount: 3,
      expenseTotal: 120n,
      monthCount: 2,
    });
  });

  it("is all zeros without a project", async () => {
    const p = await createPartnership(app.db, {
      name: "Uso Sem Projeto",
      members: [
        { name: "João", role: "admin" },
        { name: "Maria", role: "admin" },
      ],
      actorId: null,
    });
    expect(await usageReport(app.db, p.id)).toEqual({
      entryCount: 0,
      expenseTotal: 0n,
      monthCount: 0,
    });
  });
});
