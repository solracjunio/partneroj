import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import {
  addCategories,
  auditLog,
  categories,
  createChoice,
  createInvite,
  createPartnership,
  createProject,
  installJobQueue,
  type PgBoss,
  projects,
  recordExpense,
  reverseEntry,
  startJobQueue,
} from "@partneroj/db";
import {
  type AppConnection,
  connectAsApp,
  startTestDatabase,
  type TestDatabase,
} from "@partneroj/db/testing";
import type { ProjectBalances, ProjectSettlement } from "@partneroj/contracts";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../app.module.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { RECEIPT_STORAGE } from "../receipts/storage.js";

// The HTTP server type supertest accepts (its "supertest/types" subpath is not exported).
type App = Parameters<typeof request>[0];

let t: TestDatabase;
let conn: AppConnection;
let boss: PgBoss;
let app: INestApplication<App>;

beforeAll(async () => {
  t = await startTestDatabase();
  // As in production: the owner installs pg-boss, the API only sends.
  await installJobQueue(t.connectionString);
  conn = await connectAsApp(t);
  boss = await startJobQueue(conn.connectionString, { sendOnly: true });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    // Signs in many times a second; the limit has its own test (throttle.test.ts).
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
  await app?.close(); // Ends conn.db's pool and stops boss (the modules).
  await t?.stop();
});

const http = () => request(app.getHttpServer());

function cookieOf(setCookie: unknown): string {
  const [first] = setCookie as string[];
  return first!.split(";")[0]!;
}

/** A session cookie for a member, through the real invite flow. */
async function signIn(memberId: string): Promise<string> {
  const { token } = await createInvite(conn.db, { memberId, createdBy: null });
  const response = await http()
    .post(`/auth/invites/${token}/accept`)
    .expect(204);
  return cookieOf(response.headers["set-cookie"]);
}

/** João and Maria (admins, weight 1 each) and Leo (reader), spending. */
async function seed(name = "Obra Teste", withProject = true) {
  const p = await createPartnership(conn.db, {
    name,
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
      { name: "Leo", role: "reader" },
    ],
    actorId: null,
  });
  const [joao, maria, leo] = p.members.map((m) => m.id) as [
    string,
    string,
    string,
  ];
  const s = {
    partnershipId: p.id,
    joao,
    maria,
    leo,
    projectId: "",
    materialId: "",
  };
  if (!withProject) return s;
  const project = await createProject(conn.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [
      { memberId: joao, weight: 1 },
      { memberId: maria, weight: 1 },
    ],
    actorId: null,
  });
  await addCategories(conn.db, {
    partnershipId: p.id,
    names: ["Material"],
    actorId: null,
  });
  const [material] = await t.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.partnershipId, p.id));
  return { ...s, projectId: project.id, materialId: material!.id };
}

type Seed = Awaited<ReturnType<typeof seed>>;

const spend = (s: Seed, memberId: string, amount: bigint) =>
  recordExpense(
    conn.db,
    boss,
    { memberId, partnershipId: s.partnershipId },
    {
      projectId: s.projectId,
      amount,
      categoryId: s.materialId,
      occurredOn: "2027-01-12",
    },
  );

describe("POST /projects/:projectId/settlement/announce", () => {
  it("records the announcement of a construction's final settlement", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const before = Date.now();
    const announce = (as: string) =>
      http()
        .post(`/projects/${s.projectId}/settlement/announce`)
        .set("Cookie", as);
    const read = async () => {
      const [project] = await conn.db
        .select({ announcedAt: projects.settlementAnnouncedAt })
        .from(projects)
        .where(eq(projects.id, s.projectId));
      return project?.announcedAt;
    };
    await announce(await signIn(s.leo)).expect(403);
    expect(await read()).toBeNull();
    await announce(cookie).expect(204);
    const announced = await read();
    expect(announced?.getTime()).toBeGreaterThanOrEqual(before);
    expect(announced?.getTime()).toBeLessThanOrEqual(Date.now());
    await announce(await signIn(s.maria)).expect(204);
    expect(await read()).toEqual(announced);
    const audits = await conn.db
      .select({ actorId: auditLog.actorId })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityId, s.projectId),
          eq(auditLog.action, "settlement.announce"),
        ),
      );
    expect(audits).toEqual([{ actorId: s.joao }]);
  });

  it("freezes manual money changes, but accepts a replay of a save", async () => {
    const s = await seed("Frozen construction");
    const cookie = await signIn(s.joao);
    const accountActor = { memberId: s.joao, partnershipId: s.partnershipId };
    const account = await createChoice(
      conn.db,
      accountActor,
      "account",
      "Bank",
    );
    const other = await createChoice(conn.db, accountActor, "account", "Cash");
    const common = {
      projectId: s.projectId,
      amountCents: "1001",
      occurredOn: "2027-01-12",
    };
    const sides = { memberId: s.joao, accountId: account.id };
    const expense = { ...common, categoryId: s.materialId };
    const posted = (route: string) =>
      http().post(`/entries/${route}`).set("Cookie", cookie);
    const key = "c6b3db79-565b-45b2-95ad-cb206dcfdf70";
    const saved = await posted("expenses")
      .set("Idempotency-Key", key)
      .send(expense)
      .expect(201);
    const { id } = saved.body as { id: string };
    await posted("contributions")
      .send({ ...common, ...sides, amountCents: "4000" })
      .expect(201);
    await http()
      .post(`/projects/${s.projectId}/settlement/announce`)
      .set("Cookie", cookie)
      .expect(204);

    for (const [route, fields] of [
      ["expenses", { categoryId: s.materialId }],
      ["contributions", sides],
      ["withdrawals", sides],
      ["incomes", { to: { accountId: account.id } }],
      ["in-kind-contributions", { memberId: s.joao }],
      ["transfers", { fromAccountId: account.id, toAccountId: other.id }],
      ["reimbursements", sides],
    ] as const) {
      await posted(route)
        .send({ ...common, ...fields })
        .expect(409)
        .expect(({ body }) =>
          expect(body).toMatchObject({ message: "settlement-announced" }),
        );
    }
    const reversed = await posted(`${id}/reverse`)
      .send({ reason: "Duplicado" })
      .expect(409);
    expect(reversed.body).toMatchObject({ message: "settlement-announced" });
    const replay = await posted("expenses")
      .set("Idempotency-Key", key)
      .send(expense)
      .expect(201);
    expect(replay.body).toEqual(saved.body);

    const details = await http()
      .get(`/entries/${id}`)
      .set("Cookie", cookie)
      .expect(200);
    expect(details.body).toMatchObject({
      canReverse: false,
      canContest: false,
    });
  });
});

describe("GET /projects/current/balances", () => {
  it("balances partners and accounts to the cent across mixed movements", async () => {
    const s = await seed("Saldos mistos");
    const cookie = await signIn(s.joao);
    const actor = { memberId: s.joao, partnershipId: s.partnershipId };
    const bank = await createChoice(conn.db, actor, "account", "Banco");
    const cash = await createChoice(conn.db, actor, "account", "Caixa");
    const bankSide = { accountId: bank.id, memberId: s.joao };
    for (const [route, amountCents, fields] of [
      ["contributions", "10001", bankSide],
      ["in-kind-contributions", "3001", { memberId: s.maria }],
      ["incomes", "1201", { to: { accountId: bank.id } }],
      ["incomes", "501", { to: { memberId: s.maria } }],
      ["reimbursements", "700", { ...bankSide, memberId: s.maria }],
      ["withdrawals", "333", bankSide],
      ["transfers", "2000", { fromAccountId: bank.id, toAccountId: cash.id }],
    ] as const) {
      await http()
        .post(`/entries/${route}`)
        .set("Cookie", cookie)
        .send({
          projectId: s.projectId,
          occurredOn: "2027-01-12",
          amountCents,
          ...fields,
        })
        .expect(201);
    }
    await spend(s, s.joao, 130n);
    const duplicate = await spend(s, s.maria, 1001n);
    await reverseEntry(
      conn.db,
      boss,
      { memberId: s.maria, partnershipId: s.partnershipId },
      { entryId: duplicate.id, reason: "Duplicado" },
    );

    const response = await http()
      .get("/projects/current/balances")
      .set("Cookie", cookie)
      .expect(200);
    const body = response.body as ProjectBalances;
    expect(body.resultCents).toBe("-1429");
    expect(body.accounts).toEqual([
      { id: bank.id, name: "Banco", balanceCents: "8169" },
      { id: cash.id, name: "Caixa", balanceCents: "2000" },
    ]);
    expect(
      body.partners.reduce((sum, p) => sum + BigInt(p.balanceCents), 0n),
    ).toBe(body.accounts.reduce((sum, a) => sum + BigInt(a.balanceCents), 0n));

    // The final settlement pays those same balances out of both accounts.
    const url = `/projects/${s.projectId}/settlement`;
    await http().post(`${url}/announce`).set("Cookie", cookie).expect(204);
    await t.db
      .update(projects)
      .set({ settlementAnnouncedAt: new Date(Date.now() - 8 * 86_400_000) })
      .where(eq(projects.id, s.projectId));
    const settlement = (await http().get(url).set("Cookie", cookie).expect(200))
      .body as ProjectSettlement;
    expect(settlement.state).toBe("ready");
    if (settlement.state !== "ready") return;
    for (const account of body.accounts) {
      const paid = settlement.transfers
        .filter(
          (t) =>
            t.kind === "withdrawal" &&
            "accountId" in t.from &&
            t.from.accountId === account.id,
        )
        .reduce((sum, t) => sum + BigInt(t.amountCents), 0n);
      expect(paid).toBe(BigInt(account.balanceCents));
    }
  });

  it("answers each partner's balance and fair share, in cents as text", async () => {
    const s = await seed();
    await spend(s, s.joao, 30001n);
    const cookie = await signIn(s.maria);
    const response = await http()
      .get("/projects/current/balances")
      .set("Cookie", cookie)
      .expect(200)
      .expect("Cache-Control", "no-store");

    const body = response.body as ProjectBalances;
    expect(body).toMatchObject({
      project: { id: s.projectId, name: "Casa" },
      sameWeights: true,
      resultCents: "-30001",
      accounts: [],
    });
    const byName = Object.fromEntries(body.partners.map((p) => [p.name, p]));
    expect(byName["João"]).toEqual({
      memberId: s.joao,
      name: "João",
      weight: 1,
      contributedCents: "30001",
      withdrawnCents: "0",
      resultPartCents: expect.stringMatching(/^-1500[01]$/) as string,
      balanceCents: expect.stringMatching(/^1500[01]$/) as string,
      fairShareCents: expect.stringMatching(/^1500[01]$/) as string,
    });
    // The extra cent goes to one of them, so the balances add up to zero.
    const total = body.partners.reduce(
      (sum, p) => sum + BigInt(p.balanceCents),
      0n,
    );
    expect(total).toBe(0n);
  });

  it("leaves out an undone expense", async () => {
    const s = await seed();
    const wrong = await spend(s, s.maria, 6000n);
    await reverseEntry(
      conn.db,
      boss,
      { memberId: s.maria, partnershipId: s.partnershipId },
      { entryId: wrong.id, reason: "lancei duas vezes" },
    );
    const cookie = await signIn(s.maria);
    const response = await http()
      .get("/projects/current/balances")
      .set("Cookie", cookie)
      .expect(200);
    const body = response.body as ProjectBalances;
    expect(body.resultCents).toBe("0");
    expect(body.partners.every((p) => p.contributedCents === "0")).toBe(true);
  });

  it("is open to a reader, who has no weight and is not listed", async () => {
    const s = await seed();
    const cookie = await signIn(s.leo);
    const response = await http()
      .get("/projects/current/balances")
      .set("Cookie", cookie)
      .expect(200);
    const body = response.body as ProjectBalances;
    expect(body.partners.map((p) => p.memberId)).not.toContain(s.leo);
    expect(body.partners).toHaveLength(2);
  });

  it("shows only the member's own partnership", async () => {
    const ours = await seed("Obra Nossa");
    const theirs = await seed("Obra Deles");
    await spend(theirs, theirs.joao, 50000n);
    const cookie = await signIn(ours.joao);
    const response = await http()
      .get("/projects/current/balances")
      .set("Cookie", cookie)
      .expect(200);
    const body = response.body as ProjectBalances;
    expect(body.project.id).toBe(ours.projectId);
    expect(body.resultCents).toBe("0");
  });

  it("answers 404 when the partnership has no project yet", async () => {
    const s = await seed("Sem Projeto", false);
    const cookie = await signIn(s.joao);
    const response = await http()
      .get("/projects/current/balances")
      .set("Cookie", cookie)
      .expect(404);
    // The route's own 404, not an unknown route's.
    expect(response.body).toMatchObject({ message: "no_project" });
  });

  it("answers 401 without a session", async () => {
    await http().get("/projects/current/balances").expect(401);
  });
});
