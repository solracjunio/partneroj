// "Auditoria": a partnership's audit rows, newest first, each with only the
// fields its action releases (audit-details.ts).
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import {
  auditDetails,
  auditTargetSource,
  type AuditDetails,
  type AuditTargetSource,
} from "./audit-details.js";
import type { Database } from "./client.js";
import {
  accounts,
  auditLog,
  categories,
  credentials,
  invites,
  members,
} from "./schema.js";

/** Who or what a row is about, by today's name. */
export interface AuditTarget {
  kind: "member" | "account" | "category";
  name: string;
}

export interface AuditRow extends AuditDetails {
  id: string;
  action: string;
  createdAt: Date;
  /** Null when no actor from this partnership is known. */
  actor: { id: string; name: string } | null;
  target: AuditTarget | null;
}

export interface AuditPage {
  rows: AuditRow[];
  /** The `before` of the next page, or null on the last one. */
  next: string | null;
}

interface Lookup {
  kind: AuditTarget["kind"];
  /** The names behind these entity ids, only of this partnership. */
  find: (
    db: Database,
    partnershipId: string,
    ids: string[],
  ) => Promise<{ id: string; name: string }[]>;
}

// The entity id has no foreign key: which table it points to depends on the
// action.
const lookups: Record<AuditTargetSource, Lookup> = {
  member: {
    kind: "member",
    find: (db, partnershipId, ids) =>
      db
        .select({ id: members.id, name: members.name })
        .from(members)
        .where(
          and(
            eq(members.partnershipId, partnershipId),
            inArray(members.id, ids),
          ),
        ),
  },
  invite: {
    kind: "member",
    find: (db, partnershipId, ids) =>
      db
        .select({ id: invites.id, name: members.name })
        .from(invites)
        .innerJoin(members, eq(members.id, invites.memberId))
        .where(
          and(
            eq(members.partnershipId, partnershipId),
            inArray(invites.id, ids),
          ),
        ),
  },
  credential: {
    kind: "member",
    find: (db, partnershipId, ids) =>
      db
        .select({ id: credentials.id, name: members.name })
        .from(credentials)
        .innerJoin(members, eq(members.id, credentials.memberId))
        .where(
          and(
            eq(members.partnershipId, partnershipId),
            inArray(credentials.id, ids),
          ),
        ),
  },
  account: {
    kind: "account",
    find: (db, partnershipId, ids) =>
      db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .where(
          and(
            eq(accounts.partnershipId, partnershipId),
            inArray(accounts.id, ids),
          ),
        ),
  },
  category: {
    kind: "category",
    find: (db, partnershipId, ids) =>
      db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(
          and(
            eq(categories.partnershipId, partnershipId),
            inArray(categories.id, ids),
          ),
        ),
  },
};

/** The table and the id: an id is looked up only where its action points. */
const targetKey = (source: AuditTargetSource | null, entityId: string) =>
  `${source} ${entityId}`;

/** The targets of a page's rows, with one query per table they point to. */
async function findTargets(
  db: Database,
  partnershipId: string,
  page: { action: string; entityId: string }[],
): Promise<Map<string, AuditTarget>> {
  const targets = new Map<string, AuditTarget>();
  for (const source of Object.keys(lookups) as AuditTargetSource[]) {
    const ids = page
      .filter((row) => auditTargetSource(row.action) === source)
      .map((row) => row.entityId);
    // Only saves the round trip: an empty `inArray` would match nothing.
    if (ids.length === 0) continue;
    const { kind, find } = lookups[source];
    for (const { id, name } of await find(db, partnershipId, ids)) {
      targets.set(targetKey(source, id), { kind, name });
    }
  }
  return targets;
}

/**
 * One page of the audit of the reader's partnership, paged as the feed
 * (listFeed): `before` is the id of the last row of the previous page, and
 * the partnership is a WHERE of the query, taken from the session. Whole
 * `before`/`after` values and the entity id never leave this function.
 */
export async function listAudit(
  db: Database,
  input: {
    partnershipId: string;
    before?: string | undefined;
    limit: number;
  },
): Promise<AuditPage> {
  const found = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      createdAt: auditLog.createdAt,
      actorId: members.id,
      actorName: members.name,
      entityId: auditLog.entityId,
      before: auditLog.before,
      after: auditLog.after,
    })
    .from(auditLog)
    .leftJoin(
      members,
      and(
        eq(members.id, auditLog.actorId),
        eq(members.partnershipId, auditLog.partnershipId),
      ),
    )
    .where(
      and(
        eq(auditLog.partnershipId, input.partnershipId),
        input.before === undefined ? undefined : lt(auditLog.id, input.before),
      ),
    )
    .orderBy(desc(auditLog.id))
    // One more than the page: if it comes, there is a next page.
    .limit(input.limit + 1);

  const page = found.slice(0, input.limit);
  const targets = await findTargets(db, input.partnershipId, page);
  const rows = page.map((r): AuditRow => ({
    id: r.id,
    action: r.action,
    createdAt: r.createdAt,
    actor: r.actorId === null ? null : { id: r.actorId, name: r.actorName! },
    target:
      targets.get(targetKey(auditTargetSource(r.action), r.entityId)) ?? null,
    ...auditDetails(r.action, r.before, r.after),
  }));
  const next = found.length > input.limit ? page.at(-1)!.id : null;
  return { rows, next };
}
