// What each audit action releases. The shapes below are the ones the writers
// store, secrets and ids included, so each case shows what stays behind.
import { describe, expect, it } from "vitest";
import { auditDetails, auditTargetSource } from "./audit-details.js";

const ID = "019eb901-97b2-7552-98a5-d197ac67e340";
const member = { partnershipId: ID, name: "João", role: "admin" };
const choice = { partnershipId: ID, name: "Material" };
const entry = {
  id: ID,
  projectId: ID,
  type: "expense",
  amount: "15000",
  occurredOn: "2027-01-12",
  accrualOn: "2027-01-12",
  fromMemberId: ID,
  fromAccountId: null,
  categoryId: ID,
  description: "cimento",
  authorId: ID,
  source: "app",
  reversalOf: null,
  reversalReason: null,
  createdByBallotId: null,
  idempotencyKey: "key",
  createdAt: "2027-01-12T12:00:00.000Z",
};
const archived = { archivedAt: "2027-01-12T12:00:00.000Z" };

const cases = [
  {
    action: "partnership.create",
    after: { name: "Obra Teste", entryBallotRule: "majority" },
    released: { after: { name: "Obra Teste", entryBallotRule: "majority" } },
    target: null,
  },
  {
    action: "partnership.set_entry_ballot_rule",
    before: { entryBallotRule: "majority" },
    after: { entryBallotRule: "unanimity" },
    released: {
      before: { entryBallotRule: "majority" },
      after: { entryBallotRule: "unanimity" },
    },
    target: null,
  },
  {
    action: "member.create",
    after: member,
    released: { after: { name: "João", role: "admin" } },
    target: "member",
  },
  {
    action: "member.emergency_create",
    after: member,
    released: { after: { name: "João", role: "admin" } },
    target: "member",
  },
  {
    action: "member.role_change",
    before: { role: "partner" },
    after: { role: "admin" },
    released: { before: { role: "partner" }, after: { role: "admin" } },
    target: "member",
  },
  {
    action: "member_access.revoke",
    after: { sessionIds: [ID], credentialIds: [ID], inviteIds: [ID] },
    released: {},
    target: "member",
  },
  {
    action: "session.revoke",
    after: { sessionIds: [ID] },
    released: {},
    target: "member",
  },
  {
    action: "project.create",
    after: {
      name: "Casa",
      kind: "construction",
      startsOn: "2027-01-11",
      weights: [{ memberId: ID, weight: 1, drawPosition: 1 }],
    },
    released: { after: { name: "Casa" } },
    target: null,
  },
  {
    action: "account.create",
    after: choice,
    released: { after: { name: "Material" } },
    target: "account",
  },
  {
    action: "category.create",
    after: choice,
    released: { after: { name: "Material" } },
    target: "category",
  },
  {
    action: "account.rename",
    before: { name: "Caixa" },
    after: { name: "Banco" },
    released: { before: { name: "Caixa" }, after: { name: "Banco" } },
    target: "account",
  },
  {
    action: "category.rename",
    before: { name: "Obra" },
    after: { name: "Material" },
    released: { before: { name: "Obra" }, after: { name: "Material" } },
    target: "category",
  },
  {
    action: "account.archive",
    before: { archivedAt: null },
    after: archived,
    released: {},
    target: "account",
  },
  {
    action: "account.restore",
    before: archived,
    after: { archivedAt: null },
    released: {},
    target: "account",
  },
  {
    action: "category.archive",
    before: { archivedAt: null },
    after: archived,
    released: {},
    target: "category",
  },
  {
    action: "category.restore",
    before: archived,
    after: { archivedAt: null },
    released: {},
    target: "category",
  },
  {
    action: "entry.record",
    after: entry,
    released: { after: { amount: 15000n, description: "cimento" } },
    target: null,
  },
  {
    action: "entry.reverse",
    after: { ...entry, amount: "-15000", reversalReason: "Repetido" },
    released: {
      after: {
        amount: -15000n,
        description: "cimento",
        reversalReason: "Repetido",
      },
    },
    target: null,
  },
  {
    action: "receipt.add",
    after: {
      entryId: ID,
      contentType: "image/jpeg",
      sizeBytes: 1234,
      sha256: "a".repeat(64),
    },
    released: {},
    target: null,
  },
  {
    action: "invite.create",
    after: { id: ID, memberId: ID, createdBy: ID, replacedInviteIds: [ID] },
    released: {},
    target: "invite",
  },
  {
    action: "invite.accept",
    after: { sessionId: ID, device: "Pixel" },
    released: {},
    target: "invite",
  },
  {
    action: "credential.register",
    after: { sessionId: ID, credentialId: "abc" },
    released: {},
    target: "credential",
  },
  {
    action: "credential.login",
    after: { sessionId: ID, device: "Pixel" },
    released: {},
    target: "credential",
  },
  {
    action: "ballot.open",
    after: {
      id: ID,
      partnershipId: ID,
      kind: "entry",
      entryId: ID,
      proposal: "correct",
      rule: "unanimity",
      openedBy: ID,
      reason: "Valor errado",
      proposedEntry: { type: "expense", amount: "10000" },
    },
    released: {
      after: {
        proposal: "correct",
        rule: "unanimity",
        reason: "Valor errado",
      },
    },
    target: null,
  },
  {
    action: "ballot.vote",
    after: { ballotId: ID, memberId: ID, approve: true },
    released: { after: { approve: true } },
    target: null,
  },
  {
    action: "ballot.close",
    before: { outcome: null, outcomeReason: null, closedAt: null },
    after: {
      outcome: "no-effect",
      outcomeReason: "account-overdrawn",
      closedAt: "2027-01-19T12:00:00.000Z",
    },
    released: {
      after: {
        outcome: "no-effect",
        outcomeReason: "account-overdrawn",
      },
    },
    target: null,
  },
  // Not in the table: releases nothing, even with keys others release.
  {
    action: "thing.unknown",
    before: member,
    after: entry,
    released: {},
    target: null,
  },
];

describe("auditDetails", () => {
  it.each(cases)("releases only the listed keys of $action", (c) => {
    expect(auditDetails(c.action, c.before ?? null, c.after)).toStrictEqual(
      c.released,
    );
  });

  it.each([
    { stored: 15000, label: "a number" },
    { stored: "150.00", label: "a decimal" },
    { stored: "", label: "empty" },
    { stored: "12a", label: "letters" },
    { stored: null, label: "null" },
  ])("leaves out an amount that is $label", ({ stored }) => {
    expect(
      auditDetails("entry.record", null, { ...entry, amount: stored }),
    ).toStrictEqual({ after: { description: "cimento" } });
  });

  it("leaves out a value of the wrong type or outside its enum", () => {
    expect(
      auditDetails("member.create", null, { name: 5, role: "owner" }),
    ).toStrictEqual({});
    expect(
      auditDetails("partnership.create", null, {
        name: ["Obra"],
        entryBallotRule: "all",
      }),
    ).toStrictEqual({});
    expect(
      auditDetails("ballot.close", null, {
        outcome: "no-effect",
        outcomeReason: "free text that should not leak",
      }),
    ).toStrictEqual({ after: { outcome: "no-effect" } });
  });

  it("reads a row older than the newest entry columns", () => {
    expect(auditDetails("entry.record", null, { amount: "100" })).toStrictEqual(
      { after: { amount: 100n } },
    );
  });

  it.each([
    { stored: null, label: "null" },
    { stored: "João", label: "a string" },
    { stored: 1, label: "a number" },
    { stored: undefined, label: "missing" },
  ])("releases nothing from a column that is $label", ({ stored }) => {
    expect(auditDetails("member.create", stored, stored)).toStrictEqual({});
  });
});

describe("auditTargetSource", () => {
  it.each(cases)("tells where the target of $action is", (c) => {
    expect(auditTargetSource(c.action)).toBe(c.target);
  });
});
