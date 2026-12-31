// Isolation between partnerships, over every route the API serves. There
// is no row-level security: what keeps one partnership's data from another
// is the WHERE of each query. Here an admin of partnership B tries all of
// partnership A's ids, and a route without a case fails the first test.
//
// The tests run in order and depend on it: B attacks, then A's rows are
// compared with how they were, and only then does anything change A. A new
// test that writes to A goes after that comparison.
import "reflect-metadata";

import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import {
  addCategories,
  createChoice,
  createInvite,
  createPartnership,
  createProject,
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
import { sql } from "drizzle-orm";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "./app.module.js";
import { DATABASE } from "./database/database.module.js";
import { JOB_QUEUE } from "./jobs/jobs.module.js";
import { VAPID_PUBLIC_KEY } from "./notifications/vapid.js";
import { DiskStorage, RECEIPT_STORAGE } from "./receipts/storage.js";
import { FakePasskey } from "./testing/fake-passkey.js";
import { servedRoutes } from "./testing/served-routes.js";

// The HTTP server type supertest accepts (its "supertest/types" subpath is not exported).
type App = Parameters<typeof request>[0];

/** The site of PUBLIC_URL in vitest.config.ts, as a phone would see it. */
const SITE = { rpID: "partneroj.test", origin: "https://partneroj.test" };

/** One partnership with a bit of everything a route can reach. */
interface Side {
  cookie: string;
  partnershipId: string;
  /** The admin signed in with `cookie`, who recorded the entries. */
  adminId: string;
  /** A partner, for the admin's actions on a member. */
  partnerId: string;
  /** The other admin: has a weight in the project, as the admin does. */
  otherId: string;
  projectId: string;
  constructionId: string;
  periodId: string;
  categoryId: string;
  accountId: string;
  reserveId: string;
  entryId: string;
  ballotId: string;
  openBallotEntries: {
    entry: string;
    category: string;
    account: string;
    member: string;
  };
  receiptId: string;
  activityId: string;
  auditId: string;
  passkey: FakePasskey;
  endpoint: string;
}

let t: TestDatabase;
let conn: AppConnection;
let boss: PgBoss;
let root: string;
let app: INestApplication<App>;
let a: Side;
let b: Side;
let picture: Buffer;
/** Everything that would tell B something about A: its ids and its texts. */
let secrets: string[];
let before: Record<string, string[]>;

const A_MARK = "VAZOU-A";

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

const expense = (
  side: { projectId: string; categoryId: string },
  description: string,
) => ({
  projectId: side.projectId,
  amountCents: "15000",
  categoryId: side.categoryId,
  occurredOn: "2027-01-12",
  description,
});

const accountEntry = (side: {
  projectId: string;
  accountId: string;
  memberId: string;
}) => ({
  projectId: side.projectId,
  accountId: side.accountId,
  memberId: side.memberId,
  amountCents: "1000",
  occurredOn: "2027-01-12",
});

async function rows(query: ReturnType<typeof sql>): Promise<string[]> {
  const result = await t.db.execute<{ value: string }>(query);
  return result.rows.map((row) => row.value);
}

/** Through HTTP where a route does it, so the rows are as in production. */
async function seed(mark: string): Promise<Side> {
  const created = await createPartnership(conn.db, {
    name: `${mark} sociedade`,
    members: [
      { name: `${mark} João`, role: "admin" },
      { name: `${mark} Maria`, role: "admin" },
      { name: `${mark} Ana`, role: "partner" },
    ],
    actorId: null,
  });
  const partnershipId = created.id;
  const [adminId, otherId, partnerId] = created.members.map((m) => m.id) as [
    string,
    string,
    string,
  ];
  const construction = await createProject(conn.db, {
    partnershipId,
    name: `${mark} obra`,
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [{ memberId: adminId, weight: 1 }],
    actorId: null,
  });
  const project = await createProject(conn.db, {
    partnershipId,
    name: `${mark} casa`,
    kind: "ongoing",
    startsOn: "2027-01-11",
    weights: [
      { memberId: adminId, weight: 1 },
      { memberId: otherId, weight: 1 },
    ],
    actorId: null,
  });
  const [periodId] = await rows(sql`
    insert into periods (project_id, starts_on, ends_on)
    values (${project.id}, '2027-02-01', '2027-02-28')
    returning id as value
  `);
  await addCategories(conn.db, {
    partnershipId,
    names: [`${mark} material`],
    actorId: null,
  });
  const account = await createChoice(
    conn.db,
    { memberId: adminId, partnershipId },
    "account",
    `${mark} caixa`,
  );
  const reserve = await createChoice(
    conn.db,
    { memberId: adminId, partnershipId },
    "account",
    `${mark} reserva`,
  );
  const [categoryId] = await rows(
    sql`select id as value from categories where partnership_id = ${partnershipId}`,
  );
  const cookie = await signIn(adminId);
  const ids = { projectId: project.id, categoryId: categoryId! };

  const record = async (description: string) => {
    const response = await http()
      .post("/entries/expenses")
      .set("Cookie", cookie)
      .send(expense(ids, description))
      .expect(201);
    return (response.body as { id: string }).id;
  };
  const entryId = await record(`${mark} cimento`);
  const undone = await record(`${mark} areia`);
  const ballotTarget = await record(`${mark} cal`);
  const openBallotEntries = {
    entry: await record(`${mark} tijolo`),
    category: await record(`${mark} telha`),
    account: await record(`${mark} piso`),
    member: await record(`${mark} vidro`),
  };
  await http()
    .post(`/entries/${undone}/reverse`)
    .set("Cookie", cookie)
    .send({ reason: `${mark} engano` })
    .expect(201);
  const otherCookie = await signIn(otherId);
  const openedBallot = await http()
    .post(`/entries/${ballotTarget}/ballots`)
    .set("Cookie", otherCookie)
    .send({
      reason: `${mark} corrigir valor`,
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amountCents: "12000",
          occurredOn: "2027-01-12",
          from: { memberId: adminId },
          categoryId: categoryId!,
          description: `${mark} cal corrigido`,
        },
      },
    })
    .expect(201);
  const ballotId = (openedBallot.body as { id: string }).id;
  await http()
    .post(`/ballots/${ballotId}/votes`)
    .set("Cookie", otherCookie)
    .send({ vote: "yes" })
    .expect(204);
  const receipt = await http()
    .post(`/entries/${entryId}/receipts`)
    .set("Cookie", cookie)
    .set("Content-Type", "image/jpeg")
    .send(picture)
    .expect(201);

  const passkey = new FakePasskey();
  await register(cookie, passkey);
  const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
  await subscribe(cookie, endpoint).expect(204);

  const [activityId] = await rows(
    sql`select id as value from activities where partnership_id = ${partnershipId} order by id desc limit 1`,
  );
  await http()
    .post("/activities/read")
    .set("Cookie", cookie)
    .send({ ids: [activityId] })
    .expect(204);
  const [auditId] = await rows(
    sql`select id as value from audit_log where partnership_id = ${partnershipId} order by id desc limit 1`,
  );

  // Enough funds for the owner's withdrawals, reimbursements and transfers.
  await http()
    .post("/entries/contributions")
    .set("Cookie", cookie)
    .send({
      ...accountEntry({
        projectId: ids.projectId,
        accountId: account.id,
        memberId: adminId,
      }),
      amountCents: "10000",
    })
    .expect(201);

  return {
    cookie,
    partnershipId,
    adminId,
    partnerId,
    otherId,
    ...ids,
    constructionId: construction.id,
    accountId: account.id,
    reserveId: reserve.id,
    entryId,
    ballotId,
    openBallotEntries,
    receiptId: (receipt.body as { id: string }).id,
    activityId: activityId!,
    periodId: periodId!,
    auditId: auditId!,
    passkey,
    endpoint,
  };
}

async function register(cookie: string, passkey: FakePasskey) {
  const options = await http()
    .post("/auth/passkeys/register/options")
    .set("Cookie", cookie)
    .expect(200);
  return http()
    .post("/auth/passkeys/register")
    .set("Cookie", cookie)
    .send(
      passkey.register(
        options.body as Parameters<FakePasskey["register"]>[0],
        SITE,
      ),
    )
    .expect(204);
}

const subscribe = (cookie: string, endpoint: string) =>
  http()
    .put("/notifications/subscription")
    .set("Cookie", cookie)
    .send({
      endpoint,
      keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
    });

/** Every row that belongs to a partnership, as text, table by table. */
async function photograph(id: string): Promise<Record<string, string[]>> {
  const members = sql`(select id from members where partnership_id = ${id})`;
  const projects = sql`(select id from projects where partnership_id = ${id})`;
  const sessions = sql`(select id from sessions where member_id in ${members})`;
  const entries = sql`(select id from entries where project_id in ${projects})`;
  const activities = sql`(select id from activities where partnership_id = ${id})`;
  const ballots = sql`(select id from ballots where partnership_id = ${id})`;
  const owned = {
    partnerships: sql`id = ${id}`,
    members: sql`partnership_id = ${id}`,
    projects: sql`partnership_id = ${id}`,
    periods: sql`project_id in ${projects}`,
    weights: sql`project_id in ${projects}`,
    accounts: sql`partnership_id = ${id}`,
    categories: sql`partnership_id = ${id}`,
    entries: sql`project_id in ${projects}`,
    receipts: sql`entry_id in ${entries}`,
    invites: sql`member_id in ${members}`,
    sessions: sql`member_id in ${members}`,
    credentials: sql`member_id in ${members}`,
    webauthn_challenges: sql`session_id in ${sessions}`,
    push_subscriptions: sql`session_id in ${sessions}`,
    activities: sql`partnership_id = ${id}`,
    activity_reads: sql`member_id in ${members} or activity_id in ${activities}`,
    audit_log: sql`partnership_id = ${id}`,
    ballots: sql`partnership_id = ${id}`,
    ballot_proposed_entries: sql`ballot_id in ${ballots}`,
    ballot_voters: sql`ballot_id in ${ballots}`,
    votes: sql`ballot_id in ${ballots}`,
  };
  const photo: Record<string, string[]> = {};
  for (const [table, where] of Object.entries(owned)) {
    photo[table] = await rows(
      sql`select x::text as value from ${sql.identifier(table)} x where ${where} order by 1`,
    );
  }
  return photo;
}

/** What of A's shows up in an answer. */
const leaks = (response: request.Response) => {
  const text = `${JSON.stringify(response.headers)}${JSON.stringify(response.body)}${response.text ?? ""}`;
  return secrets.filter((secret) => text.includes(secret));
};

/**
 * An id nothing has, made at the same instant as `id`: ids are uuidv7, and
 * the feed's and the audit's cursor is a position in time, so only a twin
 * in time is a fair comparison.
 */
const ghostOf = (id: string) => `${id.slice(0, -12)}${randomUUID().slice(-12)}`;

/**
 * A request naming one of A's ids. B must get the same answer as for an id
 * that doesn't exist, so the answer never says the thing is there; A's own
 * admin, sending the same, must succeed, so the refusal is not a malformed
 * request's.
 */
interface Attack {
  /** `as` is whoever sends: their cookie, and their own other fields. */
  send: (as: Side, id: string) => request.Test;
  theirs: () => string;
  answer: number;
  owner: number;
}

function movementAttack(
  route: string,
  theirs: () => string,
  fields: (as: Side, id: string) => object,
): Attack {
  return {
    send: (as, id) =>
      http()
        .post(`/entries/${route}`)
        .set("Cookie", as.cookie)
        .send({
          projectId: as.projectId,
          amountCents: "1000",
          occurredOn: "2027-01-12",
          ...fields(as, id),
        }),
    theirs,
    answer: 422,
    owner: 201,
  };
}

const withIds: Record<string, Attack> = {
  "POST /projects/{projectId}/settlement/announce": {
    send: (as, id) =>
      http()
        .post(`/projects/${id}/settlement/announce`)
        .set("Cookie", as.cookie),
    theirs: () => a.constructionId,
    answer: 404,
    owner: 204,
  },
  "GET /projects/{projectId}/settlement": {
    send: (as, id) =>
      http().get(`/projects/${id}/settlement`).set("Cookie", as.cookie),
    theirs: () => a.constructionId,
    answer: 404,
    owner: 200,
  },
  "POST /periods/{periodId}/close": {
    send: (as, id) =>
      http().post(`/periods/${id}/close`).set("Cookie", as.cookie),
    theirs: () => a.periodId,
    answer: 404,
    owner: 204,
  },
  "PATCH /accounts/{id}": {
    send: (as, id) =>
      http()
        .patch(`/accounts/${id}`)
        .set("Cookie", as.cookie)
        .send({ name: "Outro nome" }),
    theirs: () => a.accountId,
    answer: 404,
    owner: 200,
  },
  "PATCH /categories/{id}": {
    send: (as, id) =>
      http()
        .patch(`/categories/${id}`)
        .set("Cookie", as.cookie)
        .send({ name: "Outro nome" }),
    theirs: () => a.categoryId,
    answer: 404,
    owner: 200,
  },
  "GET /entries/{entryId}": {
    send: (as, id) => http().get(`/entries/${id}`).set("Cookie", as.cookie),
    theirs: () => a.entryId,
    answer: 404,
    owner: 200,
  },
  "POST /entries/{entryId}/receipts": {
    send: (as, id) =>
      http()
        .post(`/entries/${id}/receipts`)
        .set("Cookie", as.cookie)
        .set("Content-Type", "image/jpeg")
        .send(picture),
    theirs: () => a.entryId,
    answer: 404,
    owner: 201,
  },
  "GET /receipts/{receiptId}": {
    send: (as, id) => http().get(`/receipts/${id}`).set("Cookie", as.cookie),
    theirs: () => a.receiptId,
    answer: 404,
    owner: 200,
  },
  "POST /entries/{entryId}/reverse": {
    send: (as, id) =>
      http()
        .post(`/entries/${id}/reverse`)
        .set("Cookie", as.cookie)
        .send({ reason: "engano" }),
    theirs: () => a.entryId,
    answer: 404,
    owner: 201,
  },
  "POST /entries/{entryId}/ballots": {
    send: (as, id) =>
      http()
        .post(`/entries/${id}/ballots`)
        .set("Cookie", as.cookie)
        .send({ reason: "arquivar", proposal: { kind: "archive" } }),
    theirs: () => a.openBallotEntries.entry,
    answer: 404,
    owner: 201,
  },
  "POST /entries/{entryId}/ballots (categoryId)": {
    send: (as, id) =>
      http()
        .post(`/entries/${as.openBallotEntries.category}/ballots`)
        .set("Cookie", as.cookie)
        .send({
          reason: "corrigir categoria",
          proposal: {
            kind: "correct",
            entry: {
              type: "expense",
              amountCents: "10000",
              occurredOn: "2027-01-12",
              from: { memberId: as.adminId },
              categoryId: id,
            },
          },
        }),
    theirs: () => a.categoryId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/{entryId}/ballots (accountId)": {
    send: (as, id) =>
      http()
        .post(`/entries/${as.openBallotEntries.account}/ballots`)
        .set("Cookie", as.cookie)
        .send({
          reason: "corrigir conta",
          proposal: {
            kind: "correct",
            entry: {
              type: "contribution",
              amountCents: "10000",
              occurredOn: "2027-01-12",
              memberId: as.adminId,
              accountId: id,
            },
          },
        }),
    theirs: () => a.accountId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/{entryId}/ballots (memberId)": {
    send: (as, id) =>
      http()
        .post(`/entries/${as.openBallotEntries.member}/ballots`)
        .set("Cookie", as.cookie)
        .send({
          reason: "corrigir pagador",
          proposal: {
            kind: "correct",
            entry: {
              type: "expense",
              amountCents: "10000",
              occurredOn: "2027-01-12",
              from: { memberId: id },
              categoryId: as.categoryId,
            },
          },
        }),
    theirs: () => a.adminId,
    answer: 422,
    owner: 201,
  },
  "GET /ballots": {
    send: (as, id) =>
      http().get(`/ballots?before=${id}`).set("Cookie", as.cookie),
    theirs: () => a.ballotId,
    answer: 200,
    owner: 200,
  },
  "GET /ballots/{ballotId}": {
    send: (as, id) => http().get(`/ballots/${id}`).set("Cookie", as.cookie),
    theirs: () => a.ballotId,
    answer: 404,
    owner: 200,
  },
  "POST /ballots/{ballotId}/votes": {
    send: (as, id) =>
      http()
        .post(`/ballots/${id}/votes`)
        .set("Cookie", as.cookie)
        .send({ vote: "yes" }),
    theirs: () => a.ballotId,
    answer: 404,
    owner: 204,
  },
  "POST /entries/expenses (projectId)": {
    send: (as, id) =>
      http()
        .post("/entries/expenses")
        .set("Cookie", as.cookie)
        .send({ ...expense(as, "tijolo"), projectId: id }),
    theirs: () => a.projectId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/expenses (categoryId)": {
    send: (as, id) =>
      http()
        .post("/entries/expenses")
        .set("Cookie", as.cookie)
        .send({ ...expense(as, "tijolo"), categoryId: id }),
    theirs: () => a.categoryId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/contributions (projectId)": {
    send: (as, id) =>
      http()
        .post("/entries/contributions")
        .set("Cookie", as.cookie)
        .send({
          ...accountEntry({
            projectId: as.projectId,
            accountId: as.accountId,
            memberId: as.adminId,
          }),
          projectId: id,
        }),
    theirs: () => a.projectId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/contributions (accountId)": {
    send: (as, id) =>
      http()
        .post("/entries/contributions")
        .set("Cookie", as.cookie)
        .send({
          ...accountEntry({
            projectId: as.projectId,
            accountId: as.accountId,
            memberId: as.adminId,
          }),
          accountId: id,
        }),
    theirs: () => a.accountId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/contributions (memberId)": {
    send: (as, id) =>
      http()
        .post("/entries/contributions")
        .set("Cookie", as.cookie)
        .send({
          ...accountEntry({
            projectId: as.projectId,
            accountId: as.accountId,
            memberId: as.adminId,
          }),
          memberId: id,
        }),
    theirs: () => a.otherId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/withdrawals (projectId)": {
    send: (as, id) =>
      http()
        .post("/entries/withdrawals")
        .set("Cookie", as.cookie)
        .send({
          ...accountEntry({
            projectId: as.projectId,
            accountId: as.accountId,
            memberId: as.adminId,
          }),
          projectId: id,
        }),
    theirs: () => a.projectId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/withdrawals (accountId)": {
    send: (as, id) =>
      http()
        .post("/entries/withdrawals")
        .set("Cookie", as.cookie)
        .send({
          ...accountEntry({
            projectId: as.projectId,
            accountId: as.accountId,
            memberId: as.adminId,
          }),
          accountId: id,
        }),
    theirs: () => a.accountId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/withdrawals (memberId)": {
    send: (as, id) =>
      http()
        .post("/entries/withdrawals")
        .set("Cookie", as.cookie)
        .send({
          ...accountEntry({
            projectId: as.projectId,
            accountId: as.accountId,
            memberId: as.adminId,
          }),
          memberId: id,
        }),
    theirs: () => a.otherId,
    answer: 422,
    owner: 201,
  },
  "POST /entries/incomes (projectId)": movementAttack(
    "incomes",
    () => a.projectId,
    (as, id) => ({ projectId: id, to: { accountId: as.accountId } }),
  ),
  "POST /entries/incomes (to.accountId)": movementAttack(
    "incomes",
    () => a.accountId,
    (_as, id) => ({ to: { accountId: id } }),
  ),
  "POST /entries/incomes (to.memberId)": movementAttack(
    "incomes",
    () => a.otherId,
    (_as, id) => ({ to: { memberId: id } }),
  ),
  "POST /entries/in-kind-contributions (projectId)": movementAttack(
    "in-kind-contributions",
    () => a.projectId,
    (as, id) => ({ projectId: id, memberId: as.adminId }),
  ),
  "POST /entries/in-kind-contributions (memberId)": movementAttack(
    "in-kind-contributions",
    () => a.otherId,
    (_as, id) => ({ memberId: id }),
  ),
  "POST /entries/transfers (projectId)": movementAttack(
    "transfers",
    () => a.projectId,
    (as, id) => ({
      projectId: id,
      fromAccountId: as.accountId,
      toAccountId: as.reserveId,
    }),
  ),
  "POST /entries/transfers (fromAccountId)": movementAttack(
    "transfers",
    () => a.accountId,
    (as, id) => ({ fromAccountId: id, toAccountId: as.reserveId }),
  ),
  "POST /entries/transfers (toAccountId)": movementAttack(
    "transfers",
    () => a.reserveId,
    (as, id) => ({ fromAccountId: as.accountId, toAccountId: id }),
  ),
  "POST /entries/reimbursements (projectId)": movementAttack(
    "reimbursements",
    () => a.projectId,
    (as, id) => ({
      projectId: id,
      accountId: as.accountId,
      memberId: as.adminId,
    }),
  ),
  "POST /entries/reimbursements (accountId)": movementAttack(
    "reimbursements",
    () => a.accountId,
    (as, id) => ({ accountId: id, memberId: as.adminId }),
  ),
  "POST /entries/reimbursements (memberId)": movementAttack(
    "reimbursements",
    () => a.otherId,
    (as, id) => ({ accountId: as.accountId, memberId: id }),
  ),
  // A cursor or a mark with another's id is ignored, not refused.
  "GET /activities": {
    send: (as, id) =>
      http().get(`/activities?before=${id}`).set("Cookie", as.cookie),
    theirs: () => a.activityId,
    answer: 200,
    owner: 200,
  },
  "POST /activities/read": {
    send: (as, id) =>
      http()
        .post("/activities/read")
        .set("Cookie", as.cookie)
        .send({ ids: [id] }),
    theirs: () => a.activityId,
    answer: 204,
    owner: 204,
  },
  "GET /audit": {
    send: (as, id) =>
      http().get(`/audit?before=${id}`).set("Cookie", as.cookie),
    theirs: () => a.auditId,
    answer: 200,
    owner: 200,
  },
  "POST /members/{memberId}/invites": {
    send: (as, id) =>
      http().post(`/members/${id}/invites`).set("Cookie", as.cookie),
    theirs: () => a.partnerId,
    answer: 404,
    owner: 201,
  },
  "POST /members/{memberId}/role": {
    send: (as, id) =>
      http()
        .post(`/members/${id}/role`)
        .set("Cookie", as.cookie)
        .send({ role: "admin" }),
    theirs: () => a.partnerId,
    answer: 404,
    owner: 204,
  },
  "POST /members/{memberId}/ballots": {
    send: (as, id) =>
      http()
        .post(`/members/${id}/ballots`)
        .set("Cookie", as.cookie)
        .send({ reason: "Reassess membership" }),
    theirs: () => a.partnerId,
    answer: 404,
    owner: 201,
  },
  // Last: it ends the member's access.
  "POST /members/{memberId}/access/revoke": {
    send: (as, id) =>
      http().post(`/members/${id}/access/revoke`).set("Cookie", as.cookie),
    theirs: () => a.partnerId,
    answer: 404,
    owner: 200,
  },
};

/** No id to name: B asks, and the answer holds nothing of A's. */
const sessionOnly: Record<string, () => PromiseLike<request.Response>> = {
  "GET /me": () => http().get("/me").set("Cookie", b.cookie).expect(200),
  "GET /members": () =>
    http().get("/members").set("Cookie", b.cookie).expect(200),
  "GET /members/ballot-candidates": () =>
    http()
      .get("/members/ballot-candidates")
      .set("Cookie", b.cookie)
      .expect(200),
  "GET /accounts": () =>
    http()
      .get("/accounts?archived=include")
      .set("Cookie", b.cookie)
      .expect(200),
  "GET /categories": () =>
    http()
      .get("/categories?archived=include")
      .set("Cookie", b.cookie)
      .expect(200),
  "POST /accounts": () =>
    http()
      .post("/accounts")
      .set("Cookie", b.cookie)
      .send({ name: "Banco" })
      .expect(201),
  "POST /categories": () =>
    http()
      .post("/categories")
      .set("Cookie", b.cookie)
      .send({ name: "Taxas" })
      .expect(201),
  "GET /projects/current": () =>
    http().get("/projects/current").set("Cookie", b.cookie).expect(200),
  "GET /projects/current/balances": () =>
    http()
      .get("/projects/current/balances")
      .set("Cookie", b.cookie)
      .expect(200),
  "GET /projects/current/reports/categories": () =>
    http()
      .get("/projects/current/reports/categories")
      .set("Cookie", b.cookie)
      .expect(200),
  "GET /projects/current/reports/monthly": () =>
    http()
      .get("/projects/current/reports/monthly")
      .set("Cookie", b.cookie)
      .expect(200),
  "GET /reports/usage": async () => {
    const response = await http()
      .get("/reports/usage")
      .set("Cookie", b.cookie)
      .expect(200);
    // B's numbers are those of B alone: with A's rows they would double.
    const [own] = await rows(sql`
      select count(*)::text as value from entries e
      join projects p on p.id = e.project_id
      where p.partnership_id = ${b.partnershipId}
        and e.reversal_of is null
        and not exists (select 1 from entries r where r.reversal_of = e.id)
    `);
    const body = response.body as { entryCount: number };
    expect(body.entryCount).toBe(Number(own));
    return response;
  },
  "GET /activities/unread": () =>
    http().get("/activities/unread").set("Cookie", b.cookie).expect(200),
  "GET /notifications/vapid-key": () =>
    http().get("/notifications/vapid-key").set("Cookie", b.cookie).expect(200),
  "PUT /notifications/subscription": () =>
    subscribe(b.cookie, b.endpoint).expect(204),
  "DELETE /notifications/subscription": () =>
    http()
      .delete("/notifications/subscription")
      .set("Cookie", b.cookie)
      .expect(204),
  "POST /auth/passkeys/register/options": () =>
    http()
      .post("/auth/passkeys/register/options")
      .set("Cookie", b.cookie)
      .expect(200),
  "POST /auth/passkeys/register": () => register(b.cookie, new FakePasskey()),
};

/**
 * Open routes: no session says who is asking. The ones that name a member
 * do it by a secret that member holds, and have their own test below.
 */
const open = {
  noData: {
    "GET /health": () => http().get("/health").expect(200),
    "GET /openapi.json": () => http().get("/openapi.json").expect(200),
    "GET /docs": () => http().get("/docs").expect(200),
    "POST /auth/passkeys/login/options": () =>
      http().post("/auth/passkeys/login/options").expect(200),
  },
  bySecret: [
    "GET /invites/{token}",
    "POST /auth/invites/{token}/accept",
    "POST /auth/passkeys/login",
  ],
};

beforeAll(async () => {
  t = await startTestDatabase();
  await installJobQueue(t.connectionString);
  conn = await connectAsApp(t);
  boss = await startJobQueue(conn.connectionString, { sendOnly: true });
  root = await mkdtemp(join(tmpdir(), "isolation-"));
  picture = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#fff" },
  })
    .jpeg()
    .toBuffer();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    // Signs in many times a second; the limit has its own test (throttle.test.ts).
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .overrideProvider(DATABASE)
    .useValue(conn.db)
    .overrideProvider(JOB_QUEUE)
    .useValue(boss)
    .overrideProvider(RECEIPT_STORAGE)
    .useValue(new DiskStorage(root))
    .overrideProvider(VAPID_PUBLIC_KEY)
    .useValue("test-key")
    .compile();
  app = moduleRef.createNestApplication();
  await app.listen(0);

  // B first: every id of A's is then newer than all of B's, so B's feed
  // before an id of A's is B's whole page, and a missing filter would put
  // A's rows in it.
  b = await seed("OUTRA-B");
  a = await seed(A_MARK);
  // A pending invite and a session are as good as being A's member.
  const pending = await createInvite(conn.db, {
    memberId: a.partnerId,
    createdBy: null,
  });
  secrets = [
    A_MARK,
    a.passkey.credentialId,
    a.cookie.slice(a.cookie.indexOf("=") + 1),
    pending.token,
    a.endpoint,
    ...(await rows(sql`
      select id::text as value from partnerships where id = ${a.partnershipId}
      union select id::text from members where partnership_id = ${a.partnershipId}
      union select id::text from projects where partnership_id = ${a.partnershipId}
      union select pe.id::text from periods pe
        join projects p on p.id = pe.project_id
        where p.partnership_id = ${a.partnershipId}
      union select id::text from accounts where partnership_id = ${a.partnershipId}
      union select id::text from categories where partnership_id = ${a.partnershipId}
      union select id::text from activities where partnership_id = ${a.partnershipId}
      union select id::text from audit_log where partnership_id = ${a.partnershipId}
      union select id::text from ballots where partnership_id = ${a.partnershipId}
      union select e.id::text from entries e
        join projects p on p.id = e.project_id
        where p.partnership_id = ${a.partnershipId}
    `)),
    a.receiptId,
  ];
  before = await photograph(a.partnershipId);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await t?.stop();
  await rm(root, { recursive: true, force: true });
});

describe("isolation between partnerships", () => {
  // A new route fails here until it says how it is isolated.
  it("has a case for every route the API serves, and only those", () => {
    const cases = [
      // Two cases of the same route differ by the field, in parentheses.
      ...new Set(Object.keys(withIds).map((key) => key.replace(/ \(.*/, ""))),
      ...Object.keys(sessionOnly),
      ...Object.keys(open.noData),
      ...open.bySecret,
    ];
    expect(cases.sort()).toEqual(servedRoutes(AppModule));
  });

  it.each(Object.entries(withIds))(
    "answers %s with A's id as with an id that doesn't exist",
    async (_route, { send, theirs, answer }) => {
      const ghost = ghostOf(theirs());
      const shape = (response: request.Response, id: string) => ({
        status: response.status,
        body: JSON.stringify(response.body).replaceAll(id, "<id>"),
      });
      const foreign = await send(b, theirs());
      const missing = await send(b, ghost);
      expect(foreign.status).toBe(answer);
      expect(shape(foreign, theirs())).toEqual(shape(missing, ghost));
      expect(leaks(foreign)).toEqual([]);
    },
  );

  it.each(Object.entries(sessionOnly))(
    "shows B nothing of A's on %s",
    async (_route, ask) => {
      expect(leaks(await ask())).toEqual([]);
    },
  );

  it.each(Object.entries(open.noData))(
    "shows nothing of A's on %s",
    async (_route, ask) => {
      expect(leaks(await ask())).toEqual([]);
    },
  );

  it("leaves every row of A's as it was", async () => {
    const after = await photograph(a.partnershipId);
    // Guards the photograph itself. A new table fails here until it says
    // which rows are a partnership's (pg-boss keeps its own schema).
    const tables = await rows(sql`
      select tablename::text as value from pg_tables where schemaname = 'public'
    `);
    expect(Object.keys(before).sort()).toEqual(tables.sort());
    // An empty table would match anything.
    const empty = Object.keys(before).filter((k) => before[k]!.length === 0);
    expect(empty).toEqual([]);
    expect(after).toEqual(before);
  });

  it.each(Object.entries(withIds))(
    "lets A's own admin do %s",
    async (_route, { send, theirs, owner }) => {
      const response = await send(a, theirs());
      expect(response.status).toBe(owner);
    },
  );

  // The secret says who the member is; a session of B's sent along says
  // nothing.
  it("shows an invite of A's by its token alone", async () => {
    const { token } = await createInvite(conn.db, {
      memberId: a.adminId,
      createdBy: null,
    });
    const alone = await http().get(`/invites/${token}`).expect(200);
    const withB = await http()
      .get(`/invites/${token}`)
      .set("Cookie", b.cookie)
      .expect(200);
    expect(withB.body).toEqual(alone.body);

    const accepted = await http()
      .post(`/auth/invites/${token}/accept`)
      .set("Cookie", b.cookie)
      .expect(204);
    const me = await http()
      .get("/me")
      .set("Cookie", cookieOf(accepted.headers["set-cookie"]))
      .expect(200);
    expect(me.body).toMatchObject({ partnershipId: a.partnershipId });

    // A used token looks like one that never existed.
    const used = await http().get(`/invites/${token}`).expect(404);
    const unknown = await http()
      .get(`/invites/${"x".repeat(token.length)}`)
      .expect(404);
    expect(used.body).toEqual(unknown.body);
  });

  it("signs in A's passkey as A's member, whatever session comes along", async () => {
    const options = await http()
      .post("/auth/passkeys/login/options")
      .expect(200);
    const signedIn = await http()
      .post("/auth/passkeys/login")
      .set("Cookie", b.cookie)
      .send(a.passkey.authenticate(options.body as { challenge: string }, SITE))
      .expect(204);
    const me = await http()
      .get("/me")
      .set("Cookie", cookieOf(signedIn.headers["set-cookie"]))
      .expect(200);
    expect(me.body).toMatchObject({ memberId: a.adminId });
  });

  // The one write that crosses partnerships, on purpose: a phone has one
  // push address, so signing it in elsewhere must stop the old notices.
  // Only whoever has the exact address, which is the phone, can do it.
  it("moves a push address to whoever subscribes with that same address", async () => {
    const sessionsOf = async (endpoint: string) =>
      rows(sql`
        select session_id::text as value from push_subscriptions
        where endpoint = ${endpoint}
      `);
    const second = `${a.endpoint}-second`;
    await subscribe(await signIn(a.adminId), second).expect(204);

    await subscribe(b.cookie, a.endpoint).expect(204);

    const [holder] = await sessionsOf(a.endpoint);
    const bSessions = await rows(sql`
      select id::text as value from sessions where member_id = ${b.adminId}
    `);
    expect(await sessionsOf(a.endpoint)).toHaveLength(1);
    expect(bSessions).toContain(holder);
    expect(await sessionsOf(second)).toHaveLength(1);
  });
});
