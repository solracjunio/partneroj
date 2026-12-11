import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { BallotDetails, BallotsResponse } from "@partneroj/contracts";
import {
  addCategories,
  ballots,
  ballotVoters,
  categories,
  createChoice,
  createInvite,
  createPartnership,
  createProject,
  installJobQueue,
  members,
  type PgBoss,
  startJobQueue,
} from "@partneroj/db";
import {
  type AppConnection,
  connectAsApp,
  startTestDatabase,
  type TestDatabase,
} from "@partneroj/db/testing";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../app.module.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { RECEIPT_STORAGE } from "../receipts/storage.js";

type App = Parameters<typeof request>[0];

let t: TestDatabase;
let conn: AppConnection;
let boss: PgBoss;
let app: INestApplication<App>;

beforeAll(async () => {
  t = await startTestDatabase();
  await installJobQueue(t.connectionString);
  conn = await connectAsApp(t);
  boss = await startJobQueue(conn.connectionString, { sendOnly: true });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .overrideProvider(DATABASE)
    .useValue(conn.db)
    .overrideProvider(JOB_QUEUE)
    .useValue(boss)
    .overrideProvider(RECEIPT_STORAGE)
    .useValue({})
    .compile();
  app = moduleRef.createNestApplication();
  await app.init();
});

afterAll(async () => {
  await app?.close();
  await t?.stop();
});

const http = () => request(app.getHttpServer());

function cookieOf(setCookie: unknown): string {
  const [first] = setCookie as string[];
  return first!.split(";")[0]!;
}

async function signIn(memberId: string): Promise<string> {
  const { token } = await createInvite(conn.db, { memberId, createdBy: null });
  const response = await http()
    .post(`/auth/invites/${token}/accept`)
    .expect(204);
  return cookieOf(response.headers["set-cookie"]);
}

async function seed(name = "Obra Votação") {
  const p = await createPartnership(conn.db, {
    name,
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
      { name: "Ana", role: "partner" },
      { name: "Leo", role: "reader" },
    ],
    entryBallotRule: "majority",
    actorId: null,
  });
  const [joao, maria, ana, leo] = p.members.map((m) => m.id) as [
    string,
    string,
    string,
    string,
  ];
  const project = await createProject(conn.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [
      { memberId: joao, weight: 1 },
      { memberId: maria, weight: 1 },
      { memberId: ana, weight: 1 },
    ],
    actorId: null,
  });
  await addCategories(conn.db, {
    partnershipId: p.id,
    names: ["Material"],
    actorId: null,
  });
  const [cat] = await conn.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.partnershipId, p.id));
  const account = await createChoice(
    conn.db,
    { memberId: joao, partnershipId: p.id },
    "account",
    "Caixa",
  );
  const joaoCookie = await signIn(joao);
  const mariaCookie = await signIn(maria);
  const leoCookie = await signIn(leo);

  const recordExpense = async (description: string, amountCents = "25000") => {
    const res = await http()
      .post("/entries/expenses")
      .set("Cookie", joaoCookie)
      .send({
        projectId: project.id,
        amountCents,
        categoryId: cat!.id,
        occurredOn: "2027-01-12",
        description,
      })
      .expect(201);
    return (res.body as { id: string }).id;
  };

  return {
    partnershipId: p.id,
    joao,
    maria,
    ana,
    leo,
    projectId: project.id,
    categoryId: cat!.id,
    accountId: account.id,
    joaoCookie,
    mariaCookie,
    leoCookie,
    recordExpense,
  };
}

describe("ballots API", () => {
  it("opens, lists, inspects, and votes on an entry ballot until approval applies it", async () => {
    const s = await seed("Fluxo Completo");
    const entryId = await s.recordExpense("Cimento");

    const opened = await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.mariaCookie)
      .send({
        reason: "Valor era 200 reais",
        proposal: {
          kind: "correct",
          entry: {
            type: "expense",
            amountCents: "20000",
            occurredOn: "2027-01-12",
            from: { memberId: s.joao },
            categoryId: s.categoryId,
            description: "Cimento corrigido",
          },
        },
      })
      .expect(201);

    const { id: ballotId, closesAt } = opened.body as {
      id: string;
      closesAt: string;
    };
    expect(ballotId).toBeTruthy();
    expect(Date.parse(closesAt)).toBeGreaterThan(Date.now());

    // List (reader can read too, with Cache-Control: no-store).
    const listed = await http()
      .get("/ballots?status=open")
      .set("Cookie", s.leoCookie)
      .expect(200)
      .expect("Cache-Control", "no-store");
    const listedBody = listed.body as BallotsResponse;
    expect(listedBody.items).toHaveLength(1);
    expect(listedBody.items[0]).toMatchObject({
      id: ballotId,
      entryId,
      proposal: "correct",
      status: "open",
      outcome: null,
      canVote: false,
      tally: { yes: 0, no: 0, electorate: 3 },
    });

    // Detail before voting.
    const detail1 = await http()
      .get(`/ballots/${ballotId}`)
      .set("Cookie", s.mariaCookie)
      .expect(200)
      .expect("Cache-Control", "no-store");
    expect(detail1.body).toMatchObject({
      id: ballotId,
      canVote: true,
      proposedEntry: {
        type: "expense",
        amountCents: "20000",
        fromMember: { id: s.joao, name: "João" },
        category: { id: s.categoryId, name: "Material" },
      },
    });
    expect((detail1.body as BallotDetails).electorate).toHaveLength(3);

    // Vote 1 (Maria): stays open (1/3 under majority).
    await http()
      .post(`/ballots/${ballotId}/votes`)
      .set("Cookie", s.mariaCookie)
      .send({ vote: "yes" })
      .expect(204);

    // Duplicate vote is 409.
    await http()
      .post(`/ballots/${ballotId}/votes`)
      .set("Cookie", s.mariaCookie)
      .send({ vote: "no" })
      .expect(409);

    // Reader cannot vote (403).
    await http()
      .post(`/ballots/${ballotId}/votes`)
      .set("Cookie", s.leoCookie)
      .send({ vote: "yes" })
      .expect(403);

    // Vote 2 (João): decides majority -> closes as approved and applies reversal + correction!
    await http()
      .post(`/ballots/${ballotId}/votes`)
      .set("Cookie", s.joaoCookie)
      .send({ vote: "yes" })
      .expect(204);

    const detail2 = await http()
      .get(`/ballots/${ballotId}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(detail2.body).toMatchObject({
      status: "closed",
      outcome: "approved",
      tally: { yes: 2, no: 0, electorate: 3 },
      myVote: "yes",
      canVote: false,
    });

    // Original entry is now reversed.
    const entryRes = await http()
      .get(`/entries/${entryId}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect((entryRes.body as { status: string }).status).toBe("reversed");
  });

  it("maps validation, permission, conflict, and unprocessable errors properly", async () => {
    const s = await seed("Erros");
    const entryId = await s.recordExpense("Areia");

    // Bad UUID -> 404.
    await http()
      .post("/entries/not-a-uuid/ballots")
      .set("Cookie", s.joaoCookie)
      .send({ reason: "x", proposal: { kind: "archive" } })
      .expect(404);
    await http()
      .get("/ballots/not-a-uuid")
      .set("Cookie", s.joaoCookie)
      .expect(404);
    await http()
      .post("/ballots/not-a-uuid/votes")
      .set("Cookie", s.joaoCookie)
      .send({ vote: "yes" })
      .expect(404);

    // Bad body (mismatched sides for expense) -> 400.
    await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.joaoCookie)
      .send({
        reason: "x",
        proposal: {
          kind: "correct",
          entry: {
            type: "expense",
            amountCents: "1000",
            occurredOn: "2027-01-12",
            from: { memberId: s.joao, accountId: s.accountId },
            categoryId: s.categoryId,
          },
        },
      })
      .expect(400);

    // Reader cannot open a ballot -> 403.
    await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.leoCookie)
      .send({ reason: "não concordo", proposal: { kind: "archive" } })
      .expect(403);

    // Unknown member in proposal -> 422 (member-without-weight).
    await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.joaoCookie)
      .send({
        reason: "corrigir pagador",
        proposal: {
          kind: "correct",
          entry: {
            type: "expense",
            amountCents: "1000",
            occurredOn: "2027-01-12",
            from: { memberId: s.leo },
            categoryId: s.categoryId,
          },
        },
      })
      .expect(422);

    // Open once -> 201; open again -> 409 (ballot-open).
    await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.joaoCookie)
      .send({ reason: "duplicado", proposal: { kind: "archive" } })
      .expect(201);
    await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.mariaCookie)
      .send({ reason: "outra", proposal: { kind: "archive" } })
      .expect(409);
  });

  it("closes an expired ballot when the entry is read, so no link or Discordo is offered", async () => {
    const s = await seed("Vencida no Lançamento");
    const entryId = await s.recordExpense("Item 1");
    const past = new Date(Date.now() - 86_400_000);
    const [row] = await t.db
      .insert(ballots)
      .values({
        partnershipId: s.partnershipId,
        kind: "entry",
        entryId,
        proposal: "archive",
        rule: "majority",
        openedBy: s.maria,
        reason: "vencida",
        openedAt: new Date(past.getTime() - 7 * 86_400_000),
        closesAt: past,
      })
      .returning();
    await t.db.insert(ballotVoters).values([
      { ballotId: row!.id, memberId: s.joao },
      { ballotId: row!.id, memberId: s.maria },
    ]);

    const entry = await http()
      .get(`/entries/${entryId}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(entry.body).toMatchObject({ openBallotId: null, canContest: false });
    const ballot = await http()
      .get(`/ballots/${row!.id}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(ballot.body).toMatchObject({
      status: "closed",
      outcome: "rejected",
    });
  });

  it("closes an expired ballot on GET /ballots and GET /ballots/:ballotId with worker stopped", async () => {
    const s = await seed("Vencida na Leitura");
    const e1 = await s.recordExpense("Item 1");
    const e2 = await s.recordExpense("Item 2");

    const past = new Date(Date.now() - 86_400_000);
    const openedAt = new Date(past.getTime() - 7 * 86_400_000);
    const insertExpired = async (entryId: string) => {
      const [row] = await t.db
        .insert(ballots)
        .values({
          partnershipId: s.partnershipId,
          kind: "entry",
          entryId,
          proposal: "archive",
          rule: "majority",
          openedBy: s.maria,
          reason: "vencida",
          openedAt,
          closesAt: past,
        })
        .returning();
      await t.db.insert(ballotVoters).values([
        { ballotId: row!.id, memberId: s.joao },
        { ballotId: row!.id, memberId: s.maria },
        { ballotId: row!.id, memberId: s.ana },
      ]);
      return row!.id;
    };

    const b1Id = await insertExpired(e1);
    const b2Id = await insertExpired(e2);

    // Detail read closes b1 before responding.
    const detail = await http()
      .get(`/ballots/${b1Id}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(detail.body).toMatchObject({
      id: b1Id,
      status: "closed",
      outcome: "rejected",
      canVote: false,
    });

    // List read closes b2 before responding.
    const listed = await http()
      .get("/ballots?status=closed")
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect((listed.body as BallotsResponse).items.map((i) => i.id)).toContain(
      b2Id,
    );

    // Voting on an expired ballot returns 409 and persists closure.
    const e3 = await s.recordExpense("Item 3");
    const b3Id = await insertExpired(e3);
    await http()
      .post(`/ballots/${b3Id}/votes`)
      .set("Cookie", s.joaoCookie)
      .send({ vote: "yes" })
      .expect(409);
    const b3Detail = await http()
      .get(`/ballots/${b3Id}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(b3Detail.body).toMatchObject({
      status: "closed",
      outcome: "rejected",
    });

    // Opening a new ballot on an entry with an expired ballot closes the old one
    // first (outside openEntryBallot's tx), then refuses re-opening with 409
    // ("already-contested") while keeping the expired ballot's closure persisted.
    const e4 = await s.recordExpense("Item 4");
    const b4Id = await insertExpired(e4);
    await http()
      .post(`/entries/${e4}/ballots`)
      .set("Cookie", s.joaoCookie)
      .send({ reason: "nova tentativa", proposal: { kind: "archive" } })
      .expect(409);
    const b4Detail = await http()
      .get(`/ballots/${b4Id}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(b4Detail.body).toMatchObject({
      status: "closed",
      outcome: "rejected",
    });
  });

  it("keeps canVote true and allows voting for a frozen elector demoted to reader", async () => {
    const s = await seed("Eleitor Congelado");
    const entryId = await s.recordExpense("Tinta");
    const anaCookie = await signIn(s.ana);

    const opened = await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.joaoCookie)
      .send({ reason: "arquivar", proposal: { kind: "archive" } })
      .expect(201);
    const ballotId = (opened.body as { id: string }).id;

    // Demote Ana to reader after the ballot opened.
    await t.db
      .update(members)
      .set({ role: "reader" })
      .where(eq(members.id, s.ana));

    const detail = await http()
      .get(`/ballots/${ballotId}`)
      .set("Cookie", anaCookie)
      .expect(200);
    expect((detail.body as BallotDetails).canVote).toBe(true);

    await http()
      .post(`/ballots/${ballotId}/votes`)
      .set("Cookie", anaCookie)
      .send({ vote: "yes" })
      .expect(204);

    // Blank description in a correction proposal is stored as null, not "".
    const entry2 = await s.recordExpense("Prego");
    const blankRes = await http()
      .post(`/entries/${entry2}/ballots`)
      .set("Cookie", s.joaoCookie)
      .send({
        reason: "corrigir sem observação",
        proposal: {
          kind: "correct",
          entry: {
            type: "expense",
            amountCents: "10000",
            occurredOn: "2027-01-12",
            from: { memberId: s.joao },
            categoryId: s.categoryId,
            description: "   ",
          },
        },
      })
      .expect(201);
    const blankDetail = await http()
      .get(`/ballots/${(blankRes.body as { id: string }).id}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect((blankDetail.body as BallotDetails).proposedEntry?.description).toBe(
      null,
    );
  });
});
