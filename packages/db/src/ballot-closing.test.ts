import { and, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { archiveChoice, createChoice } from "./accounts-categories.js";
import { listAudit } from "./audit.js";
import { closeBallotIfDue, closeDueBallots } from "./ballot-closing.js";
import { castVote, VoteRefused } from "./ballot-votes.js";
import { EntryBallotRefused, openEntryBallot } from "./entry-ballots.js";
import { findEntryDetails } from "./entry-details.js";
import { installJobQueue, queues, startJobQueue } from "./jobs.js";
import { lockPartnership } from "./partnership-lock.js";
import { createPartnership } from "./partnerships.js";
import { createProject } from "./projects.js";
import { ReversalRefused, reverseEntry } from "./reversals.js";
import {
  activities,
  auditLog,
  ballots,
  ballotVoters,
  entries,
  members,
  votes,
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

const DAY_MS = 86_400_000;

async function seed(
  options: {
    rule?: "majority" | "unanimity";
    members?: { name: string; role: "admin" | "partner" | "reader" }[];
    name?: string;
  } = {},
) {
  const memberSpecs = options.members ?? [
    { name: "Ana", role: "admin" },
    { name: "Bruno", role: "admin" },
    { name: "Caio", role: "partner" },
  ];
  const p = await createPartnership(app.db, {
    name: options.name ?? "Obra Teste",
    members: memberSpecs,
    entryBallotRule: options.rule ?? "unanimity",
    actorId: null,
  });
  const ids = p.members.map((m) => m.id);
  const voters = p.members.filter((m) => m.role !== "reader");
  const project = await createProject(app.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: voters.map((m) => ({ memberId: m.id, weight: 1 })),
    actorId: null,
  });
  const [anaId, brunoId, caioId, daviId] = ids;
  const as = (memberId: string) => ({ memberId, partnershipId: p.id });

  const [expense] = await t.db
    .insert(entries)
    .values({
      projectId: project.id,
      type: "expense",
      amount: 35000n,
      occurredOn: "2027-01-12",
      accrualOn: "2027-01-12",
      fromMemberId: anaId!,
      description: "Cimento",
      authorId: anaId!,
      source: "app",
    })
    .returning();

  return {
    partnershipId: p.id,
    projectId: project.id,
    ana: as(anaId!),
    bruno: as(brunoId!),
    caio: caioId ? as(caioId) : undefined,
    davi: daviId ? as(daviId) : undefined,
    expense: expense!,
  };
}

describe("closeBallotIfDue", () => {
  it("returns undefined for an unknown ballot id", async () => {
    const result = await closeBallotIfDue(
      app.db,
      boss,
      "019eb901-97b2-7552-98a5-d197ac67e340",
    );
    expect(result).toBeUndefined();
  });

  it("applies an approved archive ballot on the deciding vote, with audit and no entry push", async () => {
    const s = await seed({ rule: "unanimity" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "  Gasto pessoal  ",
      proposal: { kind: "archive" },
    });

    await castVote(app.db, boss, s.bruno, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.caio!, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    // Still open before Ana votes.
    const mid = await closeBallotIfDue(app.db, boss, opened.ballotId);
    expect(mid).toMatchObject({ state: "open", yes: 2, no: 0 });

    // Deciding vote closes and applies in the same transaction.
    await castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "yes",
    });

    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    expect(ballot!.outcome).toBe("approved");
    expect(ballot!.outcomeReason).toBeNull();
    expect(ballot!.closedAt).not.toBeNull();

    const reversals = await app.db
      .select()
      .from(entries)
      .where(eq(entries.reversalOf, s.expense.id));
    expect(reversals).toHaveLength(1);
    expect(reversals[0]).toMatchObject({
      amount: -35000n,
      authorId: s.ana.memberId,
      source: "ballot",
      createdByBallotId: opened.ballotId,
      reversalReason: "Gasto pessoal",
    });

    // Feed has the reversal, audit has ballot.open, ballot.vote x3, entry.reverse (actor null), ballot.close (actor null).
    const feed = await app.db
      .select()
      .from(activities)
      .where(eq(activities.entryId, reversals[0]!.id));
    expect(feed).toHaveLength(1);
    expect(feed[0]!.action).toBe("entry_reversed");

    const audits = await app.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.partnershipId, s.partnershipId));
    const ballotOpen = audits.find((a) => a.action === "ballot.open");
    const ballotVotes = audits.filter((a) => a.action === "ballot.vote");
    const ballotClose = audits.find((a) => a.action === "ballot.close");
    const entryReverse = audits.find(
      (a) => a.action === "entry.reverse" && a.entityId === reversals[0]!.id,
    );
    expect(ballotOpen?.actorId).toBe(s.bruno.memberId);
    expect(ballotOpen?.entityId).toBe(opened.ballotId);
    expect(ballotVotes).toHaveLength(3);
    expect(ballotVotes.every((v) => v.entityId === opened.ballotId)).toBe(true);
    expect(ballotClose?.actorId).toBeNull();
    expect(ballotClose?.entityId).toBe(opened.ballotId);
    expect(entryReverse?.actorId).toBeNull();

    // listAudit exposes the safe fields for ballot actions.
    const page = await listAudit(app.db, {
      partnershipId: s.partnershipId,
      limit: 50,
    });
    const listedClose = page.rows.find((r) => r.action === "ballot.close");
    expect(listedClose?.after).toStrictEqual({ outcome: "approved" });
    const listedOpen = page.rows.find((r) => r.action === "ballot.open");
    expect(listedOpen?.after).toStrictEqual({
      proposal: "archive",
      rule: "unanimity",
      reason: "Gasto pessoal",
    });

    // No entry-notification push job for ballot-created entries.
    const queued = await boss.fetch(queues.entryNotification, {
      batchSize: 10,
    });
    const forReversal = queued.filter(
      (j) => (j.data as { entryId?: string }).entryId === reversals[0]!.id,
    );
    expect(forReversal).toHaveLength(0);
  });

  it("applies an approved correction ballot, blocks reversing or contesting the corrected entry", async () => {
    const s = await seed({ rule: "unanimity" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Valor era 250",
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amount: 25000n,
          occurredOn: "2027-01-12",
          accrualOn: "2027-01-12",
          fromMemberId: s.ana.memberId,
          description: "Cimento corrigido",
        },
      },
    });

    await castVote(app.db, boss, s.bruno, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.caio!, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "yes",
    });

    const created = await app.db
      .select()
      .from(entries)
      .where(eq(entries.createdByBallotId, opened.ballotId));
    expect(created).toHaveLength(2);
    const corrected = created.find((e) => e.reversalOf === null)!;
    expect(corrected).toMatchObject({
      amount: 25000n,
      authorId: s.ana.memberId,
      source: "ballot",
      description: "Cimento corrigido",
    });

    // Author cannot reverse the corrected entry (and UI details says canReverse: false).
    const details = await findEntryDetails(app.db, {
      partnershipId: s.partnershipId,
      memberId: s.ana.memberId,
      entryId: corrected.id,
    });
    expect(details?.canReverse).toBe(false);

    await expect(
      reverseEntry(app.db, boss, s.ana, {
        entryId: corrected.id,
        reason: "Tentativa",
      }),
    ).rejects.toThrowError(
      expect.objectContaining({
        name: ReversalRefused.name,
        reason: "corrected-by-ballot",
      }),
    );

    // Contesting the corrected entry is also refused.
    await expect(
      openEntryBallot(app.db, boss, s.bruno, {
        entryId: corrected.id,
        reason: "Discordo de novo",
        proposal: { kind: "archive" },
      }),
    ).rejects.toThrowError(
      expect.objectContaining({
        name: EntryBallotRefused.name,
        reason: "corrected-by-ballot",
      }),
    );
  });

  it("rejects immediately on the first no under unanimity", async () => {
    const s = await seed({ rule: "unanimity" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Dúvida",
      proposal: { kind: "archive" },
    });

    await castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "no",
    });

    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    expect(ballot!.outcome).toBe("rejected");
    expect(ballot!.closedAt).not.toBeNull();

    // No reversal was recorded.
    const reversals = await app.db
      .select()
      .from(entries)
      .where(eq(entries.reversalOf, s.expense.id));
    expect(reversals).toHaveLength(0);
  });

  it("rejects a tied ballot and abstentions at the deadline", async () => {
    // 2 voters under majority: 1 yes + 1 no = tied -> rejected immediately.
    const tied = await seed({
      rule: "majority",
      members: [
        { name: "Ana", role: "admin" },
        { name: "Bruno", role: "admin" },
      ],
    });
    const b1 = await openEntryBallot(app.db, boss, tied.bruno, {
      entryId: tied.expense.id,
      reason: "Empate",
      proposal: { kind: "archive" },
    });
    await castVote(app.db, boss, tied.bruno, {
      ballotId: b1.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, tied.ana, {
      ballotId: b1.ballotId,
      vote: "no",
    });
    const [row1] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, b1.ballotId));
    expect(row1!.outcome).toBe("rejected");

    // 3 voters under majority: only 1 yes, 2 abstain -> rejected at deadline.
    const abstain = await seed({ rule: "majority" });
    const b2 = await openEntryBallot(app.db, boss, abstain.bruno, {
      entryId: abstain.expense.id,
      reason: "Abstenção",
      proposal: { kind: "archive" },
    });
    await castVote(app.db, boss, abstain.bruno, {
      ballotId: b2.ballotId,
      vote: "yes",
    });
    const closed = await closeBallotIfDue(app.db, boss, b2.ballotId, {
      now: new Date(b2.closesAt.getTime() + 1000),
    });
    expect(closed).toMatchObject({
      state: "closed",
      outcome: "rejected",
      alreadyClosed: false,
    });
    if (closed?.state === "closed") {
      expect(closed.closedAt.getTime()).toBe(b2.closesAt.getTime());
    }
  });

  it("closes an open ballot as moot when the author reverses the entry", async () => {
    const s = await seed({ rule: "unanimity" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Lançou duplicado",
      proposal: { kind: "archive" },
    });

    await reverseEntry(app.db, boss, s.ana, {
      entryId: s.expense.id,
      reason: "Eu mesma desfiz",
    });

    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    expect(ballot!.outcome).toBe("moot");
    expect(ballot!.closedAt).not.toBeNull();

    // Voting afterwards is refused.
    await expect(
      castVote(app.db, boss, s.bruno, {
        ballotId: opened.ballotId,
        vote: "yes",
      }),
    ).rejects.toThrowError(
      expect.objectContaining({
        name: VoteRefused.name,
        reason: "ballot-closed",
      }),
    );
  });

  it("closes as no-effect when applying would overdraw an account, and allows reopening", async () => {
    const s = await seed({ rule: "unanimity" });
    const account = await createChoice(app.db, s.ana, "account", "Conta Obra");
    // Ana contributes R$ 500 to the account.
    const [contrib] = await t.db
      .insert(entries)
      .values({
        projectId: s.projectId,
        type: "contribution",
        amount: 50000n,
        occurredOn: "2027-01-12",
        accrualOn: "2027-01-12",
        fromMemberId: s.ana.memberId,
        toAccountId: account.id,
        authorId: s.ana.memberId,
        source: "app",
      })
      .returning();

    // Ballot to archive the contribution (valid at opening: balance is 500 -> 0).
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: contrib!.id,
      reason: "Aporte errado",
      proposal: { kind: "archive" },
    });

    // Meanwhile, R$ 200 is spent from the account (balance becomes 300; reversing 500 would make it -200).
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "expense",
      amount: 20000n,
      occurredOn: "2027-01-13",
      accrualOn: "2027-01-13",
      fromAccountId: account.id,
      authorId: s.ana.memberId,
      source: "app",
    });

    await castVote(app.db, boss, s.bruno, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.caio!, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "yes",
    });

    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    expect(ballot!.outcome).toBe("no-effect");
    expect(ballot!.outcomeReason).toBe("account-overdrawn");

    // No reversal recorded.
    const reversals = await app.db
      .select()
      .from(entries)
      .where(eq(entries.reversalOf, contrib!.id));
    expect(reversals).toHaveLength(0);

    // After restoring balance, a new ballot on the same entry is allowed.
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "contribution",
      amount: 50000n,
      occurredOn: "2027-01-14",
      accrualOn: "2027-01-14",
      fromMemberId: s.bruno.memberId,
      toAccountId: account.id,
      authorId: s.bruno.memberId,
      source: "app",
    });
    const reopened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: contrib!.id,
      reason: "Agora tem saldo",
      proposal: { kind: "archive" },
    });
    expect(reopened.ballotId).not.toBe(opened.ballotId);
  });

  it("closes as no-effect when an involved account was archived while the ballot was open", async () => {
    const s = await seed({ rule: "unanimity" });
    const account = await createChoice(app.db, s.ana, "account", "Caixa");
    const [contrib] = await t.db
      .insert(entries)
      .values({
        projectId: s.projectId,
        type: "contribution",
        amount: 10000n,
        occurredOn: "2027-01-12",
        accrualOn: "2027-01-12",
        fromMemberId: s.ana.memberId,
        toAccountId: account.id,
        authorId: s.ana.memberId,
        source: "app",
      })
      .returning();

    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: contrib!.id,
      reason: "Estornar aporte",
      proposal: { kind: "archive" },
    });

    // Spend the account down to zero so it can be archived.
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "expense",
      amount: 10000n,
      occurredOn: "2027-01-13",
      accrualOn: "2027-01-13",
      fromAccountId: account.id,
      description: "Zerar conta",
      authorId: s.ana.memberId,
      source: "app",
    });

    await archiveChoice(app.db, s.ana, "account", account.id);

    await castVote(app.db, boss, s.bruno, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.caio!, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "yes",
    });

    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    expect(ballot!.outcome).toBe("no-effect");
    expect(ballot!.outcomeReason).toBe("account-archived");
  });

  it("keeps the frozen electorate when a member's role changes after opening", async () => {
    const s = await seed({ rule: "unanimity" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Testar papel congelado",
      proposal: { kind: "archive" },
    });

    // Caio becomes a reader after the ballot opened (role change doesn't alter the frozen electorate).
    await t.db
      .update(members)
      .set({ role: "reader" })
      .where(eq(members.id, s.caio!.memberId));

    await castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.bruno, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    // Still open because Caio is in the frozen electorate.
    expect(await closeBallotIfDue(app.db, boss, opened.ballotId)).toMatchObject(
      { state: "open", yes: 2, no: 0 },
    );

    // Caio can still cast the deciding vote.
    await castVote(app.db, boss, s.caio!, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    expect(ballot!.outcome).toBe("approved");
  });

  it("is idempotent on repeated and concurrent closeBallotIfDue calls", async () => {
    const s = await seed({ rule: "majority" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Concorrência",
      proposal: { kind: "archive" },
    });
    const afterDeadline = new Date(opened.closesAt.getTime() + DAY_MS);

    let releaseLock!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let lockAcquired!: () => void;
    const ready = new Promise<void>((resolve) => {
      lockAcquired = resolve;
    });

    const holder = app.db.transaction(async (tx) => {
      await lockPartnership(tx, s.partnershipId);
      lockAcquired();
      await lockHeld;
    });
    await ready;

    const first = closeBallotIfDue(app.db, boss, opened.ballotId, {
      now: afterDeadline,
    });
    const second = closeBallotIfDue(app.db, boss, opened.ballotId, {
      now: afterDeadline,
    });
    await waitForALockWait(t);
    releaseLock();

    const [r1, r2] = await Promise.all([first, second, holder]);
    expect(r1?.state).toBe("closed");
    expect(r2?.state).toBe("closed");
    if (r1?.state === "closed" && r2?.state === "closed") {
      expect(r1.outcome).toBe("rejected");
      expect(r2.outcome).toBe("rejected");
      expect([r1.alreadyClosed, r2.alreadyClosed].sort()).toStrictEqual([
        false,
        true,
      ]);
    }

    // Calling again after closed is also a no-op with a single ballot.close audit row.
    const r3 = await closeBallotIfDue(app.db, boss, opened.ballotId, {
      now: afterDeadline,
    });
    expect(r3).toMatchObject({
      state: "closed",
      outcome: "rejected",
      alreadyClosed: true,
    });

    const closeAudits = await app.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityId, opened.ballotId),
          eq(auditLog.action, "ballot.close"),
        ),
      );
    expect(closeAudits).toHaveLength(1);
  });

  it("closes an expired ballot as rejected before applying the author's reversal", async () => {
    const s = await seed({ rule: "unanimity" });
    const pastOpen = new Date(Date.now() - 8 * DAY_MS);
    const pastClose = new Date(Date.now() - DAY_MS);
    const [expired] = await t.db
      .insert(ballots)
      .values({
        partnershipId: s.partnershipId,
        kind: "entry",
        entryId: s.expense.id,
        proposal: "archive",
        rule: "unanimity",
        openedBy: s.bruno.memberId,
        reason: "Expirada",
        openedAt: pastOpen,
        closesAt: pastClose,
      })
      .returning();
    await t.db.insert(ballotVoters).values(
      [s.ana, s.bruno, s.caio!].map((m) => ({
        ballotId: expired!.id,
        memberId: m.memberId,
      })),
    );

    await reverseEntry(app.db, boss, s.ana, {
      entryId: s.expense.id,
      reason: "Desfazer depois do prazo",
    });

    // Because the deadline already passed, the ballot closed as rejected (not moot).
    const [closed] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, expired!.id));
    expect(closed!.outcome).toBe("rejected");
    expect(closed!.closedAt?.getTime()).toBe(pastClose.getTime());
  });

  it("approves early under majority and applies a full correction even if its category was archived", async () => {
    const s = await seed({ rule: "majority" });
    const account = await createChoice(app.db, s.ana, "account", "Banco Obra");
    const category = await createChoice(app.db, s.ana, "category", "Ferragem");
    // Fund the account so the corrected expense from the account applies.
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "contribution",
      amount: 50000n,
      occurredOn: "2027-01-10",
      accrualOn: "2027-01-10",
      fromMemberId: s.ana.memberId,
      toAccountId: account.id,
      authorId: s.ana.memberId,
      source: "app",
    });

    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Saiu da conta da obra",
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amount: 12500n,
          occurredOn: "2027-01-13",
          accrualOn: "2027-02-01",
          fromAccountId: account.id,
          categoryId: category.id,
          description: "Vergalhão",
        },
      },
    });

    // Archiving a category while the ballot is open does not block applying it.
    await archiveChoice(app.db, s.ana, "category", category.id);

    // 2 of 3 yes votes decide majority immediately without Caio's vote.
    await castVote(app.db, boss, s.bruno, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "yes",
    });

    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    expect(ballot!.outcome).toBe("approved");

    const corrected = (
      await app.db
        .select()
        .from(entries)
        .where(eq(entries.createdByBallotId, opened.ballotId))
    ).find((e) => e.reversalOf === null);
    expect(corrected).toMatchObject({
      type: "expense",
      amount: 12500n,
      occurredOn: "2027-01-13",
      accrualOn: "2027-02-01",
      fromMemberId: null,
      fromAccountId: account.id,
      categoryId: category.id,
      description: "Vergalhão",
      source: "ballot",
    });
  });

  it("closes a correction ballot as no-effect on overdrawn or archived account and exposes vote and outcomeReason in listAudit", async () => {
    const s = await seed({ rule: "majority" });
    const account = await createChoice(app.db, s.ana, "account", "Caixa");
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "contribution",
      amount: 20000n,
      occurredOn: "2027-01-10",
      accrualOn: "2027-01-10",
      fromMemberId: s.ana.memberId,
      toAccountId: account.id,
      authorId: s.ana.memberId,
      source: "app",
    });

    const overdrawn = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Valor maior na conta",
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amount: 15000n,
          occurredOn: "2027-01-12",
          accrualOn: "2027-01-12",
          fromAccountId: account.id,
          description: "Cimento na conta",
        },
      },
    });
    // Spend R$ 100 from the account so the R$ 150 correction would overdraw it.
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "expense",
      amount: 10000n,
      occurredOn: "2027-01-11",
      accrualOn: "2027-01-11",
      fromAccountId: account.id,
      description: "Frete",
      authorId: s.ana.memberId,
      source: "app",
    });
    await castVote(app.db, boss, s.bruno, {
      ballotId: overdrawn.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.ana, {
      ballotId: overdrawn.ballotId,
      vote: "yes",
    });

    const [overdrawnRow] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, overdrawn.ballotId));
    expect(overdrawnRow!.outcome).toBe("no-effect");
    expect(overdrawnRow!.outcomeReason).toBe("account-overdrawn");

    // Reopen a correction targeting the same account, then zero and archive it.
    const archived = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Usar conta que será arquivada",
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amount: 5000n,
          occurredOn: "2027-01-12",
          accrualOn: "2027-01-12",
          fromAccountId: account.id,
          description: "Cal",
        },
      },
    });
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "expense",
      amount: 10000n,
      occurredOn: "2027-01-11",
      accrualOn: "2027-01-11",
      fromAccountId: account.id,
      description: "Zerar caixa",
      authorId: s.ana.memberId,
      source: "app",
    });
    await archiveChoice(app.db, s.ana, "account", account.id);
    await castVote(app.db, boss, s.bruno, {
      ballotId: archived.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.ana, {
      ballotId: archived.ballotId,
      vote: "yes",
    });

    const [archivedRow] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, archived.ballotId));
    expect(archivedRow!.outcome).toBe("no-effect");
    expect(archivedRow!.outcomeReason).toBe("account-archived");

    const page = await listAudit(app.db, {
      partnershipId: s.partnershipId,
      limit: 50,
    });
    expect(page.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "ballot.vote",
          after: { approve: true },
        }),
        expect.objectContaining({
          action: "ballot.close",
          after: { outcome: "no-effect", outcomeReason: "account-overdrawn" },
        }),
        expect.objectContaining({
          action: "ballot.close",
          after: { outcome: "no-effect", outcomeReason: "account-archived" },
        }),
      ]),
    );
  });

  it("commits closing of a due ballot even when the author's reversal subsequently fails", async () => {
    const s = await seed({ rule: "unanimity" });
    const pastOpen = new Date(Date.now() - 8 * DAY_MS);
    const pastVote = new Date(Date.now() - 7 * DAY_MS);
    const pastClose = new Date(Date.now() - DAY_MS);

    // Case A: ballot already has unanimous yes votes (approved) -> author's
    // reversal fails with already-reversed, yet the ballot stays approved.
    const [approvedBallot] = await t.db
      .insert(ballots)
      .values({
        partnershipId: s.partnershipId,
        kind: "entry",
        entryId: s.expense.id,
        proposal: "archive",
        rule: "unanimity",
        openedBy: s.bruno.memberId,
        reason: "Unânime pendente de fechamento",
        openedAt: pastOpen,
        closesAt: pastClose,
      })
      .returning();
    await t.db.insert(ballotVoters).values(
      [s.ana, s.bruno, s.caio!].map((m) => ({
        ballotId: approvedBallot!.id,
        memberId: m.memberId,
      })),
    );
    await t.db.insert(votes).values(
      [s.ana, s.bruno, s.caio!].map((m) => ({
        ballotId: approvedBallot!.id,
        memberId: m.memberId,
        approve: true,
        castAt: pastVote,
      })),
    );

    await expect(
      reverseEntry(app.db, boss, s.ana, {
        entryId: s.expense.id,
        reason: "Autor tentando estornar depois",
      }),
    ).rejects.toThrow(new ReversalRefused("already-reversed"));

    const [afterApproved] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, approvedBallot!.id));
    expect(afterApproved!.outcome).toBe("approved");
    const ballotReversals = await app.db
      .select()
      .from(entries)
      .where(eq(entries.reversalOf, s.expense.id));
    expect(ballotReversals).toHaveLength(1);
    expect(ballotReversals[0]!.source).toBe("ballot");

    // Case B: expired ballot (rejected) on an entry whose account is now
    // archived -> author's reversal fails with account-archived, yet the
    // expired ballot stays closed as rejected.
    const account = await createChoice(app.db, s.ana, "account", "Conta Velha");
    const [contrib] = await t.db
      .insert(entries)
      .values({
        projectId: s.projectId,
        type: "contribution",
        amount: 5000n,
        occurredOn: "2027-01-10",
        accrualOn: "2027-01-10",
        fromMemberId: s.ana.memberId,
        toAccountId: account.id,
        authorId: s.ana.memberId,
        source: "app",
      })
      .returning();
    await t.db.insert(entries).values({
      projectId: s.projectId,
      type: "expense",
      amount: 5000n,
      occurredOn: "2027-01-11",
      accrualOn: "2027-01-11",
      fromAccountId: account.id,
      description: "Zerar conta velha",
      authorId: s.ana.memberId,
      source: "app",
    });
    await archiveChoice(app.db, s.ana, "account", account.id);

    const [expiredBallot] = await t.db
      .insert(ballots)
      .values({
        partnershipId: s.partnershipId,
        kind: "entry",
        entryId: contrib!.id,
        proposal: "archive",
        rule: "unanimity",
        openedBy: s.bruno.memberId,
        reason: "Vencida sem votos",
        openedAt: pastOpen,
        closesAt: pastClose,
      })
      .returning();
    await t.db.insert(ballotVoters).values(
      [s.ana, s.bruno, s.caio!].map((m) => ({
        ballotId: expiredBallot!.id,
        memberId: m.memberId,
      })),
    );

    await expect(
      reverseEntry(app.db, boss, s.ana, {
        entryId: contrib!.id,
        reason: "Estorno com conta arquivada",
      }),
    ).rejects.toThrow(new ReversalRefused("account-archived"));

    const [afterExpired] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, expiredBallot!.id));
    expect(afterExpired!.outcome).toBe("rejected");
  });

  it("serializes a concurrent author reversal and deciding vote cleanly", async () => {
    const s = await seed({ rule: "unanimity" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Corrida voto vs estorno",
      proposal: { kind: "archive" },
    });
    await castVote(app.db, boss, s.bruno, {
      ballotId: opened.ballotId,
      vote: "yes",
    });
    await castVote(app.db, boss, s.caio!, {
      ballotId: opened.ballotId,
      vote: "yes",
    });

    let releaseLock!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let lockAcquired!: () => void;
    const ready = new Promise<void>((resolve) => {
      lockAcquired = resolve;
    });
    const holder = app.db.transaction(async (tx) => {
      await lockPartnership(tx, s.partnershipId);
      lockAcquired();
      await lockHeld;
    });
    await ready;

    const voteAttempt = castVote(app.db, boss, s.ana, {
      ballotId: opened.ballotId,
      vote: "yes",
    }).then(
      () => "voted" as const,
      (e: unknown) => e,
    );
    const reverseAttempt = reverseEntry(app.db, boss, s.ana, {
      entryId: s.expense.id,
      reason: "Desfazer em paralelo",
    }).then(
      () => "reversed" as const,
      (e: unknown) => e,
    );
    await waitForALockWait(t);
    releaseLock();

    const [voteResult, reverseResult] = await Promise.all([
      voteAttempt,
      reverseAttempt,
      holder,
    ]);

    const [ballot] = await app.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, opened.ballotId));
    const reversals = await app.db
      .select()
      .from(entries)
      .where(eq(entries.reversalOf, s.expense.id));
    expect(reversals).toHaveLength(1);

    if (voteResult === "voted") {
      expect(ballot!.outcome).toBe("approved");
      expect(reversals[0]!.source).toBe("ballot");
      expect(reverseResult).toEqual(new ReversalRefused("already-reversed"));
    } else {
      expect(reverseResult).toBe("reversed");
      expect(ballot!.outcome).toBe("moot");
      expect(reversals[0]!.source).toBe("app");
      expect(voteResult).toEqual(new VoteRefused("ballot-closed"));
    }

    const { rows: closedJobs } = await t.db.$client.query<{ n: string }>(
      `SELECT count(*) AS n FROM pgboss.job
        WHERE name = $1 AND data->>'ballotId' = $2`,
      [queues.ballotClosedNotification, opened.ballotId],
    );
    expect(Number(closedJobs[0]!.n)).toBe(1);
  });
});

describe("closeBallotIfDue notifications and closeDueBallots", () => {
  it("returns closesAt while the ballot is open and queues no closed notification", async () => {
    const s = await seed({ rule: "majority" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Ainda aberta",
      proposal: { kind: "archive" },
    });

    const result = await closeBallotIfDue(app.db, boss, opened.ballotId, {
      now: new Date(opened.closesAt.getTime() - 1_000),
    });
    expect(result).toEqual({
      state: "open",
      yes: 0,
      no: 0,
      closesAt: opened.closesAt,
    });

    const { rows } = await t.db.$client.query<{ n: string }>(
      `SELECT count(*) AS n FROM pgboss.job
        WHERE name = $1 AND data->>'ballotId' = $2`,
      [queues.ballotClosedNotification, opened.ballotId],
    );
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it("queues exactly one closed notification even when closeBallotIfDue runs repeatedly", async () => {
    const s = await seed({ rule: "majority" });
    const opened = await openEntryBallot(app.db, boss, s.bruno, {
      entryId: s.expense.id,
      reason: "Prazo vencido",
      proposal: { kind: "archive" },
    });
    const afterDeadline = new Date(opened.closesAt.getTime() + 1_000);

    const first = await closeBallotIfDue(app.db, boss, opened.ballotId, {
      now: afterDeadline,
    });
    const second = await closeBallotIfDue(app.db, boss, opened.ballotId, {
      now: afterDeadline,
    });

    expect(first).toMatchObject({
      state: "closed",
      outcome: "rejected",
      alreadyClosed: false,
    });
    expect(second).toMatchObject({
      state: "closed",
      outcome: "rejected",
      alreadyClosed: true,
    });

    const { rows } = await t.db.$client.query<{ n: string }>(
      `SELECT count(*) AS n FROM pgboss.job
        WHERE name = $1 AND data->>'ballotId' = $2`,
      [queues.ballotClosedNotification, opened.ballotId],
    );
    expect(Number(rows[0]!.n)).toBe(1);
  });

  it("closeDueBallots closes only open ballots past their deadline", async () => {
    const dueSeed = await seed({ rule: "majority", name: "Obra Vencida" });
    const openSeed = await seed({ rule: "majority", name: "Obra Aberta" });
    const now = new Date();
    const past = new Date(now.getTime() - 60_000);
    const [dueBallot] = await t.db
      .insert(ballots)
      .values({
        partnershipId: dueSeed.partnershipId,
        kind: "entry",
        entryId: dueSeed.expense.id,
        proposal: "archive",
        rule: "majority",
        openedBy: dueSeed.bruno.memberId,
        reason: "Vencida",
        openedAt: new Date(past.getTime() - 7 * DAY_MS),
        closesAt: past,
      })
      .returning({ id: ballots.id });
    await t.db.insert(ballotVoters).values([
      { ballotId: dueBallot!.id, memberId: dueSeed.ana.memberId },
      { ballotId: dueBallot!.id, memberId: dueSeed.bruno.memberId },
      { ballotId: dueBallot!.id, memberId: dueSeed.caio!.memberId },
    ]);
    const openBallot = await openEntryBallot(app.db, boss, openSeed.bruno, {
      entryId: openSeed.expense.id,
      reason: "No prazo",
      proposal: { kind: "archive" },
    });

    const closed = await closeDueBallots(app.db, boss, { now });
    expect(closed).toBeGreaterThanOrEqual(1);

    const [dueRow] = await app.db
      .select({ outcome: ballots.outcome })
      .from(ballots)
      .where(eq(ballots.id, dueBallot!.id));
    const [openRow] = await app.db
      .select({ outcome: ballots.outcome })
      .from(ballots)
      .where(eq(ballots.id, openBallot.ballotId));
    expect(dueRow!.outcome).toBe("rejected");
    expect(openRow!.outcome).toBeNull();
  });
});
