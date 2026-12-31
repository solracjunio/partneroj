import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, it } from "vitest";

import { AppModule } from "../app.module.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { RECEIPT_STORAGE } from "../receipts/storage.js";

// The HTTP server type supertest accepts (its "supertest/types" subpath is not exported).
type App = Parameters<typeof request>[0];

let app: INestApplication<App>;

beforeAll(async () => {
  // Neither route gets as far as the database: it doesn't exist.
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue({ $client: { end: () => Promise.resolve() } })
    .overrideProvider(JOB_QUEUE)
    .useValue({ stop: () => Promise.resolve() })
    .overrideProvider(RECEIPT_STORAGE)
    .useValue({})
    .compile();
  app = moduleRef.createNestApplication();
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

describe("without DEMO_MODE", () => {
  it("has no demo routes", async () => {
    await request(app.getHttpServer()).get("/demo").expect(404);
    await request(app.getHttpServer()).post("/auth/demo/enter").expect(404);
  });
});
