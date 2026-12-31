import "reflect-metadata";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { installJobQueue, type PgBoss, startJobQueue } from "@partneroj/db";
import {
  type AppConnection,
  connectAsApp,
  startTestDatabase,
  type TestDatabase,
} from "@partneroj/db/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DATABASE } from "../database/database.module.js";
import { configureHttp } from "../http.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { DiskStorage, RECEIPT_STORAGE } from "../receipts/storage.js";

// The HTTP server type supertest accepts (its "supertest/types" subpath is not exported).
type App = Parameters<typeof request>[0];

let t: TestDatabase;
let conn: AppConnection;
let boss: PgBoss;
let root: string;
let app: NestExpressApplication & INestApplication<App>;
const dailyLimit = { max: 200 };

beforeAll(async () => {
  vi.stubEnv("DEMO_MODE", "true");
  vi.stubEnv("PUBLIC_URL", "http://localhost:5173");
  t = await startTestDatabase();
  await installJobQueue(t.connectionString);
  conn = await connectAsApp(t);
  boss = await startJobQueue(conn.connectionString, { sendOnly: true });
  root = await mkdtemp(join(tmpdir(), "demo-api-"));
  // Imported here: the module reads DEMO_MODE as it loads.
  const { AppModule } = await import("../app.module.js");
  const { DEMO_DAILY_LIMIT } = await import("./demo.controller.js");
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue(conn.db)
    .overrideProvider(JOB_QUEUE)
    .useValue(boss)
    .overrideProvider(RECEIPT_STORAGE)
    .useValue(new DiskStorage(root))
    .overrideProvider(DEMO_DAILY_LIMIT)
    .useValue(dailyLimit)
    .compile();
  app = moduleRef.createNestApplication();
  configureHttp(app);
  await app.listen(0);
});

afterAll(async () => {
  await app?.close();
  await t?.stop();
  await rm(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const http = () => request(app.getHttpServer());

// One address per caller, so a test's taps don't use up another's limit.
let callers = 0;
const nextAddress = () => `203.0.113.${++callers}`;

async function enter(address = nextAddress()): Promise<string> {
  const response = await http()
    .post("/auth/demo/enter")
    .set("X-Forwarded-For", address)
    .expect(204);
  const [first] = response.headers["set-cookie"] as unknown as string[];
  return first!.split(";")[0]!;
}

const get = (path: string, cookie: string) =>
  http().get(path).set("Cookie", cookie).expect(200);

interface Feed {
  items: { entry: { id: string } | null }[];
}

const entryIds = async (cookie: string) =>
  ((await get("/activities", cookie)).body as Feed).items.flatMap((item) =>
    item.entry === null ? [] : [item.entry.id],
  );

describe("demo mode", () => {
  it("says it is a demo", async () => {
    await http().get("/demo").expect(200, { demo: true });
  });

  it("signs a visitor in as a partner of a new Obra Exemplo", async () => {
    const cookie = await enter();

    expect((await get("/me", cookie)).body).toMatchObject({
      name: "Visitante",
      role: "partner",
      demo: true,
    });
    expect((await get("/projects/current", cookie)).body).toMatchObject({
      receiptsOff: true,
    });
  });

  it("gives each visitor entries no other sees", async () => {
    const first = await entryIds(await enter());
    const second = await entryIds(await enter());

    expect(first.length).toBeGreaterThan(0);
    expect(second.length).toBeGreaterThan(0);
    expect(second.filter((id) => first.includes(id))).toEqual([]);
  });

  it("shows the seeded receipts but takes no file", async () => {
    const cookie = await enter();
    const details = await Promise.all(
      (await entryIds(cookie)).map(
        async (id) =>
          (await get(`/entries/${id}`, cookie)).body as {
            id: string;
            receipts: { id: string }[];
            canAddReceipt: boolean;
          },
      ),
    );
    const withReceipt = details.find((d) => d.receipts.length > 0)!;

    await get(`/receipts/${withReceipt.receipts[0]!.id}`, cookie);
    expect(details.every((d) => !d.canAddReceipt)).toBe(true);
    await http()
      .post(`/entries/${withReceipt.id}/receipts`)
      .set("Cookie", cookie)
      .send(Buffer.from("x"))
      .expect(403);
  });

  it.each([
    ["post", "/auth/passkeys/register/options"],
    ["post", "/auth/passkeys/register"],
    ["put", "/notifications/subscription"],
  ] as const)("refuses %s %s", async (method, path) => {
    const cookie = await enter();
    const response = await http()
      [method](path)
      .set("Cookie", cookie)
      .send({})
      .expect(403);

    expect(response.body).toMatchObject({ message: "disabled_in_demo" });
  });

  it("limits how often one address enters", async () => {
    const address = nextAddress();
    for (let i = 0; i < 5; i++) await enter(address);

    await http()
      .post("/auth/demo/enter")
      .set("X-Forwarded-For", address)
      .expect(429);
  });

  it("stops creating partnerships at the day's limit", async () => {
    dailyLimit.max = 0;
    const response = await http()
      .post("/auth/demo/enter")
      .set("X-Forwarded-For", nextAddress())
      .expect(429);

    expect(response.body).toMatchObject({ message: "demo_daily_limit" });
  });
});
