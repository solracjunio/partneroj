// Ballots on entries (ADR 0004, docs/bloco-4.md): opening a contestation,
// listing, inspecting, and voting. Shared by the API and the web app.
import { z } from "zod";

import { amountCents, flowSide, type MemberName } from "./expense.js";

const proposedEntryBase = {
  amountCents,
  occurredOn: z.iso.date(),
  accrualOn: z.iso.date().optional(),
  description: z.string().trim().max(200).optional(),
};

/**
 * The entry a correction proposes. Each operational entry type declares its
 * exact sides with strictObject so mismatched parties fail at validation
 * (400) instead of reaching the domain as an internal error.
 */
export const proposedEntry = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("expense"),
    ...proposedEntryBase,
    from: flowSide,
    categoryId: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("income"),
    ...proposedEntryBase,
    to: flowSide,
    categoryId: z.uuid().optional(),
  }),
  z.strictObject({
    type: z.literal("in-kind"),
    ...proposedEntryBase,
    memberId: z.uuid(),
    categoryId: z.uuid().optional(),
  }),
  z.strictObject({
    type: z.literal("contribution"),
    ...proposedEntryBase,
    memberId: z.uuid(),
    accountId: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("withdrawal"),
    ...proposedEntryBase,
    accountId: z.uuid(),
    memberId: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("reimbursement"),
    ...proposedEntryBase,
    accountId: z.uuid(),
    memberId: z.uuid(),
  }),
  z
    .strictObject({
      type: z.literal("transfer"),
      ...proposedEntryBase,
      fromAccountId: z.uuid(),
      toAccountId: z.uuid(),
    })
    .refine((e) => e.fromAccountId !== e.toAccountId, {
      message: "transfer accounts must be different",
      path: ["toAccountId"],
    }),
]);

export type ProposedEntry = z.infer<typeof proposedEntry>;

export const openEntryBallotBody = z.object({
  reason: z.string().trim().min(1).max(200),
  proposal: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("archive") }),
    z.strictObject({ kind: z.literal("correct"), entry: proposedEntry }),
  ]),
});

export type OpenEntryBallotBody = z.infer<typeof openEntryBallotBody>;

export const openMemberBallotBody = z.strictObject({
  reason: openEntryBallotBody.shape.reason,
});

export type OpenMemberBallotBody = z.infer<typeof openMemberBallotBody>;

export interface MemberBallotCandidate extends MemberName {
  role: "admin" | "partner" | "reader";
}

export interface OpenedBallot {
  id: string;
  /** When the ballot closes, as an ISO timestamp. */
  closesAt: string;
}

export const BALLOTS_PAGE_SIZE = 30;

export const ballotsQuery = z.object({
  status: z.enum(["open", "closed"]).optional(),
  before: z.uuid().optional(),
});

export type BallotsQuery = z.infer<typeof ballotsQuery>;

export const castVoteBody = z.object({
  vote: z.enum(["yes", "no"]),
});

export type CastVoteBody = z.infer<typeof castVoteBody>;

export type BallotRule = "majority" | "unanimity";
export type BallotKind = "entry" | "member";
export type BallotProposalKind = "archive" | "correct";
export type BallotOutcome = "approved" | "rejected" | "moot" | "no-effect";
export type BallotOutcomeReason =
  | "account-archived"
  | "account-overdrawn"
  | "member-role-changed"
  | "too-few-admins";
export type BallotVoteChoice = "yes" | "no";

export interface BallotTally {
  yes: number;
  no: number;
  electorate: number;
}

export interface BallotEntrySummary {
  id: string;
  type: string;
  amountCents: string;
  occurredOn: string;
  category: string | null;
  description: string | null;
}

export interface BallotSummary {
  id: string;
  kind: BallotKind;
  entryId: string | null;
  entry: BallotEntrySummary | null;
  targetMember: MemberName | null;
  proposedRole: "partner" | "reader" | null;
  proposal: BallotProposalKind | null;
  rule: BallotRule;
  reason: string;
  openedBy: MemberName;
  openedAt: string;
  closesAt: string;
  status: "open" | "closed";
  outcome: BallotOutcome | null;
  outcomeReason: BallotOutcomeReason | null;
  closedAt: string | null;
  tally: BallotTally;
  myVote: BallotVoteChoice | null;
  /** True when the ballot is open and the signed-in member is in the frozen electorate and has not voted yet. */
  canVote: boolean;
}

export interface BallotsResponse {
  items: BallotSummary[];
  canOpenMemberBallot: boolean;
  /** The `before` cursor of the next page, or null on the last page. */
  next: string | null;
}

export interface BallotElector {
  member: MemberName;
  vote: BallotVoteChoice | null;
  at: string | null;
}

export interface BallotProposedEntryDetails {
  type: string;
  amountCents: string;
  occurredOn: string;
  accrualOn: string;
  fromMember: MemberName | null;
  fromAccount: { id: string; name: string } | null;
  toMember: MemberName | null;
  toAccount: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  description: string | null;
}

export interface BallotDetails extends BallotSummary {
  /** The frozen electorate with each member's vote, if cast. */
  electorate: BallotElector[];
  proposedEntry: BallotProposedEntryDetails | null;
}
