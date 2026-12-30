import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { ProjectBalances } from "@partneroj/contracts";
import {
  addCategories,
  archiveChoice,
  categories,
  createChoice,
  createInvite,
  createPartnership,
  createProject,
  entries,
  installJobQueue,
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

/** João (admin, weight 1), Maria (admin, weight 1), Leo (reader). */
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
  const [joao, maria, leo] = p.members.map((m) => m.id);
  if (!withProject) {
    return {
      partnershipId: p.id,
      joao: joao!,
      maria: maria!,
      leo: leo!,
      projectId: "",
      materialId: "",
    };
  }
  const project = await createProject(conn.db, {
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
  await addCategories(conn.db, {
    partnershipId: p.id,
    names: ["Material", "Taxas"],
    actorId: null,
  });
  const [material] = await t.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.partnershipId, p.id))
    .orderBy(categories.name);
  return {
    partnershipId: p.id,
    joao: joao!,
    maria: maria!,
    leo: leo!,
    projectId: project.id,
    materialId: material!.id,
  };
}

const body = (s: { projectId: string; materialId: string }) => ({
  projectId: s.projectId,
  amountCents: "15000",
  categoryId: s.materialId,
  occurredOn: "2027-01-12",
  description: "cimento",
});

describe("GET /projects/current", () => {
  it("returns the project and the category buttons", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const response = await http()
      .get("/projects/current")
      .set("Cookie", cookie)
      .expect(200);
    expect(response.body).toMatchObject({
      project: { id: s.projectId, name: "Casa", kind: "construction" },
      categories: [{ name: "Material" }, { name: "Taxas" }],
    });
  });

  it("answers 404 when the partnership has no project yet", async () => {
    const s = await seed("Sem Projeto", false);
    const cookie = await signIn(s.joao);
    await http().get("/projects/current").set("Cookie", cookie).expect(404);
  });

  it("answers 401 without a session", async () => {
    await http().get("/projects/current").expect(401);
  });
});

describe("POST /entries/expenses", () => {
  it("records the expense as paid from the signed-in member's pocket", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const response = await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .send(body(s))
      .expect(201);
    expect(response.body).toMatchObject({
      amountCents: "15000",
      occurredOn: "2027-01-12",
    });
    const [row] = await t.db
      .select()
      .from(entries)
      .where(eq(entries.id, (response.body as { id: string }).id));
    expect(row).toMatchObject({
      fromMemberId: s.joao,
      authorId: s.joao,
      amount: 15000n,
    });
  });

  it("ignores a 'who paid' field: the payer is the session", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const response = await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .send({ ...body(s), fromMemberId: s.leo })
      .expect(201);
    const [row] = await t.db
      .select()
      .from(entries)
      .where(eq(entries.id, (response.body as { id: string }).id));
    expect(row!.fromMemberId).toBe(s.joao);
  });

  it("answers 400 with the wrong fields, for an amount as a number", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const response = await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .send({ ...body(s), amountCents: 150.5, occurredOn: "12/01/2027" })
      .expect(400);
    expect(response.body).toMatchObject({
      message: "invalid_body",
      fields: ["amountCents", "occurredOn"],
    });
  });

  it("answers 422 for a category of another partnership", async () => {
    const ours = await seed();
    const theirs = await seed("Outra Obra");
    const cookie = await signIn(ours.joao);
    await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .send({ ...body(ours), categoryId: theirs.materialId })
      .expect(422);
  });

  it("refuses a reader", async () => {
    const s = await seed();
    const cookie = await signIn(s.leo);
    await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .send(body(s))
      .expect(403);
  });

  it("answers 401 without a session", async () => {
    const s = await seed();
    await http().post("/entries/expenses").send(body(s)).expect(401);
  });

  it("answers a save sent again with the same key with the same expense", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const key = crypto.randomUUID();
    const send = () =>
      http()
        .post("/entries/expenses")
        .set("Cookie", cookie)
        .set("Idempotency-Key", key)
        .send(body(s))
        .expect(201);
    const first = await send();
    const again = await send();
    expect(again.body).toEqual(first.body);
    const rows = await t.db
      .select()
      .from(entries)
      .where(eq(entries.authorId, s.joao));
    expect(rows).toHaveLength(1);
  });

  it("answers 409 for the same key with a different expense", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const key = crypto.randomUUID();
    await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .set("Idempotency-Key", key)
      .send(body(s))
      .expect(201);
    await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .set("Idempotency-Key", key)
      .send({ ...body(s), amountCents: "16000" })
      .expect(409);
  });

  it("answers 400 for a key that is not a uuid", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const response = await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .set("Idempotency-Key", "salvar-1")
      .send(body(s))
      .expect(400);
    expect(response.body).toMatchObject({
      message: "invalid_idempotency_key",
    });
  });
});

describe("POST /entries/contributions and /entries/withdrawals", () => {
  async function ready() {
    const s = await seed();
    const joao = await signIn(s.joao);
    const bank = await createChoice(
      conn.db,
      { memberId: s.joao, partnershipId: s.partnershipId },
      "account",
      "Banco",
    );
    const entry = (memberId: string, amountCents = "10000") => ({
      projectId: s.projectId,
      accountId: bank.id,
      memberId,
      amountCents,
      occurredOn: "2027-01-12",
    });
    return { s, joao, entry };
  }

  it("records a contribution, then a withdrawal the account covers", async () => {
    const { s, joao, entry } = await ready();
    const put = await http()
      .post("/entries/contributions")
      .set("Cookie", joao)
      .send(entry(s.joao))
      .expect(201);
    expect(put.body).toMatchObject({ amountCents: "10000" });
    await http()
      .post("/entries/withdrawals")
      .set("Cookie", joao)
      .send(entry(s.joao, "4000"))
      .expect(201);
  });

  it("answers 422 for a withdrawal the account does not cover", async () => {
    const { s, joao, entry } = await ready();
    const response = await http()
      .post("/entries/withdrawals")
      .set("Cookie", joao)
      .send(entry(s.joao, "1"))
      .expect(422);
    expect((response.body as { message: string }).message).toBe(
      "account-overdrawn",
    );
  });

  it("lets a partner record for another, but not for a member without weight", async () => {
    const { s, joao, entry } = await ready();
    await http()
      .post("/entries/contributions")
      .set("Cookie", joao)
      .send(entry(s.maria))
      .expect(201);
    const response = await http()
      .post("/entries/contributions")
      .set("Cookie", joao)
      .send(entry(s.leo))
      .expect(422);
    expect((response.body as { message: string }).message).toBe(
      "member-without-weight",
    );
  });

  it("refuses a reader", async () => {
    const { s, entry } = await ready();
    const leo = await signIn(s.leo);
    for (const route of ["contributions", "withdrawals"]) {
      await http()
        .post(`/entries/${route}`)
        .set("Cookie", leo)
        .send(entry(s.joao))
        .expect(403);
    }
  });

  it("returns the same entry for the same key, and 409 for a different one", async () => {
    const { s, joao, entry } = await ready();
    const key = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09";
    const first = await http()
      .post("/entries/contributions")
      .set("Cookie", joao)
      .set("Idempotency-Key", key)
      .send(entry(s.joao))
      .expect(201);
    const again = await http()
      .post("/entries/contributions")
      .set("Cookie", joao)
      .set("Idempotency-Key", key)
      .send(entry(s.joao))
      .expect(201);
    expect((again.body as { id: string }).id).toBe(
      (first.body as { id: string }).id,
    );
    await http()
      .post("/entries/contributions")
      .set("Cookie", joao)
      .set("Idempotency-Key", key)
      .send(entry(s.joao, "99"))
      .expect(409);
    await http()
      .post("/entries/contributions")
      .set("Cookie", joao)
      .set("Idempotency-Key", "not-a-uuid")
      .send(entry(s.joao))
      .expect(400);
  });

  it("answers 401 without a cookie", async () => {
    await http().post("/entries/contributions").send({}).expect(401);
    await http().post("/entries/withdrawals").send({}).expect(401);
  });
});

describe("POST /entries/incomes", () => {
  it("credits an account so the revenue can be withdrawn", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const bank = await createChoice(
      conn.db,
      { memberId: s.joao, partnershipId: s.partnershipId },
      "account",
      "Banco",
    );
    const body = {
      projectId: s.projectId,
      amountCents: "4000",
      occurredOn: "2027-01-12",
    };
    const response = await http()
      .post("/entries/incomes")
      .set("Cookie", cookie)
      .send({ ...body, to: { accountId: bank.id } })
      .expect(201);
    expect(response.body).toMatchObject({ amountCents: "4000" });
    await http()
      .post("/entries/withdrawals")
      .set("Cookie", cookie)
      .send({ ...body, accountId: bank.id, memberId: s.joao })
      .expect(201);
  });

  it("credits a partner's pocket once and rejects ambiguous destinations", async () => {
    const s = await seed();
    const cookie = await signIn(s.joao);
    const key = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09";
    const body = {
      projectId: s.projectId,
      amountCents: "4000",
      occurredOn: "2027-01-12",
    };
    const post = (to: object, projectId = body.projectId) =>
      http()
        .post("/entries/incomes")
        .set("Cookie", cookie)
        .set("Idempotency-Key", key)
        .send({ ...body, projectId, to });
    await post({ memberId: s.maria, accountId: s.projectId }).expect(400);
    const first = await post({ memberId: s.maria }).expect(201);
    const replay = await post(
      { memberId: s.maria.toUpperCase() },
      s.projectId.toUpperCase(),
    ).expect(201);
    expect(replay.body).toEqual(first.body);
    await post({ memberId: s.joao }).expect(409);
    const balance = await http()
      .get("/projects/current/balances")
      .set("Cookie", cookie)
      .expect(200);
    const balances = balance.body as ProjectBalances;
    expect(balances.resultCents).toBe("4000");
    expect(
      balances.partners.find(({ memberId }) => memberId === s.maria),
    ).toMatchObject({ withdrawnCents: "4000" });
  });
});

it("records an in-kind contribution from a weighted member without a cash account", async () => {
  const s = await seed();
  const cookie = await signIn(s.joao);
  const response = await http()
    .post("/entries/in-kind-contributions")
    .set("Cookie", cookie)
    .send({
      projectId: s.projectId,
      memberId: s.maria,
      amountCents: "4000",
      occurredOn: "2027-01-12",
      description: "Madeira",
    })
    .expect(201);
  const [row] = await t.db
    .select()
    .from(entries)
    .where(eq(entries.id, (response.body as { id: string }).id));
  expect(row).toMatchObject({
    type: "in-kind",
    authorId: s.joao,
    fromMemberId: s.maria,
    fromAccountId: null,
    toAccountId: null,
    toMemberId: null,
  });
  const balance = await http()
    .get("/projects/current/balances")
    .set("Cookie", cookie)
    .expect(200);
  const balances = balance.body as ProjectBalances;
  expect(balances.resultCents).toBe("-4000");
  expect(
    balances.partners.find(({ memberId }) => memberId === s.maria),
  ).toMatchObject({ contributedCents: "4000" });
});

it("moves cash between distinct accounts and honors the source balance", async () => {
  const s = await seed();
  const cookie = await signIn(s.joao);
  const actor = { memberId: s.joao, partnershipId: s.partnershipId };
  const from = await createChoice(conn.db, actor, "account", "Banco");
  const to = await createChoice(conn.db, actor, "account", "Caixa");
  const body = {
    projectId: s.projectId,
    fromAccountId: from.id.toUpperCase(),
    toAccountId: to.id,
    amountCents: "4000",
    occurredOn: "2027-01-12",
  };
  const transfer = (overrides = {}) =>
    http()
      .post("/entries/transfers")
      .set("Cookie", cookie)
      .send({ ...body, ...overrides });
  await http()
    .post("/entries/incomes")
    .set("Cookie", cookie)
    .send({
      projectId: s.projectId,
      occurredOn: body.occurredOn,
      amountCents: body.amountCents,
      to: { accountId: from.id },
    })
    .expect(201);
  await transfer({ toAccountId: from.id }).expect(422);
  const moved = await transfer().expect(201);
  await transfer().expect(422);
  const undo = await http()
    .post(`/entries/${(moved.body as { id: string }).id}/reverse`)
    .set("Cookie", cookie)
    .send({ reason: "Conta errada" })
    .expect(201);
  expect(undo.body).toMatchObject({ amountCents: "-4000" });
  await transfer().expect(201);
});

it("lets a reimbursement and a transfer compete for the same funds only once", async () => {
  const s = await seed();
  const cookie = await signIn(s.joao);
  const actor = { memberId: s.joao, partnershipId: s.partnershipId };
  const from = await createChoice(conn.db, actor, "account", "Banco");
  const to = await createChoice(conn.db, actor, "account", "Caixa");
  const body = {
    projectId: s.projectId,
    amountCents: "4000",
    occurredOn: "2027-01-12",
  };
  const post = (path: string, sides: object) =>
    http()
      .post(`/entries/${path}`)
      .set("Cookie", cookie)
      .send({ ...body, ...sides });
  const parties = { accountId: from.id, memberId: s.maria };
  await post("incomes", { to: { accountId: from.id } }).expect(201);
  const [reimbursement, transfer] = await Promise.all([
    post("reimbursements", parties),
    post("transfers", { fromAccountId: from.id, toAccountId: to.id }),
  ]);
  expect([reimbursement.status, transfer.status].sort()).toEqual([201, 422]);
  const refused = reimbursement.status === 422 ? reimbursement : transfer;
  expect(refused.body).toMatchObject({ message: "account-overdrawn" });

  await post("incomes", { to: { accountId: from.id } }).expect(201);
  const paid = await post("reimbursements", parties).expect(201);
  const [row] = await t.db
    .select()
    .from(entries)
    .where(eq(entries.id, (paid.body as { id: string }).id));
  expect(row).toMatchObject({
    type: "reimbursement",
    fromAccountId: from.id,
    toMemberId: s.maria,
    authorId: s.joao,
  });
});

it("does not let readers or anonymous callers record the new movements", async () => {
  const s = await seed();
  const reader = await signIn(s.leo);
  const uuid = s.projectId;
  const base = {
    projectId: uuid,
    amountCents: "100",
    occurredOn: "2027-01-12",
  };
  const movements = {
    incomes: { to: { memberId: s.joao } },
    "in-kind-contributions": { memberId: s.joao },
    transfers: { fromAccountId: uuid, toAccountId: s.joao },
    reimbursements: { accountId: uuid, memberId: s.joao },
  };
  for (const [route, sides] of Object.entries(movements)) {
    await http()
      .post(`/entries/${route}`)
      .send({ ...base, ...sides })
      .expect(401);
    await http()
      .post(`/entries/${route}`)
      .set("Cookie", reader)
      .send({ ...base, ...sides })
      .expect(403);
  }
});

describe("POST /entries/:entryId/reverse", () => {
  /** João records the expense; returns its id and his cookie. */
  async function recorded() {
    const s = await seed();
    const joao = await signIn(s.joao);
    const response = await http()
      .post("/entries/expenses")
      .set("Cookie", joao)
      .send(body(s))
      .expect(201);
    return { s, joao, entryId: (response.body as { id: string }).id };
  }

  it("undoes the author's own entry with a reversal", async () => {
    const { joao, entryId } = await recorded();
    const response = await http()
      .post(`/entries/${entryId}/reverse`)
      .set("Cookie", joao)
      .send({ reason: " lancei duas vezes " })
      .expect(201);
    expect(response.body).toMatchObject({
      reversalOf: entryId,
      amountCents: "-15000",
    });
    const [row] = await t.db
      .select()
      .from(entries)
      .where(eq(entries.reversalOf, entryId));
    expect(row!.reversalReason).toBe("lancei duas vezes");
  });

  it("answers 409 the second time", async () => {
    const { joao, entryId } = await recorded();
    const undo = () =>
      http()
        .post(`/entries/${entryId}/reverse`)
        .set("Cookie", joao)
        .send({ reason: "errado" });
    await undo().expect(201);
    await undo().expect(409);
  });

  it("answers 403 to someone who is not the author", async () => {
    const { s, entryId } = await recorded();
    const leo = await signIn(s.leo);
    await http()
      .post(`/entries/${entryId}/reverse`)
      .set("Cookie", leo)
      .send({ reason: "errado" })
      .expect(403);
  });

  it("answers 404 for another partnership's entry and for a non-id", async () => {
    const { entryId } = await recorded();
    const other = await seed("Outra Obra");
    const outsider = await signIn(other.joao);
    for (const id of [entryId, "abc"]) {
      await http()
        .post(`/entries/${id}/reverse`)
        .set("Cookie", outsider)
        .send({ reason: "errado" })
        .expect(404);
    }
  });

  it("answers 409 for an entry through an archived account", async () => {
    const s = await seed();
    const joao = { memberId: s.joao, partnershipId: s.partnershipId };
    const box = await createChoice(conn.db, joao, "account", "Caixa");
    const bank = await createChoice(conn.db, joao, "account", "Banco");
    const base = {
      projectId: s.projectId,
      occurredOn: "2027-01-13",
      accrualOn: "2027-01-13",
      authorId: s.joao,
      source: "app" as const,
      amount: 10000n,
    };
    await t.db.insert(entries).values({
      ...base,
      type: "contribution",
      fromMemberId: s.joao,
      toAccountId: box.id,
    });
    const [transfer] = await t.db
      .insert(entries)
      .values({
        ...base,
        type: "transfer",
        fromAccountId: box.id,
        toAccountId: bank.id,
      })
      .returning();
    await archiveChoice(conn.db, joao, "account", box.id);
    const cookie = await signIn(s.joao);
    const response = await http()
      .post(`/entries/${transfer!.id}/reverse`)
      .set("Cookie", cookie)
      .send({ reason: "errado" })
      .expect(409);
    expect((response.body as { message: string }).message).toBe(
      "account-archived",
    );
  });

  it("answers 400 without a reason", async () => {
    const { joao, entryId } = await recorded();
    for (const reason of [undefined, "   "]) {
      await http()
        .post(`/entries/${entryId}/reverse`)
        .set("Cookie", joao)
        .send({ reason })
        .expect(400);
    }
  });

  it("answers 401 without a session", async () => {
    const { entryId } = await recorded();
    await http()
      .post(`/entries/${entryId}/reverse`)
      .send({ reason: "errado" })
      .expect(401);
  });
});

describe("GET /entries/:entryId", () => {
  async function recorded() {
    const s = await seed();
    const joao = await signIn(s.joao);
    const response = await http()
      .post("/entries/expenses")
      .set("Cookie", joao)
      .send(body(s))
      .expect(201);
    return { s, joao, entryId: (response.body as { id: string }).id };
  }

  it("shows the entry to a reader, without the undo or adding a receipt", async () => {
    const { s, entryId } = await recorded();
    await archiveChoice(
      conn.db,
      { memberId: s.joao, partnershipId: s.partnershipId },
      "category",
      s.materialId,
    );
    await createProject(conn.db, {
      partnershipId: s.partnershipId,
      kind: "construction",
      name: "Outra obra",
      startsOn: "2027-02-01",
      weights: [{ memberId: s.maria, weight: 1 }],
      actorId: null,
    });
    const leo = await signIn(s.leo);
    const response = await http()
      .get(`/entries/${entryId}`)
      .set("Cookie", leo)
      .expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      id: entryId,
      project: { id: s.projectId, name: "Casa" },
      amountCents: "15000",
      category: "Material",
      categoryId: s.materialId,
      description: "cimento",
      fromMember: { id: s.joao, name: "João" },
      fromAccount: null,
      toMember: null,
      toAccount: null,
      paidBy: { name: "João" },
      author: { name: "João" },
      status: "confirmed",
      reversal: null,
      canReverse: false,
      canAddReceipt: false,
      contestParticipants: [],
    });
  });

  it("offers neither the undo nor a receipt to another partner", async () => {
    const { s, entryId } = await recorded();
    const other = await signIn(s.maria);
    const response = await http()
      .get(`/entries/${entryId}`)
      .set("Cookie", other)
      .expect(200);
    expect(response.body).toMatchObject({
      canReverse: false,
      canAddReceipt: false,
    });
  });

  it("offers Discordo, then points to the ballot it opened", async () => {
    const { s, joao, entryId } = await recorded();
    await createProject(conn.db, {
      partnershipId: s.partnershipId,
      kind: "construction",
      name: "Outra obra",
      startsOn: "2027-02-01",
      weights: [{ memberId: s.maria, weight: 1 }],
      actorId: null,
    });
    const maria = await signIn(s.maria);
    const before = await http().get(`/entries/${entryId}`).set("Cookie", maria);
    expect(before.body).toMatchObject({
      canContest: true,
      openBallotId: null,
      ballotRule: "majority",
      accrualOn: body(s).occurredOn,
      contestParticipants: [
        { id: s.joao, name: "João" },
        { id: s.maria, name: "Maria" },
      ],
    });
    const opened = await http()
      .post(`/entries/${entryId}/ballots`)
      .set("Cookie", maria)
      .send({ reason: "valor errado", proposal: { kind: "archive" } })
      .expect(201);
    for (const cookie of [maria, joao]) {
      const after = await http()
        .get(`/entries/${entryId}`)
        .set("Cookie", cookie);
      expect(after.body).toMatchObject({
        canContest: false,
        accrualOn: body(s).occurredOn,
        contestParticipants: [],
        openBallotId: (opened.body as { id: string }).id,
      });
    }
  });

  it("offers the undo to the author, and shows it after", async () => {
    const { joao, entryId } = await recorded();
    const before = await http().get(`/entries/${entryId}`).set("Cookie", joao);
    expect(before.body).toMatchObject({
      canReverse: true,
      canAddReceipt: true,
    });
    await http()
      .post(`/entries/${entryId}/reverse`)
      .set("Cookie", joao)
      .send({ reason: "errado" })
      .expect(201);
    const after = await http().get(`/entries/${entryId}`).set("Cookie", joao);
    expect(after.body).toMatchObject({
      status: "reversed",
      reversal: { reason: "errado", by: { name: "João" } },
      canReverse: false,
      // A receipt that arrives late still belongs to an undone entry.
      canAddReceipt: true,
    });
  });

  it("answers 404 for another partnership's entry and for a non-id", async () => {
    const { entryId } = await recorded();
    const other = await seed("Outra Obra");
    const outsider = await signIn(other.joao);
    for (const id of [entryId, "abc"]) {
      await http().get(`/entries/${id}`).set("Cookie", outsider).expect(404);
    }
  });

  it("answers 401 without a session", async () => {
    const { entryId } = await recorded();
    await http().get(`/entries/${entryId}`).expect(401);
  });
});
