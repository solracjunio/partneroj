import type { BallotSummary } from "@partneroj/contracts";
import { describe, expect, it } from "vitest";

import { ballotTitle, outcomeText, tallyText } from "./ballots";

const ballot = (overrides: Partial<BallotSummary> = {}): BallotSummary => ({
  id: "b1",
  kind: "entry",
  targetMember: null,
  proposedRole: null,
  entryId: "e1",
  entry: {
    id: "e1",
    type: "expense",
    amountCents: "15000",
    occurredOn: "2026-11-10",
    category: "Material",
    description: null,
  },
  proposal: "archive",
  rule: "unanimity",
  reason: "valor errado",
  openedBy: { id: "m1", name: "Ana" },
  openedAt: "2026-11-11T12:00:00.000Z",
  closesAt: "2026-11-14T12:00:00.000Z",
  status: "open",
  outcome: null,
  outcomeReason: null,
  closedAt: null,
  tally: { yes: 1, no: 0, electorate: 3 },
  myVote: null,
  canVote: true,
  ...overrides,
});

describe("ballotTitle", () => {
  it("names what the ballot does to which entry", () => {
    expect(ballotTitle(ballot())).toBe(
      "Arquivar o lançamento de R$ 150,00 em Material",
    );
    expect(ballotTitle(ballot({ proposal: "correct" }))).toBe(
      "Corrigir o lançamento de R$ 150,00 em Material",
    );
  });
});

describe("outcomeText", () => {
  it("is null while open and says why when nothing happened", () => {
    expect(outcomeText(ballot())).toBeNull();
    expect(outcomeText(ballot({ outcome: "approved" }))).toEqual({
      label: "Aprovada",
      why: null,
    });
    expect(
      outcomeText(
        ballot({ outcome: "no-effect", outcomeReason: "account-overdrawn" }),
      ),
    ).toEqual({
      label: "Sem efeito",
      why: "Aplicar o resultado deixaria a conta negativa.",
    });
    expect(outcomeText(ballot({ outcome: "moot" }))?.label).toBe("Cancelada");
  });
});

describe("tallyText", () => {
  it("counts in the singular and the plural", () => {
    expect(tallyText({ yes: 1, no: 1, electorate: 1 })).toBe(
      "1 concorda, 1 não concorda, de 1 votante",
    );
    expect(tallyText({ yes: 2, no: 0, electorate: 3 })).toBe(
      "2 concordam, 0 não concordam, de 3 votantes",
    );
  });
});
