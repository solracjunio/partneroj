import {
  newAccountEntry,
  newIncome,
  newInKindContribution,
} from "@partneroj/contracts";

import type { MovementSubmission } from "./api";
import { parseReaisToCents } from "./money";
import type { MovementKind } from "./routes";

export function emptyMovementDraft(today: string) {
  return {
    amount: "",
    occurredOn: today,
    description: "",
    accountId: "",
    memberId: "",
    destination: "",
  };
}

export type MovementDraft = ReturnType<typeof emptyMovementDraft>;

export function movementSubmission(
  kind: MovementKind,
  draft: MovementDraft,
  projectId: string,
): MovementSubmission | null {
  const { amount, description, occurredOn, accountId, memberId } = draft;
  const common = {
    projectId,
    amountCents: parseReaisToCents(amount) ?? "",
    occurredOn,
    ...(description.trim() === "" ? {} : { description }),
  };
  if (kind === "income") {
    const to = incomeSide(draft);
    const parsed = newIncome.safeParse({ ...common, to });
    return parsed.success ? { kind, body: parsed.data } : null;
  }
  if (kind === "in-kind") {
    const parsed = newInKindContribution.safeParse({ ...common, memberId });
    return parsed.success ? { kind, body: parsed.data } : null;
  }
  const parsed = newAccountEntry.safeParse({ ...common, accountId, memberId });
  return parsed.success ? { kind, body: parsed.data } : null;
}

function incomeSide({ destination, accountId, memberId }: MovementDraft) {
  switch (destination) {
    case "account":
      return { accountId };
    case "pocket":
      return { memberId };
  }
}
