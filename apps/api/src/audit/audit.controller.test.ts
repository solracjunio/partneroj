import "reflect-metadata";

import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { AuditResponse } from "@partneroj/contracts";
import { auditLog, createInvite, createPartnership } from "@partneroj/db";
import {
  type AppConnection,
  connectAsApp,
  startTestDatabase,
  type TestDatabase,
} from "@partneroj/db/testing";
import { desc, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../app.module.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { RECEIPT_STORAGE } from "../receipts/storage.js";

type App = Parameters<typeof request>[0];

let t: TestDatabase;
let conn: AppConnection;
let app: INestApplication<App>;

beforeAll(async () => {
  t = await startTestDatabase();
  conn = await connectAsApp(t);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue(conn.db)
    .overrideProvider(JOB_QUEUE)
    .useValue({ stop: async () => {} })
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

async function seed(name = "Obra Teste") {
  const p = await createPartnership(conn.db, {
    name,
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
      { name: "Leo", role: "reader" },
    ],
    actorId: null,
  });
  const [joao, , leo] = p.members.map((m) => m.id);
  return { partnershipId: p.id, joao: joao!, leo: leo! };
}

async function signIn(memberId: string) {
  const { token } = await createInvite(conn.db, { memberId, createdBy: null });
  const response = await http()
    .post(`/auth/invites/${token}/accept`)
    .expect(204);
  const [cookie] = response.headers["set-cookie"] as unknown as string[];
  return cookie!.split(";")[0]!;
}

async function auditIds(partnershipId: string) {
  const rows = await conn.db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(eq(auditLog.partnershipId, partnershipId))
    .orderBy(desc(auditLog.id));
  return rows.map(({ id }) => id);
}

describe("GET /audit", () => {
  it("answers 401 without a session", async () => {
    await http().get("/audit").expect(401);
  });

  it("answers 400 for a malformed cursor without echoing it", async () => {
    const { leo } = await seed();
    const cookie = await signIn(leo);
    const response = await http()
      .get("/audit?before=not-a-uuid")
      .set("Cookie", cookie)
      .expect(400);
    expect(response.body).toStrictEqual({
      message: "invalid_body",
      fields: ["before"],
    });
  });

  it("lets a reader see only the released details, with amounts as strings", async () => {
    const s = await seed();
    const cookie = await signIn(s.leo);
    const [entry] = await conn.db
      .insert(auditLog)
      .values({
        partnershipId: s.partnershipId,
        actorId: s.joao,
        action: "entry.reverse",
        entityId: randomUUID(),
        before: { amount: "0", device: "private device" },
        after: {
          amount: "-15000",
          description: "cimento",
          reversalReason: "em dobro",
          sha256: "private hash",
        },
      })
      .returning({ id: auditLog.id, at: auditLog.createdAt });

    const response = await http()
      .get("/audit")
      .set("Cookie", cookie)
      .expect("Cache-Control", "no-store")
      .expect(200);
    const body = response.body as AuditResponse;
    expect(body.next).toBeNull();
    expect(body.items[0]).toStrictEqual({
      id: entry!.id,
      action: "entry.reverse",
      at: entry!.at.toISOString(),
      actor: { name: "João" },
      target: null,
      before: { amountCents: "0" },
      after: {
        amountCents: "-15000",
        description: "cimento",
        reversalReason: "em dobro",
      },
    });
    const leo = body.items.find(
      (item) => item.action === "member.create" && item.target?.name === "Leo",
    );
    expect(leo?.target).toStrictEqual({ kind: "member", name: "Leo" });
    expect(leo?.after).toStrictEqual({ name: "Leo", role: "reader" });
    const partnership = body.items.find(
      (item) => item.action === "partnership.create",
    );
    expect(partnership?.after).toStrictEqual({
      name: "Obra Teste",
      entryBallotRule: "majority",
    });
  });

  it("shows an unknown action without a target or raw details", async () => {
    const s = await seed();
    const cookie = await signIn(s.leo);
    const [unknown] = await conn.db
      .insert(auditLog)
      .values({
        partnershipId: s.partnershipId,
        action: "future.action",
        entityId: s.joao,
        before: { name: "private" },
        after: { name: "still private" },
      })
      .returning({ id: auditLog.id, at: auditLog.createdAt });

    const response = await http()
      .get("/audit")
      .set("Cookie", cookie)
      .expect(200);
    expect((response.body as AuditResponse).items[0]).toStrictEqual({
      id: unknown!.id,
      action: "future.action",
      at: unknown!.at.toISOString(),
      actor: null,
      target: null,
    });
  });

  it("uses only the session partnership, even with another partnership's cursor", async () => {
    const ours = await seed();
    const cookie = await signIn(ours.leo);
    const theirs = await seed("Outra Obra");
    const [foreignCursor] = await auditIds(theirs.partnershipId);

    const response = await http()
      .get("/audit")
      .query({ before: foreignCursor, partnershipId: theirs.partnershipId })
      .set("Cookie", cookie)
      .expect(200);
    const body = response.body as AuditResponse;
    expect(body.items.map(({ id }) => id)).toEqual(
      await auditIds(ours.partnershipId),
    );
    expect(body.next).toBeNull();
  });

  it("returns up to 30 records with an exclusive cursor and no next on the last page", async () => {
    const s = await seed();
    const cookie = await signIn(s.leo);
    const getPage = (query: { before?: string; limit?: number } = {}) =>
      http().get("/audit").query(query).set("Cookie", cookie).expect(200);
    const row = () => ({
      partnershipId: s.partnershipId,
      action: "future.action",
      entityId: randomUUID(),
    });
    const count = (await auditIds(s.partnershipId)).length;
    await conn.db
      .insert(auditLog)
      .values(Array.from({ length: 30 - count }, row));

    const full = (await getPage()).body as AuditResponse;
    expect(full.items).toHaveLength(30);
    expect(full.next).toBeNull();

    await conn.db.insert(auditLog).values(row());
    const ids = await auditIds(s.partnershipId);
    const first = (await getPage({ limit: 1 })).body as AuditResponse;
    expect(first.items.map(({ id }) => id)).toEqual(ids.slice(0, 30));
    expect(first.next).toBe(ids[29]);
    const second = (await getPage({ before: first.next! }))
      .body as AuditResponse;
    expect(second.items.map(({ id }) => id)).toEqual(ids.slice(30));
    expect(second.next).toBeNull();

    const empty = await getPage({ before: second.items[0]!.id });
    expect(empty.body).toStrictEqual({ items: [], next: null });
  });
});
