import { eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { archiveChoice, createChoice } from "./accounts-categories.js";
import {
  closeDueBallotForEntry,
  findBallotDetails,
  listBallots,
} from "./ballot-read.js";
import { castVote, VoteRefused } from "./ballot-votes.js";
import { openEntryBallot } from "./entry-ballots.js";
import { installJobQueue, startJobQueue } from "./jobs.js";
import { createPartnership } from "./partnerships.js";
import { createProject } from "./projects.js";
import { ballots, ballotVoters, entries, members } from "./schema.js";
import {
  connectAsApp,
  startTestDatabase,
  type AppConnection,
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

const DAY_MS = 86_400_000;

async function seed(
  name = "Obra Teste",
  rule: "majority" | "unanimity" = "majority",
) {
  const p = await createPartnership(app.db, {
    name,
    members: [
      { name: "Ana", role: "admin" },
      { name: "Bruno", role: "admin" },
      { name: "Caio", role: "partner" },
      { name: "Dora", role: "reader" },
    ],
    entryBallotRule: rule,
    actorId: null,
  });
  const [anaId, brunoId, caioId, doraId] = p.members.map((m) => m.id) as [
    string,
    string,
    string,
    string,
  ];
  const project = await createProject(app.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [
      { memberId: anaId, weight: 1 },
      { memberId: brunoId, weight: 1 },
      { memberId: caioId, weight: 1 },
    ],
    actorId: null,
  });
  const category = await createChoice(
    app.db,
    { memberId: anaId, partnershipId: p.id },
    "category",
    "Material",
  );
  const account = await createChoice(
    app.db,
    { memberId: anaId, partnershipId: p.id },
    "account",
    "Caixa",
  );
  const addExpense = async (description: string, amount = 35000n) => {
    const [row] = await t.db
      .insert(entries)
      .values({
        projectId: project.id,
        type: "expense",
        amount,
        occurredOn: "2027-01-12",
        accrualOn: "2027-01-12",
        fromMemberId: anaId,
        categoryId: category.id,
        description,
        authorId: anaId,
        source: "app",
      })
      .returning();
    return row!;
  };
  return {
    partnershipId: p.id,
    anaId,
    brunoId,
    caioId,
    doraId,
    projectId: project.id,
    categoryId: category.id,
    accountId: account.id,
    as: (memberId: string) => ({ memberId, partnershipId: p.id }),
    addExpense,
  };
}

describe("ballot reading and closing on read", () => {
  it("lists ballots newest first with cursor pagination, status filter, and frozen canVote", async () => {
    const s = await seed("Lista");
    const e1 = await s.addExpense("Cimento", 10000n);
    const e2 = await s.addExpense("Areia", 20000n);

    const b1 = await openEntryBallot(app.db, boss, s.as(s.brunoId), {
      entryId: e1.id,
      reason: "duplicado",
      proposal: { kind: "archive" },
    });
    const b2 = await openEntryBallot(app.db, boss, s.as(s.brunoId), {
      entryId: e2.id,
      reason: "valor errado",
      proposal: { kind: "archive" },
    });

    // Cast one vote on b2 (still open under majority of 3).
    await castVote(app.db, boss, s.as(s.anaId), {
      ballotId: b2.ballotId,
      vote: "yes",
    });
    // Close b1 by voting yes twice (majority of 3).
    await castVote(app.db, boss, s.as(s.anaId), {
      ballotId: b1.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.as(s.brunoId), {
      ballotId: b1.ballotId,
      vote: "yes",
    });

    // Demote Caio to reader after opening: Caio is still in b2's frozen electorate.
    await t.db
      .update(members)
      .set({ role: "reader" })
      .where(eq(members.id, s.caioId));

    const page1 = await listBallots(app.db, boss, {
      partnershipId: s.partnershipId,
      memberId: s.caioId,
      limit: 1,
    });
    expect(page1.rows).toHaveLength(1);
    expect(page1.rows[0]!.id).toBe(b2.ballotId);
    expect(page1.rows[0]!.status).toBe("open");
    expect(page1.rows[0]!.tally).toEqual({ yes: 1, no: 0, electorate: 3 });
    expect(page1.rows[0]!.myVote).toBeNull();
    expect(page1.rows[0]!.canVote).toBe(true);
    expect(page1.next).toBe(b2.ballotId);

    // Dora was already a reader at opening, so she cannot vote.
    const forDora = await listBallots(app.db, boss, {
      partnershipId: s.partnershipId,
      memberId: s.doraId,
      status: "open",
      limit: 10,
    });
    expect(forDora.rows.map((r) => r.id)).toEqual([b2.ballotId]);
    expect(forDora.rows[0]!.canVote).toBe(false);

    // Cursor pagination reaches b1, and status=closed filters to b1.
    const page2 = await listBallots(app.db, boss, {
      partnershipId: s.partnershipId,
      memberId: s.anaId,
      before: page1.next!,
      limit: 10,
    });
    expect(page2.rows.map((r) => r.id)).toEqual([b1.ballotId]);
    expect(page2.rows[0]!.status).toBe("closed");
    expect(page2.rows[0]!.outcome).toBe("approved");
    expect(page2.rows[0]!.myVote).toBe("yes");
    expect(page2.rows[0]!.canVote).toBe(false);
    expect(page2.next).toBeNull();

    const closedOnly = await listBallots(app.db, boss, {
      partnershipId: s.partnershipId,
      memberId: s.anaId,
      status: "closed",
      limit: 10,
    });
    expect(closedOnly.rows.map((r) => r.id)).toEqual([b1.ballotId]);
  });

  it("closes expired ballots on list and detail reads without touching other partnerships", async () => {
    const a = await seed("Sociedade A");
    const b = await seed("Sociedade B");
    const ea = await a.addExpense("Tijolo");
    const eb = await b.addExpense("Telha");

    const ba = await openEntryBallot(app.db, boss, a.as(a.brunoId), {
      entryId: ea.id,
      reason: "conferir",
      proposal: { kind: "archive" },
    });
    const bb = await openEntryBallot(app.db, boss, b.as(b.brunoId), {
      entryId: eb.id,
      reason: "conferir",
      proposal: { kind: "archive" },
    });

    const pastDeadline = new Date(ba.closesAt.getTime() + 1000);

    // Listing A closes A's expired ballot, not B's.
    const listA = await listBallots(app.db, boss, {
      partnershipId: a.partnershipId,
      memberId: a.anaId,
      status: "closed",
      limit: 10,
      now: pastDeadline,
    });
    expect(listA.rows.map((r) => r.id)).toEqual([ba.ballotId]);
    expect(listA.rows[0]!.outcome).toBe("rejected");

    const [rowB] = await t.db
      .select({ outcome: ballots.outcome })
      .from(ballots)
      .where(eq(ballots.id, bb.ballotId));
    expect(rowB!.outcome).toBeNull();

    // A reading B's ballot returns null and does not close B's ballot.
    const foreign = await findBallotDetails(app.db, boss, {
      ballotId: bb.ballotId,
      partnershipId: a.partnershipId,
      memberId: a.anaId,
      now: pastDeadline,
    });
    expect(foreign).toBeNull();
    const [stillOpenB] = await t.db
      .select({ outcome: ballots.outcome })
      .from(ballots)
      .where(eq(ballots.id, bb.ballotId));
    expect(stillOpenB!.outcome).toBeNull();

    // B reading B's own ballot closes it before responding.
    const detailB = await findBallotDetails(app.db, boss, {
      ballotId: bb.ballotId,
      partnershipId: b.partnershipId,
      memberId: b.anaId,
      now: pastDeadline,
    });
    expect(detailB).not.toBeNull();
    expect(detailB!.status).toBe("closed");
    expect(detailB!.outcome).toBe("rejected");
  });

  it("returns full frozen electorate and proposedEntry names even after archiving category", async () => {
    const s = await seed("Detalhe");
    const e = await s.addExpense("Cimento", 50000n);

    const opened = await openEntryBallot(app.db, boss, s.as(s.brunoId), {
      entryId: e.id,
      reason: "era 400 reais",
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amount: 40000n,
          occurredOn: "2027-01-12",
          accrualOn: "2027-01-12",
          fromMemberId: s.anaId,
          categoryId: s.categoryId,
          description: "Cimento corrigido",
        },
      },
    });
    await castVote(app.db, boss, s.as(s.anaId), {
      ballotId: opened.ballotId,
      vote: "yes",
    });

    // Archive the category after the ballot opened; details must still resolve its name.
    await archiveChoice(app.db, s.as(s.anaId), "category", s.categoryId);

    const details = await findBallotDetails(app.db, boss, {
      ballotId: opened.ballotId,
      partnershipId: s.partnershipId,
      memberId: s.doraId,
    });
    expect(details).not.toBeNull();
    expect(
      details!.electorate.map((v) => ({ name: v.member.name, vote: v.vote })),
    ).toEqual([
      { name: "Ana", vote: "yes" },
      { name: "Bruno", vote: null },
      { name: "Caio", vote: null },
    ]);
    expect(details!.proposedEntry).toEqual({
      type: "expense",
      amount: 40000n,
      occurredOn: "2027-01-12",
      accrualOn: "2027-01-12",
      fromMember: { id: s.anaId, name: "Ana" },
      fromAccount: null,
      toMember: null,
      toAccount: null,
      category: { id: s.categoryId, name: "Material" },
      description: "Cimento corrigido",
    });
  });

  it("persists closure when castVote or closeDueBallotForEntry sees a past-deadline ballot", async () => {
    const s = await seed("Prazo");
    const e1 = await s.addExpense("A");
    const e2 = await s.addExpense("B");

    const past = new Date(Date.now() - DAY_MS);
    const opened = new Date(past.getTime() - 7 * DAY_MS);
    const openExpired = async (entryId: string) => {
      const [row] = await t.db
        .insert(ballots)
        .values({
          partnershipId: s.partnershipId,
          kind: "entry",
          entryId,
          proposal: "archive",
          rule: "majority",
          openedBy: s.brunoId,
          reason: "motivo",
          openedAt: opened,
          closesAt: past,
        })
        .returning();
      await t.db.insert(ballotVoters).values([
        { ballotId: row!.id, memberId: s.anaId },
        { ballotId: row!.id, memberId: s.brunoId },
        { ballotId: row!.id, memberId: s.caioId },
      ]);
      return row!.id;
    };

    const b1Id = await openExpired(e1.id);
    const b2Id = await openExpired(e2.id);

    await expect(
      castVote(app.db, boss, s.as(s.anaId), { ballotId: b1Id, vote: "yes" }),
    ).rejects.toThrow(new VoteRefused("ballot-closed"));

    const [row1] = await t.db
      .select({ outcome: ballots.outcome })
      .from(ballots)
      .where(eq(ballots.id, b1Id));
    expect(row1!.outcome).toBe("rejected");

    await closeDueBallotForEntry(app.db, boss, {
      entryId: e2.id,
      partnershipId: s.partnershipId,
    });
    const [row2] = await t.db
      .select({ outcome: ballots.outcome })
      .from(ballots)
      .where(eq(ballots.id, b2Id));
    expect(row2!.outcome).toBe("rejected");
  });
});
