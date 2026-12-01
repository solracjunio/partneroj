// The audit page: order, cursor, whose rows it shows and whom each one is
// about. What each action releases is in audit-details.test.ts; every real
// write read back, in audit-partnership.test.ts.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createChoice, renameChoice } from "./accounts-categories.js";
import { listAudit } from "./audit.js";
import { createInvite } from "./invites.js";
import { createPartnership } from "./partnerships.js";
import { auditLog, credentials, invites } from "./schema.js";
import {
  connectAsApp,
  startTestDatabase,
  type AppConnection,
  type TestDatabase,
} from "./testing.js";

let t: TestDatabase;
let app: AppConnection;
beforeAll(async () => {
  t = await startTestDatabase();
  app = await connectAsApp(t);
});
afterAll(async () => {
  await app?.db.$client.end();
  await t?.stop();
});

/** João and Maria: three audit rows, all written by the server. */
async function seed(name = "Obra Teste") {
  const p = await createPartnership(app.db, {
    name,
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
    ],
    actorId: null,
  });
  const [joao, maria] = p.members.map((m) => m.id);
  return {
    partnershipId: p.id,
    joao: joao!,
    maria: maria!,
    actor: { memberId: joao!, partnershipId: p.id },
  };
}

type Seed = Awaited<ReturnType<typeof seed>>;

const auditOf = (s: Seed, before?: string, limit = 30) =>
  listAudit(app.db, { partnershipId: s.partnershipId, before, limit });

/** A row as no writer of today would store it. */
async function insertRow(
  s: Seed,
  action: string,
  entityId: string,
  after: object | null = null,
) {
  await app.db.insert(auditLog).values({
    partnershipId: s.partnershipId,
    actorId: s.joao,
    action,
    entityId,
    after,
  });
}

describe("listAudit", () => {
  it("puts the newest first, with who did it, to what and the change", async () => {
    const s = await seed();
    const account = await createChoice(app.db, s.actor, "account", "Caixa");
    await renameChoice(app.db, s.actor, "account", account.id, "Banco");

    const { rows } = await auditOf(s);

    expect(rows.map((row) => row.action)).toEqual([
      "account.rename",
      "account.create",
      "member.create",
      "member.create",
      "partnership.create",
    ]);
    const { id, createdAt, ...rename } = rows[0]!;
    expect(id > rows[1]!.id).toBe(true);
    expect(createdAt).toBeInstanceOf(Date);
    expect(rename).toStrictEqual({
      action: "account.rename",
      actor: { id: s.joao, name: "João" },
      target: { kind: "account", name: "Banco" },
      before: { name: "Caixa" },
      after: { name: "Banco" },
    });
    // The name it had then stays in the change; the target is today's.
    expect(rows[1]).toMatchObject({
      target: { kind: "account", name: "Banco" },
      after: { name: "Caixa" },
    });
  });

  it("has no actor for what the server did", async () => {
    const s = await seed();
    const { rows } = await auditOf(s);
    expect(rows.map((row) => row.actor)).toEqual([null, null, null]);
  });

  it("keeps the event without naming an actor from another partnership", async () => {
    const ours = await seed();
    const theirs = await seed("Outra Obra");
    const [event] = await app.db
      .insert(auditLog)
      .values({
        partnershipId: ours.partnershipId,
        actorId: theirs.joao,
        action: "member.role_change",
        entityId: ours.maria,
        after: { role: "partner" },
      })
      .returning({ id: auditLog.id });

    expect((await auditOf(ours)).rows[0]).toMatchObject({
      id: event!.id,
      actor: null,
      target: { kind: "member", name: "Maria" },
      after: { role: "partner" },
    });
  });

  it("shows only who, when and what of an action it does not know", async () => {
    const s = await seed();
    await insertRow(s, "thing.unknown", s.maria, { name: "secreto" });

    const { rows } = await auditOf(s);

    const unknown: Partial<(typeof rows)[number]> = { ...rows[0]! };
    delete unknown.id;
    delete unknown.createdAt;
    expect(unknown).toStrictEqual({
      action: "thing.unknown",
      actor: { id: s.joao, name: "João" },
      target: null,
    });
  });

  it("pages by the last id, without repeating when a row comes in", async () => {
    const s = await seed();
    const all = (await auditOf(s)).rows.map((row) => row.id);

    const first = await auditOf(s, undefined, 2);
    expect(first.rows.map((row) => row.id)).toEqual(all.slice(0, 2));
    expect(first.next).toBe(all[1]);

    await createChoice(app.db, s.actor, "account", "Caixa");
    const second = await auditOf(s, first.next!, 2);
    expect(second.rows.map((row) => row.id)).toEqual(all.slice(2));
    expect(second.next).toBeNull();
  });

  it("has no next page when the rows end with the page", async () => {
    const s = await seed();
    const page = await auditOf(s, undefined, 3);
    expect(page.rows).toHaveLength(3);
    expect(page.next).toBeNull();
  });

  it("is empty before the first row", async () => {
    const s = await seed();
    expect(
      await auditOf(s, "00000000-0000-7000-8000-000000000000"),
    ).toStrictEqual({ rows: [], next: null });
  });

  it("never shows another partnership, whose id as cursor only moves it", async () => {
    const ours = await seed();
    const theirs = await seed("Outra Obra");
    const own = (await auditOf(ours)).rows.map((row) => row.id);
    expect(own).toHaveLength(3);

    // Theirs are newer than all of ours.
    const [newest] = (await auditOf(theirs)).rows;
    const page = await auditOf(ours, newest!.id);
    expect(page.rows.map((row) => row.id)).toEqual(own);
  });

  it.each([
    { action: "member.role_change", source: "member" },
    { action: "invite.accept", source: "invite" },
    { action: "credential.login", source: "credential" },
    { action: "account.archive", source: "account" },
    { action: "category.archive", source: "category" },
  ] as const)(
    "names no target of another partnership, for a $source",
    async ({ action, source }) => {
      const ours = await seed();
      const theirs = await seed("Outra Obra");
      const [credential] = await t.db
        .insert(credentials)
        .values({
          memberId: theirs.maria,
          credentialId: randomUUID(),
          publicKey: "key",
        })
        .returning({ id: credentials.id });
      await createInvite(app.db, { memberId: theirs.maria, createdBy: null });
      const [invite] = await t.db
        .select({ id: invites.id })
        .from(invites)
        .where(eq(invites.memberId, theirs.maria));
      const entities = {
        member: theirs.maria,
        invite: invite!.id,
        credential: credential!.id,
        account: (await createChoice(app.db, theirs.actor, "account", "Deles"))
          .id,
        category: (
          await createChoice(app.db, theirs.actor, "category", "Deles")
        ).id,
      };
      // The same entity is named in its own partnership.
      await insertRow(theirs, action, entities[source]);
      await insertRow(ours, action, entities[source]);

      expect((await auditOf(theirs)).rows[0]!.target).not.toBeNull();
      expect((await auditOf(ours)).rows[0]!.target).toBeNull();
    },
  );
});
