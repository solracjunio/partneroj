// Every write that audits stores whose audit it is, and reading it back
// releases only what each action lists. One partnership goes through all of
// the writes, while another one sits beside it.
import { randomUUID } from "node:crypto";
import { eq, ne } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveChoice,
  createChoice,
  renameChoice,
  restoreChoice,
} from "./accounts-categories.js";
import { listAudit } from "./audit.js";
import { createEmergencyInvite } from "./emergency-invites.js";
import { recordExpense } from "./expenses.js";
import { acceptInvite, createInvite, inviteMember } from "./invites.js";
import { installJobQueue, startJobQueue } from "./jobs.js";
import { revokeAccess } from "./member-access.js";
import { changeRole } from "./member-roles.js";
import { createPartnership, setEntryBallotRule } from "./partnerships.js";
import {
  createChallenge,
  registerPasskey,
  signInWithPasskey,
} from "./passkeys.js";
import { addCategories, createProject } from "./projects.js";
import { addReceipt } from "./receipts.js";
import { reverseEntry } from "./reversals.js";
import { auditLog, categories, sessions } from "./schema.js";
import {
  connectAsApp,
  startTestDatabase,
  type AppConnection,
  type TestDatabase,
} from "./testing.js";

const device = { device: "Aparelho Teste", browser: "Navegador Teste" };
const sha256 = "a".repeat(64);

let t: TestDatabase;
let app: AppConnection;
let boss: PgBoss;
beforeAll(async () => {
  t = await startTestDatabase();
  await installJobQueue(t.connectionString);
  app = await connectAsApp(t);
  boss = await startJobQueue(app.connectionString, { sendOnly: true });
});
afterAll(async () => {
  await boss?.stop({ graceful: false });
  await app?.db.$client.end();
  await t?.stop();
});

function partnership(name: string) {
  return createPartnership(app.db, {
    name,
    members: [
      { name: "João", role: "admin" },
      { name: "Maria", role: "admin" },
      { name: "Ana", role: "admin" },
    ],
    actorId: null,
  });
}

/** Runs every audited write of the app and of the server on a partnership. */
async function doEverything(p: Awaited<ReturnType<typeof partnership>>) {
  const [joao, maria, ana] = p.members.map((m) => m.id);
  const partnershipId = p.id;
  const actor = { memberId: joao!, partnershipId };

  await setEntryBallotRule(app.db, {
    partnershipId,
    rule: "unanimity",
    actorId: null,
  });
  const project = await createProject(app.db, {
    partnershipId,
    name: "Casa",
    kind: "construction",
    startsOn: "2027-01-11",
    weights: [
      { memberId: joao!, weight: 1 },
      { memberId: maria!, weight: 1 },
    ],
    actorId: null,
  });
  await addCategories(app.db, {
    partnershipId,
    names: ["Material"],
    actorId: null,
  });
  for (const kind of ["account", "category"] as const) {
    const choice = await createChoice(app.db, actor, kind, "Novo");
    await renameChoice(app.db, actor, kind, choice.id, "Outro");
    await archiveChoice(app.db, actor, kind, choice.id);
    await restoreChoice(app.db, actor, kind, choice.id);
  }

  const [category] = await t.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.partnershipId, partnershipId));
  const entry = await recordExpense(app.db, boss, actor, {
    projectId: project.id,
    amount: 15000n,
    categoryId: category!.id,
    occurredOn: "2027-01-12",
    description: "cimento",
  });
  await addReceipt(app.db, {
    entryId: entry.id,
    partnershipId,
    uploadedBy: joao!,
    storageKey: `receipts/${entry.id}.jpg`,
    contentType: "image/jpeg",
    sizeBytes: 1234,
    sha256,
  });
  await reverseEntry(app.db, boss, actor, {
    entryId: entry.id,
    reason: "Repetido",
  });

  // The server's invite and the admin's go through the same insert.
  const first = await createInvite(app.db, {
    memberId: maria!,
    createdBy: null,
  });
  await acceptInvite(app.db, first.token, device);
  await inviteMember(app.db, {
    actorId: joao!,
    partnershipId,
    memberId: ana!,
  });
  const [session] = await t.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.memberId, maria!));
  const credentialId = randomUUID().replaceAll("-", "");
  await registerPasskey(app.db, {
    sessionId: session!.id,
    challenge: await createChallenge(app.db, {
      purpose: "register",
      sessionId: session!.id,
    }),
    credential: { credentialId, publicKey: "key", counter: 0, transports: [] },
  });
  await signInWithPasskey(app.db, {
    challenge: await createChallenge(app.db, { purpose: "login" }),
    credentialId,
    counter: 0,
    device,
  });

  await revokeAccess(app.db, {
    actorId: joao!,
    partnershipId,
    memberId: maria!,
  });
  await changeRole(app.db, boss, {
    actorId: joao!,
    partnershipId,
    memberId: ana!,
    role: "partner",
  });
  await createEmergencyInvite(app.db, boss, { partnershipId, name: "Eva" });
  return { credentialId };
}

describe("the partnership of each audit row", () => {
  it("is the one the change was made in, for every action", async () => {
    // Created first, so a write that picked just any partnership shows.
    const other = await partnership("Outra Obra");
    const ours = await partnership("Obra Teste");
    await doEverything(ours);

    const rows = await t.db
      .select()
      .from(auditLog)
      .where(ne(auditLog.partnershipId, other.id));
    expect(new Set(rows.map((row) => row.partnershipId))).toEqual(
      new Set([ours.id]),
    );
    // Nothing of ours leaked to the other: it has only its creation.
    const theirs = await t.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.partnershipId, other.id));
    expect(theirs.map((row) => row.action).sort()).toEqual([
      "member.create",
      "member.create",
      "member.create",
      "partnership.create",
    ]);
    expect([...new Set(rows.map((row) => row.action))].sort()).toEqual([
      "account.archive",
      "account.create",
      "account.rename",
      "account.restore",
      "category.archive",
      "category.create",
      "category.rename",
      "category.restore",
      "credential.login",
      "credential.register",
      "entry.record",
      "entry.reverse",
      "invite.accept",
      "invite.create",
      "member.create",
      "member.emergency_create",
      "member.role_change",
      "member_access.revoke",
      "partnership.create",
      "partnership.set_entry_ballot_rule",
      "project.create",
      "receipt.add",
    ]);
  });
});

const about = (kind: "member" | "account" | "category", name: string) => ({
  target: { kind, name },
});
const joined = (name: string) => ({
  action: "member.create",
  ...about("member", name),
  after: { name, role: "admin" },
});
/** The four writes of an account or a category, oldest first. */
const choiceHistory = (kind: "account" | "category") => [
  {
    action: `${kind}.create`,
    ...about(kind, "Outro"),
    after: { name: "Novo" },
  },
  {
    action: `${kind}.rename`,
    ...about(kind, "Outro"),
    before: { name: "Novo" },
    after: { name: "Outro" },
  },
  { action: `${kind}.archive`, ...about(kind, "Outro") },
  { action: `${kind}.restore`, ...about(kind, "Outro") },
];
const bare = (action: string, name: string) => ({
  action,
  ...about("member", name),
});

describe("the audit read back after every write", () => {
  it("names each row's target and releases only its listed fields", async () => {
    const p = await partnership("Obra Lida");
    const { credentialId } = await doEverything(p);

    const page = await listAudit(app.db, { partnershipId: p.id, limit: 100 });

    // Who and when are covered in audit.test.ts.
    const oldestFirst = page.rows
      .map((row) => {
        const shown: Partial<typeof row> = { ...row };
        delete shown.id;
        delete shown.createdAt;
        delete shown.actor;
        return shown;
      })
      .reverse();
    expect(oldestFirst).toStrictEqual([
      {
        action: "partnership.create",
        target: null,
        after: { name: "Obra Lida", entryBallotRule: "majority" },
      },
      joined("João"),
      joined("Maria"),
      joined("Ana"),
      {
        action: "partnership.set_entry_ballot_rule",
        target: null,
        before: { entryBallotRule: "majority" },
        after: { entryBallotRule: "unanimity" },
      },
      { action: "project.create", target: null, after: { name: "Casa" } },
      {
        action: "category.create",
        ...about("category", "Material"),
        after: { name: "Material" },
      },
      ...choiceHistory("account"),
      ...choiceHistory("category"),
      {
        action: "entry.record",
        target: null,
        after: { amount: 15000n, description: "cimento" },
      },
      { action: "receipt.add", target: null },
      {
        action: "entry.reverse",
        target: null,
        after: {
          amount: -15000n,
          description: "cimento",
          reversalReason: "Repetido",
        },
      },
      bare("invite.create", "Maria"),
      bare("invite.accept", "Maria"),
      bare("invite.create", "Ana"),
      bare("credential.register", "Maria"),
      bare("credential.login", "Maria"),
      bare("member_access.revoke", "Maria"),
      {
        action: "member.role_change",
        ...about("member", "Ana"),
        before: { role: "admin" },
        after: { role: "partner" },
      },
      {
        action: "member.emergency_create",
        ...about("member", "Eva"),
        after: { name: "Eva", role: "admin" },
      },
      bare("invite.create", "Eva"),
    ]);

    // Nothing the rows store beyond that comes out: no hash, no passkey or
    // device, and no id besides the row's own and its actor's.
    const sent = JSON.stringify(page, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    for (const secret of [
      sha256,
      credentialId,
      device.device,
      device.browser,
    ]) {
      expect(sent).not.toContain(secret);
    }
    const allowed = new Set(
      page.rows.flatMap((row) => [row.id, row.actor?.id]),
    );
    const uuids = sent.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g)!;
    expect(uuids.filter((uuid) => !allowed.has(uuid))).toEqual([]);
  });
});
