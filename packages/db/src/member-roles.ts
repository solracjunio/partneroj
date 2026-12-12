// A member's role between partner and admin (plan section 2). Both vote,
// so an admin changes it alone; a reader's role changes who votes and
// takes a ballot (block 4).
//
// Take the partnership lock before the admins' rows so period closing
// sees a stable actor role. changeRole holds every admin of the
// partnership FOR UPDATE, in id order, so two changes at once never
// deadlock. The actor is one of them, so any two changes in a
// partnership wait on each other; holding the member changed adds
// nothing. The lock only orders them; the
// check after it decides. It reads again in a new statement because the
// locking one, after its wait, rechecks only the rows it had found: an
// admin demoted meanwhile drops out, but one promoted meanwhile is not
// there. Counting from it would refuse a change that leaves 2 admins.
import { and, asc, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import type { Database } from "./client.js";
import { queueRoleChangeNotification, type Transaction } from "./jobs.js";
import { lockPartnership } from "./partnership-lock.js";
import { MIN_ADMINS } from "./partnerships.js";
import { activities, auditLog, members } from "./schema.js";

/** Acquires the admin locks after the caller has locked the partnership. */
async function lockAdmins(tx: Transaction, partnershipId: string) {
  const adminsOf = and(
    eq(members.partnershipId, partnershipId),
    eq(members.role, "admin"),
  );
  await tx
    .select({ id: members.id })
    .from(members)
    .where(adminsOf)
    .orderBy(asc(members.id))
    .for("update");
  return tx.select({ id: members.id }).from(members).where(adminsOf);
}

export function memberBallotRole(
  targetWasVoter: boolean,
): "partner" | "reader" {
  return targetWasVoter ? "reader" : "partner";
}

/** Applies the frozen direction under the partnership lock; never toggles. */
export async function applyMemberBallotRole(
  tx: Transaction,
  partnershipId: string,
  memberId: string,
  role: ReturnType<typeof memberBallotRole>,
): Promise<"member-role-changed" | "too-few-admins" | null> {
  const admins = await lockAdmins(tx, partnershipId);
  const [member] = await tx
    .select({ role: members.role })
    .from(members)
    .where(
      and(eq(members.partnershipId, partnershipId), eq(members.id, memberId)),
    );
  if (
    member === undefined ||
    (member.role === "reader") !== (role === "partner")
  ) {
    return "member-role-changed";
  }
  if (member.role === "admin" && admins.length <= MIN_ADMINS) {
    return "too-few-admins";
  }
  await tx.update(members).set({ role }).where(eq(members.id, memberId));
  await tx.insert(auditLog).values({
    partnershipId,
    actorId: null,
    action: "member.role_change",
    entityId: memberId,
    before: { role: member.role },
    after: { role },
  });
  return null;
}

export type RoleChange =
  | "changed"
  /** The member already had that role: nothing written, nothing audited. */
  | "unchanged"
  /** A reader becomes a partner or admin only by a ballot. */
  | "reader"
  /** The actor is not, or no longer, an admin of the partnership. */
  | "not-admin"
  /** Fewer than MIN_ADMINS would be left. */
  | "too-few-admins";

/**
 * Makes a partner an admin, or an admin a partner, with audit, activity
 * and notification in the same transaction.
 * An admin may step down too, while MIN_ADMINS remain. Returns null when
 * the member is not in the actor's partnership.
 */
export async function changeRole(
  db: Database,
  boss: PgBoss,
  input: {
    actorId: string;
    partnershipId: string;
    memberId: string;
    role: "admin" | "partner";
  },
): Promise<RoleChange | null> {
  return db.transaction(async (tx) => {
    await lockPartnership(tx, input.partnershipId);
    const ofPartnership = eq(members.partnershipId, input.partnershipId);
    const admins = await lockAdmins(tx, input.partnershipId);
    if (!admins.some((a) => a.id === input.actorId)) return "not-admin";
    const [member] = await tx
      .select({ id: members.id, role: members.role })
      .from(members)
      .where(and(ofPartnership, eq(members.id, input.memberId)));
    if (member === undefined) return null;
    if (member.role === "reader") return "reader";
    if (member.role === input.role) return "unchanged";
    if (input.role === "partner" && admins.length - 1 < MIN_ADMINS) {
      return "too-few-admins";
    }

    await tx
      .update(members)
      .set({ role: input.role })
      .where(eq(members.id, member.id));
    await tx.insert(auditLog).values({
      partnershipId: input.partnershipId,
      actorId: input.actorId,
      action: "member.role_change",
      entityId: member.id,
      before: { role: member.role },
      after: { role: input.role },
    });
    const [activity] = await tx
      .insert(activities)
      .values({
        partnershipId: input.partnershipId,
        actorId: input.actorId,
        action: input.role === "admin" ? "member_promoted" : "member_demoted",
        targetMemberId: member.id,
      })
      .returning({ id: activities.id });
    await queueRoleChangeNotification(boss, tx, activity!.id);
    return "changed";
  });
}
