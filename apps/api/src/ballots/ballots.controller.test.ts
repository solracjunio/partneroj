import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { BallotDetails, BallotsResponse } from "@partneroj/contracts";
import {
  addCategories,
  auditLog,
  ballots,
  ballotVoters,
  categories,
  createChoice,
  createInvite,
  createPartnership,
  createProject,
  entries,
  installJobQueue,
  members,
  partnerships,
  periods,
  type PgBoss,
  projects,
  startJobQueue,
} from "@partneroj/db";
import {
  type AppConnection,
  connectAsApp,
  startTestDatabase,
  type TestDatabase,
  waitForALockWait,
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

async function seed(
  name = "Obra Votação",
  kind: "construction" | "ongoing" = "construction",
) {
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
    kind,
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

  const recordExpense = async (
    description: string,
    amountCents = "25000",
    occurredOn = "2027-01-12",
  ) => {
    const res = await http()
      .post("/entries/expenses")
      .set("Cookie", joaoCookie)
      .send({
        projectId: project.id,
        amountCents,
        categoryId: cat!.id,
        occurredOn,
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

describe("period closing", () => {
  it("checks a pocket expense against the period state committed while it waited", async () => {
    const s = await seed("Gasto concorrente", "ongoing");
    const [period] = await t.db
      .insert(periods)
      .values({
        projectId: s.projectId,
        startsOn: "2027-01-12",
        endsOn: "2027-01-31",
      })
      .returning();
    let pending: Promise<request.Response> | undefined;
    try {
      await t.db.transaction(async (tx) => {
        await tx
          .select({ id: partnerships.id })
          .from(partnerships)
          .where(eq(partnerships.id, s.partnershipId))
          .for("no key update");
        await tx
          .update(periods)
          .set({ closedBy: s.joao, closedAt: new Date() })
          .where(eq(periods.id, period!.id));
        pending = http()
          .post("/entries/expenses")
          .set("Cookie", s.joaoCookie)
          .send({
            projectId: s.projectId,
            amountCents: "25000",
            categoryId: s.categoryId,
            occurredOn: "2027-01-12",
          })
          .then((response) => response);
        await waitForALockWait(t);
      });
      const response = await pending;
      expect(response?.status).toBe(409);
      expect(response?.body).toMatchObject({ message: "period-closed" });
    } finally {
      await pending;
    }
  }, 15_000);

  it("persists an expired archive while an open correction into the period still blocks closing", async () => {
    const s = await seed("Votações no Período", "ongoing");
    const [period] = await t.db
      .insert(periods)
      .values({
        projectId: s.projectId,
        startsOn: "2027-01-13",
        endsOn: "2027-02-01",
      })
      .returning();
    const archivedEntry = await s.recordExpense(
      "Vencida",
      "25000",
      "2027-02-01",
    );
    const correctedEntry = await s.recordExpense("Fora do período");
    const past = new Date(Date.now() - 86_400_000);
    const [expired] = await t.db
      .insert(ballots)
      .values({
        partnershipId: s.partnershipId,
        kind: "entry",
        entryId: archivedEntry,
        proposal: "archive",
        rule: "majority",
        openedBy: s.maria,
        reason: "Vencida",
        openedAt: new Date(past.getTime() - 7 * 86_400_000),
        closesAt: past,
      })
      .returning();
    await t.db.insert(ballotVoters).values(
      [s.joao, s.maria, s.ana].map((memberId) => ({
        ballotId: expired!.id,
        memberId,
      })),
    );
    const correction = await http()
      .post(`/entries/${correctedEntry}/ballots`)
      .set("Cookie", s.mariaCookie)
      .send({
        reason: "Competência incorreta",
        proposal: {
          kind: "correct",
          entry: {
            type: "expense",
            amountCents: "25000",
            occurredOn: "2027-01-13",
            from: { memberId: s.joao },
            categoryId: s.categoryId,
          },
        },
      })
      .expect(201);
    const unrelated = await s.recordExpense("Outra competência");
    const unrelatedBallot = await http()
      .post(`/entries/${unrelated}/ballots`)
      .set("Cookie", s.mariaCookie)
      .send({ reason: "Outro lançamento", proposal: { kind: "archive" } })
      .expect(201);

    const close = () =>
      http().post(`/periods/${period!.id}/close`).set("Cookie", s.joaoCookie);
    expect((await close().expect(409)).body).toMatchObject({
      message: "ballot-open",
    });
    // Read directly: GET /ballots would itself close the expired ballot.
    const [closedBallot] = await t.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, expired!.id));
    expect(closedBallot?.outcome).toBe("rejected");
    const [openPeriod] = await t.db
      .select()
      .from(periods)
      .where(eq(periods.id, period!.id));
    expect(openPeriod?.closedAt).toBeNull();

    const { id } = correction.body as { id: string };
    await http()
      .post(`/ballots/${id}/votes`)
      .set("Cookie", s.joaoCookie)
      .send({ vote: "no" })
      .expect(204);
    const anaCookie = await signIn(s.ana);
    await http()
      .post(`/ballots/${id}/votes`)
      .set("Cookie", anaCookie)
      .send({ vote: "no" })
      .expect(204);
    await close().expect(204);
    const [closedPeriod] = await t.db
      .select()
      .from(periods)
      .where(eq(periods.id, period!.id));
    expect(closedPeriod).toMatchObject({
      closedBy: s.joao,
      closedAt: expect.any(Date) as Date,
    });
    const [untouched] = await t.db
      .select()
      .from(ballots)
      .where(eq(ballots.id, (unrelatedBallot.body as { id: string }).id));
    expect(untouched?.outcome).toBeNull();
    const audits = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, period!.id));
    expect(audits).toMatchObject([{ action: "period.close", actorId: s.joao }]);
  });

  it("refuses new ledger writes but accepts an idempotent replay after closing", async () => {
    const s = await seed("Competência Fechada", "ongoing");
    const [period] = await t.db
      .insert(periods)
      .values({
        projectId: s.projectId,
        startsOn: "2027-01-12",
        endsOn: "2027-01-31",
      })
      .returning();
    const expense = (occurredOn: string) =>
      http().post("/entries/expenses").set("Cookie", s.joaoCookie).send({
        projectId: s.projectId,
        amountCents: "25000",
        categoryId: s.categoryId,
        occurredOn,
      });
    const key = "503ebf4a-6a5d-4bb3-8aa5-08c425247bd3";
    const saved = await expense("2027-01-12")
      .set("Idempotency-Key", key)
      .expect(201);
    const { id } = saved.body as { id: string };
    const close = (cookie: string) =>
      http().post(`/periods/${period!.id}/close`).set("Cookie", cookie);
    await close(s.leoCookie).expect(403);
    await close(s.joaoCookie).expect(204);
    expect((await close(s.joaoCookie).expect(409)).body).toMatchObject({
      message: "period-closed",
    });
    expect((await expense("2027-01-31").expect(409)).body).toMatchObject({
      message: "period-closed",
    });
    expect(
      (await expense("2027-01-12").set("Idempotency-Key", key).expect(201))
        .body,
    ).toEqual(saved.body);
    await expense("2027-02-01").expect(201);
    const details = await http()
      .get(`/entries/${id}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(details.body).toMatchObject({
      canReverse: false,
      canContest: false,
    });
    const reversal = await http()
      .post(`/entries/${id}/reverse`)
      .set("Cookie", s.joaoCookie)
      .send({ reason: "Registro duplicado" })
      .expect(409);
    expect(reversal.body).toMatchObject({ message: "period-closed" });

    const accountParty = { accountId: s.accountId, memberId: s.joao };
    const reserve = await createChoice(
      conn.db,
      { partnershipId: s.partnershipId, memberId: s.joao },
      "account",
      "Reserva",
    );
    await http()
      .post("/entries/contributions")
      .set("Cookie", s.joaoCookie)
      .send({
        projectId: s.projectId,
        amountCents: "10000",
        occurredOn: "2027-01-11",
        ...accountParty,
      })
      .expect(201);
    for (const [route, fields] of [
      ["contributions", accountParty],
      ["withdrawals", accountParty],
      ["incomes", { to: { accountId: s.accountId } }],
      ["in-kind-contributions", { memberId: s.joao }],
      ["transfers", { fromAccountId: s.accountId, toAccountId: reserve.id }],
      ["reimbursements", accountParty],
    ] as const) {
      const response = await http()
        .post(`/entries/${route}`)
        .set("Cookie", s.joaoCookie)
        .send({
          projectId: s.projectId,
          amountCents: "1000",
          occurredOn: "2027-01-12",
          ...fields,
        })
        .expect(409);
      expect(response.body).toMatchObject({ message: "period-closed" });
    }
  });
});

describe("final settlement", () => {
  it("waits for the announced date and existing ballots, then includes a correction", async () => {
    const s = await seed("Acerto com correção");
    const entryId = await s.recordExpense("Cimento");
    const other = await s.recordExpense("Frete", "3000");
    const opened = await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", s.mariaCookie)
      .send({
        reason: "Valor era 210 reais",
        proposal: {
          kind: "correct",
          entry: {
            type: "expense",
            amountCents: "21000",
            occurredOn: "2027-01-12",
            from: { memberId: s.joao },
            categoryId: s.categoryId,
          },
        },
      })
      .expect(201);
    const id = (opened.body as { id: string }).id;
    const url = `/projects/${s.projectId}/settlement`;
    const read = () => http().get(url).set("Cookie", s.leoCookie).expect(200);
    expect((await read()).body).toEqual({ state: "not-announced" });
    await http()
      .post(`${url}/announce`)
      .set("Cookie", s.joaoCookie)
      .expect(204);

    const denied = await http()
      .post(`/entries/${other}/ballots`)
      .set("Cookie", s.mariaCookie)
      .send({ proposal: { kind: "archive" }, reason: "Discordo" })
      .expect(409);
    expect(denied.body).toMatchObject({ message: "settlement-announced" });

    const pending = (await read()).body as {
      state: string;
      announcedAt: string;
      availableAt: string;
    };
    const week = 7 * 86_400_000;
    expect(pending.state).toBe("pending");
    expect(
      Date.parse(pending.availableAt) - Date.parse(pending.announcedAt),
    ).toBe(week);

    // Move the announcement back while keeping this ballot genuinely open.
    const setAnnouncement = (offset: number) =>
      t.db
        .update(projects)
        .set({ settlementAnnouncedAt: new Date(Date.now() - week + offset) })
        .where(eq(projects.id, s.projectId));
    await setAnnouncement(-60_000);
    expect((await read()).body).toMatchObject({ state: "pending" });
    for (const cookie of [s.mariaCookie, s.joaoCookie]) {
      await http()
        .post(`/ballots/${id}/votes`)
        .set("Cookie", cookie)
        .send({ vote: "yes" })
        .expect(204);
    }
    // The notice also holds back a completed vote on its own.
    await setAnnouncement(60_000);
    expect((await read()).body).toMatchObject({ state: "pending" });
    await setAnnouncement(-60_000);
    const ready = await read();
    expect(ready.headers["cache-control"]).toBe("no-store");
    expect(ready.body).toMatchObject({ state: "ready" });
    const { transfers } = ready.body as { transfers: unknown[] };
    expect(transfers).toHaveLength(2);
    expect(transfers).toEqual(
      expect.arrayContaining(
        [s.maria, s.ana].map((payer) => ({
          kind: "pix",
          from: { memberId: payer },
          to: { memberId: s.joao },
          amountCents: "8000",
        })),
      ),
    );
    expect((await read()).body).toEqual(ready.body);
  });

  it("resolves due ballots when reading the settlement with no worker", async () => {
    const s = await seed("Acerto com votação vencida");
    const entryId = await s.recordExpense("Material");
    const day = 86_400_000;
    const now = Date.now();
    const [ballot] = await t.db
      .insert(ballots)
      .values({
        partnershipId: s.partnershipId,
        kind: "entry",
        entryId,
        proposal: "archive",
        rule: "majority",
        openedBy: s.maria,
        reason: "Discordo",
        openedAt: new Date(now - 9 * day),
        closesAt: new Date(now - 2 * day),
      })
      .returning({ id: ballots.id });
    await t.db.insert(ballotVoters).values(
      [s.joao, s.maria, s.ana].map((memberId) => ({
        ballotId: ballot!.id,
        memberId,
      })),
    );
    const url = `/projects/${s.projectId}/settlement`;
    await http()
      .post(`${url}/announce`)
      .set("Cookie", s.joaoCookie)
      .expect(204);
    await t.db
      .update(projects)
      .set({ settlementAnnouncedAt: new Date(now - 8 * day) })
      .where(eq(projects.id, s.projectId));

    const response = await http()
      .get(url)
      .set("Cookie", s.leoCookie)
      .expect(200);
    expect(response.body).toMatchObject({ state: "ready" });
    const [closed] = await t.db
      .select({ outcome: ballots.outcome })
      .from(ballots)
      .where(eq(ballots.id, ballot!.id));
    expect(closed?.outcome).toBe("rejected");
  });
});

describe("member ballots API", () => {
  it("opens one majority ballot on a reader and snapshots the proposal", async () => {
    const s = await seed();
    const other = await seed("Outra sociedade");
    const partnerCookie = await signIn(s.ana);
    await http()
      .get("/members/ballot-candidates")
      .set("Cookie", s.leoCookie)
      .expect(403);
    const candidates = await http()
      .get("/members/ballot-candidates")
      .set("Cookie", partnerCookie)
      .expect(200);
    expect(candidates.body).toEqual([
      { id: s.ana, name: "Ana", role: "partner" },
      { id: s.joao, name: "João", role: "admin" },
      { id: s.leo, name: "Leo", role: "reader" },
      { id: s.maria, name: "Maria", role: "admin" },
    ]);
    await http()
      .post(`/members/${other.leo}/ballots`)
      .set("Cookie", partnerCookie)
      .send({ reason: "Outra sociedade" })
      .expect(404);
    const open = (cookie: string) =>
      http()
        .post(`/members/${s.leo}/ballots`)
        .set("Cookie", cookie)
        .send({ reason: "  Entrada do Leo  " });
    await open(s.leoCookie).expect(403);
    const results = await Promise.all([
      open(partnerCookie),
      open(s.joaoCookie),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const { id } = results.find(({ status }) => status === 201)!.body as {
      id: string;
    };
    const details = await http()
      .get(`/ballots/${id}`)
      .set("Cookie", s.leoCookie)
      .expect(200);
    expect(details.body).toMatchObject({
      kind: "member",
      targetMember: { id: s.leo, name: "Leo" },
      proposedRole: "partner",
      proposal: null,
      rule: "majority",
      reason: "Entrada do Leo",
      tally: { electorate: 3 },
      canVote: false,
    });
  });

  it("keeps the original promotion in history and reopens with a removal proposal", async () => {
    const s = await seed();
    const open = async () => {
      const response = await http()
        .post(`/members/${s.leo}/ballots`)
        .set("Cookie", s.joaoCookie)
        .send({ reason: "Reavaliar o papel" })
        .expect(201);
      return (response.body as { id: string }).id;
    };
    const original = await open();
    for (const cookie of [s.joaoCookie, s.mariaCookie]) {
      await http()
        .post(`/ballots/${original}/votes`)
        .set("Cookie", cookie)
        .send({ vote: "yes" })
        .expect(204);
    }
    const next = await open();
    const detail = (id: string) =>
      http().get(`/ballots/${id}`).set("Cookie", s.leoCookie).expect(200);
    expect((await detail(original)).body).toMatchObject({
      outcome: "approved",
      proposedRole: "partner",
      tally: { electorate: 3 },
      canVote: false,
    });
    expect((await detail(next)).body).toMatchObject({
      status: "open",
      proposedRole: "reader",
      tally: { electorate: 4 },
      canVote: true,
    });
    const changes = await conn.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, s.leo));
    expect(
      changes.filter(({ action }) => action === "member.role_change"),
    ).toEqual([
      expect.objectContaining({
        actorId: null,
        before: { role: "reader" },
        after: { role: "partner" },
      }),
    ]);
  });

  it("closes an expired member ballot once when opening its replacement", async () => {
    const s = await seed();
    const [expired] = await conn.db
      .insert(ballots)
      .values({
        partnershipId: s.partnershipId,
        kind: "member",
        targetMemberId: s.leo,
        rule: "majority",
        openedBy: s.joao,
        reason: "Sem votos",
        openedAt: new Date("2026-01-01T12:00:00Z"),
        closesAt: new Date("2026-01-08T12:00:00Z"),
      })
      .returning({ id: ballots.id });
    await conn.db.insert(ballotVoters).values(
      [s.joao, s.maria, s.ana].map((memberId) => ({
        ballotId: expired!.id,
        memberId,
      })),
    );
    await http()
      .post(`/members/${s.leo}/ballots`)
      .set("Cookie", s.joaoCookie)
      .send({ reason: "Nova proposta" })
      .expect(201);
    for (const cookie of [s.joaoCookie, s.leoCookie]) {
      const detail = await http()
        .get(`/ballots/${expired!.id}`)
        .set("Cookie", cookie)
        .expect(200);
      expect(detail.body).toMatchObject({
        outcome: "rejected",
        proposedRole: "partner",
      });
    }
    const audit = await conn.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, expired!.id));
    expect(
      audit.filter(({ action }) => action === "ballot.close"),
    ).toHaveLength(1);
  });

  it("serializes simultaneous removals and leaves two administrators", async () => {
    const s = await seed();
    await http()
      .post(`/members/${s.ana}/role`)
      .set("Cookie", s.joaoCookie)
      .send({ role: "admin" })
      .expect(204);
    const anaCookie = await signIn(s.ana);
    const open = async (target: string) => {
      const res = await http()
        .post(`/members/${target}/ballots`)
        .set("Cookie", anaCookie)
        .send({ reason: "Trocar o papel" })
        .expect(201);
      return (res.body as { id: string }).id;
    };
    const vote = (id: string, cookie: string) =>
      http()
        .post(`/ballots/${id}/votes`)
        .set("Cookie", cookie)
        .send({ vote: "yes" })
        .expect(204);
    const [onJoao, onMaria] = await Promise.all([open(s.joao), open(s.maria)]);
    await vote(onJoao, anaCookie);
    await vote(onMaria, anaCookie);
    await Promise.all([
      vote(onJoao, s.joaoCookie),
      vote(onMaria, s.mariaCookie),
    ]);

    const closed = await http()
      .get("/ballots?status=closed")
      .set("Cookie", anaCookie)
      .expect(200);
    const { items } = closed.body as BallotsResponse;
    expect(items).toHaveLength(2);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          outcome: "approved",
          proposedRole: "reader",
        }),
        expect.objectContaining({
          outcome: "no-effect",
          outcomeReason: "too-few-admins",
          proposedRole: "reader",
        }),
      ]),
    );
    const roster = await conn.db
      .select({ role: members.role })
      .from(members)
      .where(eq(members.partnershipId, s.partnershipId));
    expect(roster.filter(({ role }) => role === "admin")).toHaveLength(2);
    expect(roster.filter(({ role }) => role === "reader")).toHaveLength(2);
  });
});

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
            accrualOn: "2027-01-11",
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
        accrualOn: "2027-01-11",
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
    const replacements = await conn.db
      .select({ id: entries.id, reversalOf: entries.reversalOf })
      .from(entries)
      .where(eq(entries.createdByBallotId, ballotId));
    const replacement = replacements.find((row) => row.reversalOf === null);
    expect(replacement).toBeDefined();
    const replacementRes = await http()
      .get(`/entries/${replacement!.id}`)
      .set("Cookie", s.joaoCookie)
      .expect(200);
    expect(replacementRes.body).toMatchObject({
      occurredOn: "2027-01-12",
      accrualOn: "2027-01-11",
      canContest: false,
      contestParticipants: [],
    });
  });

  it.each([
    ["contribution", "contributions"],
    ["withdrawal", "withdrawals"],
    ["income", "incomes"],
    ["in-kind", "in-kind-contributions"],
    ["transfer", "transfers"],
    ["reimbursement", "reimbursements"],
  ])(
    "approves a correction for %s and records its replacement",
    async (type, route) => {
      const s = await seed(`Correção de ${type}`);
      const reserve = await createChoice(
        conn.db,
        { memberId: s.joao, partnershipId: s.partnershipId },
        "account",
        "Reserva",
      );
      const accountSide = { to: { accountId: s.accountId } };
      const sides = {
        contribution: { accountId: s.accountId, memberId: s.joao },
        withdrawal: { accountId: s.accountId, memberId: s.joao },
        income: accountSide,
        "in-kind": { memberId: s.joao },
        transfer: { fromAccountId: s.accountId, toAccountId: reserve.id },
        reimbursement: { accountId: s.accountId, memberId: s.joao },
      }[type]!;
      const record = (path: string, fields: object) =>
        http()
          .post(`/entries/${path}`)
          .set("Cookie", s.joaoCookie)
          .send({
            projectId: s.projectId,
            occurredOn: "2027-01-12",
            ...fields,
          })
          .expect(201);
      await record("incomes", { ...accountSide, amountCents: "10000" });
      const original = await record(route, { ...sides, amountCents: "1000" });
      const { id: originalId } = original.body as { id: string };
      const corrected = {
        type,
        ...sides,
        amountCents: "1001",
        occurredOn: "2027-01-13",
        accrualOn: "2027-01-12",
        description: "Valor corrigido",
      };
      const opened = await http()
        .post(`/entries/${originalId}/ballots`)
        .set("Cookie", s.joaoCookie)
        .send({
          reason: "Um centavo a mais",
          proposal: { kind: "correct", entry: corrected },
        })
        .expect(201);
      const { id: ballotId } = opened.body as { id: string };
      for (const cookie of [s.mariaCookie, s.joaoCookie]) {
        await http()
          .post(`/ballots/${ballotId}/votes`)
          .set("Cookie", cookie)
          .send({ vote: "yes" })
          .expect(204);
      }
      const written = await conn.db
        .select()
        .from(entries)
        .where(eq(entries.createdByBallotId, ballotId));
      expect(written).toHaveLength(2);
      expect(written.find((row) => row.reversalOf !== null)?.reversalOf).toBe(
        originalId,
      );
      const replacement = written.find((row) => row.reversalOf === null);
      const details = await http()
        .get(`/entries/${replacement!.id}`)
        .set("Cookie", s.joaoCookie)
        .expect(200);
      expect(details.body).toMatchObject({
        type,
        project: { id: s.projectId },
        amountCents: corrected.amountCents,
        occurredOn: corrected.occurredOn,
        accrualOn: corrected.accrualOn,
        description: corrected.description,
      });
    },
  );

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
