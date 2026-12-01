import { z } from "zod";

/** The next page starts before this audit record's id. */
export const auditQuery = z.object({ before: z.uuid().optional() });

export type AuditQuery = z.infer<typeof auditQuery>;

export const AUDIT_PAGE_SIZE = 30;

/** The action determines which, if any, of these fields are released. */
export interface AuditChange {
  /** Signed cents as text, never a JSON number. */
  amountCents?: string;
  description?: string;
  name?: string;
  role?: "admin" | "partner" | "reader";
  reversalReason?: string;
  entryBallotRule?: "majority" | "unanimity";
}

export interface AuditItem {
  /** The record's id, also used as a pagination cursor. */
  id: string;
  /** May be an old or unknown action. */
  action: string;
  /** ISO timestamp. */
  at: string;
  /** Null when no actor from this partnership is known. */
  actor: { name: string } | null;
  target: { kind: "member" | "account" | "category"; name: string } | null;
  before?: AuditChange;
  after?: AuditChange;
}

export interface AuditResponse {
  items: AuditItem[];
  /** The `before` of the next page, or null on the last one. */
  next: string | null;
}
