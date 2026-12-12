export interface SettlementTransfer {
  kind: "pix" | "withdrawal";
  from: { memberId: string } | { accountId: string };
  to: { memberId: string };
  /** Suggested amount in cents. No payment is made. */
  amountCents: string;
}

interface SettlementNotice {
  announcedAt: string;
  /** Earliest time (ISO timestamp); open ballots can hold back the result. */
  availableAt: string;
}

export type ProjectSettlement =
  | { state: "not-announced" }
  | ({ state: "pending" } & SettlementNotice)
  | ({ state: "ready"; transfers: SettlementTransfer[] } & SettlementNotice);
