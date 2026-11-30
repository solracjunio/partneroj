// Migration 0019 gives each audit row its partnership. The rows already
// there are found through the entity each action is about. It is the
// "expand" step of two: the column still takes null, so the code before
// it goes on writing; a later migration makes it mandatory.
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql, type SQL } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "./client.js";
import { migrationsFolder, runMigrations } from "./migrate.js";
import {
  pgErrorCode,
  startTestDatabase,
  type TestDatabase,
} from "./testing.js";

const started: TestDatabase[] = [];
const folders: string[] = [];
afterAll(async () => {
  await Promise.all(started.map((t) => t.stop()));
  await Promise.all(folders.map((f) => rm(f, { recursive: true })));
});

/** Migrates to the schema just before 0019. */
async function migrateBefore(db: Database): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), "partneroj-drizzle-"));
  folders.push(folder);
  await cp(migrationsFolder, folder, { recursive: true });
  const path = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(path, "utf8")) as {
    entries: { idx: number }[];
  };
  journal.entries = journal.entries.filter((entry) => entry.idx < 19);
  await writeFile(path, JSON.stringify(journal));
  await migrate(db, { migrationsFolder: folder });
}

async function oldDatabase(): Promise<TestDatabase> {
  const t = await startTestDatabase(migrateBefore);
  started.push(t);
  return t;
}

/** Runs an INSERT ... RETURNING id. */
async function insert(db: Database, query: SQL): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(query);
  return rows[0]!.id;
}

/**
 * One partnership with one of each audited thing, written in SQL because
 * the code of today no longer fits the old schema. Returns each action
 * with the id it is about.
 */
async function seedPartnership(db: Database, name: string) {
  const partnership = await insert(
    db,
    sql`insert into partnerships (name) values (${name}) returning id`,
  );
  const member = await insert(
    db,
    sql`insert into members (partnership_id, name, role)
      values (${partnership}, 'João', 'admin') returning id`,
  );
  const project = await insert(
    db,
    sql`insert into projects (partnership_id, name, kind, starts_on)
      values (${partnership}, 'Casa', 'construction', '2027-01-11')
      returning id`,
  );
  const category = await insert(
    db,
    sql`insert into categories (partnership_id, name)
      values (${partnership}, 'Material') returning id`,
  );
  const account = await insert(
    db,
    sql`insert into accounts (partnership_id, name)
      values (${partnership}, 'Caixa') returning id`,
  );
  const entry = await insert(
    db,
    sql`insert into entries (project_id, type, amount, occurred_on,
        accrual_on, from_member_id, category_id, author_id, source)
      values (${project}, 'expense', 100, '2027-01-12', '2027-01-12',
        ${member}, ${category}, ${member}, 'app') returning id`,
  );
  const reversal = await insert(
    db,
    sql`insert into entries (project_id, type, amount, occurred_on,
        accrual_on, from_member_id, category_id, author_id, source,
        reversal_of, reversal_reason)
      values (${project}, 'expense', -100, '2027-01-12', '2027-01-12',
        ${member}, ${category}, ${member}, 'app', ${entry}, 'Repetido')
      returning id`,
  );
  const receipt = await insert(
    db,
    sql`insert into receipts (entry_id, storage_key, content_type,
        size_bytes, sha256, uploaded_by)
      values (${entry}, ${`${name}.jpg`}, 'image/jpeg', 10,
        ${"a".repeat(64)}, ${member}) returning id`,
  );
  const invite = await insert(
    db,
    sql`insert into invites (member_id, token_hash, expires_at)
      values (${member}, ${`invite-${name}`}, now() + interval '1 day')
      returning id`,
  );
  const credential = await insert(
    db,
    sql`insert into credentials (member_id, credential_id, public_key)
      values (${member}, ${`credential-${name}`}, 'key') returning id`,
  );

  const about: [string, string][] = [
    ["partnership.create", partnership],
    ["partnership.set_entry_ballot_rule", partnership],
    ["member.create", member],
    ["member.emergency_create", member],
    ["member.role_change", member],
    ["member_access.revoke", member],
    // Written until #120 replaced it with member_access.revoke; those
    // rows stay, as every audit row does.
    ["session.revoke", member],
    ["project.create", project],
    ["category.create", category],
    ["category.rename", category],
    ["category.archive", category],
    ["category.restore", category],
    ["account.create", account],
    ["account.rename", account],
    ["account.archive", account],
    ["account.restore", account],
    ["entry.record", entry],
    ["entry.reverse", reversal],
    ["receipt.add", receipt],
    ["invite.create", invite],
    ["invite.accept", invite],
    ["credential.register", credential],
    ["credential.login", credential],
  ];
  for (const [action, entity] of about) {
    await db.execute(
      sql`insert into audit_log (action, entity_id)
        values (${action}, ${entity})`,
    );
  }
  return { partnership, actions: about.map(([action]) => action) };
}

// Each test starts its own Postgres: a migration only runs once on each.
const options = { timeout: 120_000 };

describe("migration 0019, the partnership of each audit row", options, () => {
  it("fills it for the rows already there, through their entity", async () => {
    const t = await oldDatabase();
    const first = await seedPartnership(t.db, "Primeira");
    const second = await seedPartnership(t.db, "Segunda");

    await runMigrations(t.db);

    const { rows } = await t.db.execute<{
      action: string;
      partnership_id: string;
    }>(sql`select action, partnership_id from audit_log`);
    const line = (action: string, partnership: string) =>
      `${partnership} ${action}`;
    expect(rows.map((r) => line(r.action, r.partnership_id)).sort()).toEqual(
      [first, second]
        .flatMap(({ partnership, actions }) =>
          actions.map((action) => line(action, partnership)),
        )
        .sort(),
    );
    // The migration turns the insert-only guard off to fill the rows.
    const change = t.db.execute(sql`update audit_log set after = null`);
    expect(await pgErrorCode(change)).toBe("23001");
  });

  it("leaves an action it doesn't know without one, and goes on", async () => {
    const t = await oldDatabase();
    const { partnership } = await seedPartnership(t.db, "Primeira");
    await t.db.execute(
      sql`insert into audit_log (action, entity_id)
        values ('thing.unknown', ${partnership})`,
    );

    await runMigrations(t.db);

    const { rows } = await t.db.execute(
      sql`select action from audit_log where partnership_id is null`,
    );
    expect(rows).toEqual([{ action: "thing.unknown" }]);
  });

  // A rollback, or the old API still up during a deploy.
  it("still takes a row from the code before it", async () => {
    const t = await oldDatabase();
    await runMigrations(t.db);

    const old = t.db.execute(
      sql`insert into audit_log (action, entity_id)
        values ('entry.record', uuidv7())`,
    );

    expect(await pgErrorCode(old)).toBe("no error");
  });
});
