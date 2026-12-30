import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerGuard } from "@nestjs/throttler";
import {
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
  await app?.close(); // Ends conn.db's pool and stops boss (the modules).
  await t?.stop();
});

const http = () => request(app.getHttpServer());

async function signIn(memberId: string): Promise<string> {
  const { token } = await createInvite(conn.db, { memberId, createdBy: null });
  const response = await http()
    .post(`/auth/invites/${token}/accept`)
    .expect(204);
  const [cookie] = response.headers["set-cookie"] as unknown as string[];
  return cookie!.split(";")[0]!;
}

async function seed(name: string, withProject = true) {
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
  if (!withProject) return { joao, leo, projectId: "" };
  const project = await createProject(conn.db, {
    partnershipId: p.id,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [joao, maria].map((memberId) => ({ memberId, weight: 1 })),
    actorId: null,
  });
  return { joao, leo, projectId: project.id };
}

const routes = [
  "/projects/current/reports/categories",
  "/projects/current/reports/monthly",
];

describe("the report routes", () => {
  it("answers both reports to a reader, in cents as text", async () => {
    const s = await seed("Obra Relatórios");
    const admin = await signIn(s.joao);
    await http()
      .post("/entries/in-kind-contributions")
      .set("Cookie", admin)
      .send({
        projectId: s.projectId,
        memberId: s.joao,
        amountCents: "3001",
        occurredOn: "2027-01-12",
      })
      .expect(201);
    const reader = await signIn(s.leo);
    const get = (path: string) =>
      http()
        .get(path)
        .set("Cookie", reader)
        .expect(200)
        .expect("Cache-Control", "no-store");

    expect((await get(routes[0]!)).body).toEqual({
      project: { id: s.projectId, name: "Casa" },
      categories: [],
      totalCents: "0",
      inKindCents: "3001",
    });
    expect((await get(routes[1]!)).body).toEqual({
      project: { id: s.projectId, name: "Casa" },
      months: [
        {
          month: "2027-01",
          expenseCents: "0",
          incomeCents: "0",
          inKindCents: "3001",
        },
      ],
    });
  });

  it.each(routes)("answers 404 on %s without a project", async (path) => {
    const s = await seed("Sem Projeto", false);
    const cookie = await signIn(s.joao);
    const response = await http().get(path).set("Cookie", cookie).expect(404);
    expect(response.body).toMatchObject({ message: "no_project" });
  });

  it.each(routes)("answers 401 on %s without a session", async (path) => {
    await http().get(path).expect(401);
  });
});
