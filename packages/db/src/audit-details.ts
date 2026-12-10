// What each audit action releases to the app. A row keeps whole values
// (ids, hashes, the device): only what is listed here leaves this package.
import {
  BALLOT_OUTCOME_REASONS,
  type BallotOutcomeReason,
} from "./ballot-closing.js";
import {
  ballotOutcome,
  ballotProposal,
  ballotRule,
  memberRole,
} from "./schema.js";

export interface AuditValues {
  amount?: bigint;
  description?: string;
  name?: string;
  role?: (typeof memberRole.enumValues)[number];
  reversalReason?: string;
  entryBallotRule?: (typeof ballotRule.enumValues)[number];
  proposal?: (typeof ballotProposal.enumValues)[number];
  rule?: (typeof ballotRule.enumValues)[number];
  reason?: string;
  approve?: boolean;
  outcome?: (typeof ballotOutcome.enumValues)[number];
  outcomeReason?: BallotOutcomeReason;
}

export interface AuditDetails {
  before?: AuditValues;
  after?: AuditValues;
}

/** Which table the row's entity id points to, to name who or what it is. */
export type AuditTargetSource =
  "member" | "invite" | "credential" | "account" | "category";

// The columns are jsonb: any shape may come back, from an old row too. Each
// reader gives the value only if it is what the field holds.
type Readers = {
  [Field in keyof AuditValues]-?: (stored: unknown) => AuditValues[Field];
};

const text = (stored: unknown) =>
  typeof stored === "string" ? stored : undefined;

const bool = (stored: unknown) =>
  typeof stored === "boolean" ? stored : undefined;

/** Cents, stored as text since JSON has no bigint (ADR 0005). */
const cents = (stored: unknown) =>
  typeof stored === "string" && /^-?\d+$/.test(stored)
    ? BigInt(stored)
    : undefined;

const oneOf =
  <Value extends string>(values: readonly Value[]) =>
  (stored: unknown) =>
    values.find((value) => value === stored);

const readers: Readers = {
  amount: cents,
  description: text,
  name: text,
  role: oneOf(memberRole.enumValues),
  reversalReason: text,
  entryBallotRule: oneOf(ballotRule.enumValues),
  proposal: oneOf(ballotProposal.enumValues),
  rule: oneOf(ballotRule.enumValues),
  reason: text,
  approve: bool,
  outcome: oneOf(ballotOutcome.enumValues),
  outcomeReason: oneOf(BALLOT_OUTCOME_REASONS),
};

interface Rule {
  fields?: readonly (keyof AuditValues)[];
  target?: AuditTargetSource;
}

const newMember: Rule = { fields: ["name", "role"], target: "member" };
const entry: Rule = {
  fields: ["amount", "description", "reversalReason"],
};

// An action missing here releases nothing: forgetting one hides it, never
// leaks it.
const rules = new Map<string, Rule>([
  ["partnership.create", { fields: ["name", "entryBallotRule"] }],
  ["partnership.set_entry_ballot_rule", { fields: ["entryBallotRule"] }],
  ["member.create", newMember],
  ["member.emergency_create", newMember],
  ["member.role_change", { fields: ["role"], target: "member" }],
  ["member_access.revoke", { target: "member" }],
  // No longer written (member_access.revoke replaced it); its rows remain.
  ["session.revoke", { target: "member" }],
  ["project.create", { fields: ["name"] }],
  ["account.create", { fields: ["name"], target: "account" }],
  ["account.rename", { fields: ["name"], target: "account" }],
  ["account.archive", { target: "account" }],
  ["account.restore", { target: "account" }],
  ["category.create", { fields: ["name"], target: "category" }],
  ["category.rename", { fields: ["name"], target: "category" }],
  ["category.archive", { target: "category" }],
  ["category.restore", { target: "category" }],
  ["entry.record", entry],
  ["entry.reverse", entry],
  ["receipt.add", {}],
  ["invite.create", { target: "invite" }],
  ["invite.accept", { target: "invite" }],
  ["credential.register", { target: "credential" }],
  ["credential.login", { target: "credential" }],
  ["ballot.open", { fields: ["proposal", "rule", "reason"] }],
  ["ballot.vote", { fields: ["approve"] }],
  ["ballot.close", { fields: ["outcome", "outcomeReason"] }],
]);

/** The listed fields of one column, or nothing if it has none of them. */
function pick(
  stored: unknown,
  fields: readonly (keyof AuditValues)[],
): AuditValues | undefined {
  if (typeof stored !== "object" || stored === null) return undefined;
  const row: Partial<Record<keyof AuditValues, unknown>> = stored;
  const found = fields.flatMap((field) => {
    const value = readers[field](row[field]);
    return value === undefined ? [] : [[field, value] as const];
  });
  return found.length === 0 ? undefined : Object.fromEntries(found);
}

export function auditDetails(
  action: string,
  before: unknown,
  after: unknown,
): AuditDetails {
  const fields = rules.get(action)?.fields ?? [];
  const released: AuditDetails = {};
  const was = pick(before, fields);
  const is = pick(after, fields);
  if (was) released.before = was;
  if (is) released.after = is;
  return released;
}

export function auditTargetSource(action: string): AuditTargetSource | null {
  return rules.get(action)?.target ?? null;
}
