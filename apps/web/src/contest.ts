// "Discordo deste lançamento" without React: what the member typed in, the
// body the API wants out. The last word is the shared openEntryBallotBody,
// the very schema the API checks, so the form never sends what it refuses.
import {
  type EntryDetails,
  type OpenEntryBallotBody,
  openEntryBallotBody,
} from "@partneroj/contracts";

import type { Failure } from "./api";
import { type ExpenseDraft, readDraft } from "./expenseDraft";

export type ContestMode = "archive" | "correct";

export type ContestProblem =
  "reason" | "amount" | "category" | "date" | "description";

export type ContestResult =
  | { ok: true; body: OpenEntryBallotBody }
  | { ok: false; problems: ContestProblem[] };

/**
 * Only an expense paid from a partner's pocket can be corrected here: the
 * correction keeps who paid, and an account payer is not on the screen.
 * Other types can still be archived; their forms come with block 5.
 */
export function canCorrect(entry: EntryDetails): boolean {
  return entry.type === "expense" && entry.paidBy !== null;
}

/** Checks the whole form at once, in the order the fields appear. */
export function readContest(
  entry: EntryDetails,
  input: { mode: ContestMode; reason: string; draft: ExpenseDraft },
): ContestResult {
  const problems: ContestProblem[] = [];
  const reason = input.reason.trim();
  if (reason === "" || reason.length > 200) problems.push("reason");

  if (input.mode === "archive") {
    if (problems.length > 0) return { ok: false, problems };
    return {
      ok: true,
      body: openEntryBallotBody.parse({
        reason,
        proposal: { kind: "archive" },
      }),
    };
  }

  // The project id is only there to satisfy the shared schema: the proposal
  // doesn't carry it, the entry's own project is used.
  const draft = readDraft("00000000-0000-4000-8000-000000000000", input.draft);
  if (!draft.ok) problems.push(...draft.problems);
  if (problems.length > 0 || !draft.ok || entry.paidBy === null) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    body: openEntryBallotBody.parse({
      reason,
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amountCents: draft.body.amountCents,
          occurredOn: draft.body.occurredOn,
          ...(draft.body.description === undefined
            ? {}
            : { description: draft.body.description }),
          from: { memberId: entry.paidBy.id },
          categoryId: draft.body.categoryId,
        },
      },
    }),
  };
}

export const contestProblemText: Record<ContestProblem, string> = {
  reason: "Escreva o motivo, com até 200 letras.",
  amount: "Digite o valor, por exemplo 12,50.",
  category: "Escolha o que foi.",
  date: "Escolha a data do gasto.",
  description: "A descrição pode ter até 200 letras.",
};

/** What each way of failing means to the member; nothing was opened. */
export const contestFailureText: Record<Failure, string> = {
  conflict:
    "Este lançamento já tem ou já teve uma votação, ou o período dele já foi fechado. Recarregue a página.",
  refused:
    "O Partneroj não deixou abrir a votação. Aplicar a mudança pode deixar uma conta negativa.",
  unusable: "Este lançamento não foi encontrado.",
  "signed-out": "Você saiu do Partneroj. Abra o app de novo para entrar.",
  offline: "Sem conexão. A votação não foi aberta. Tente de novo.",
  unsupported: "Algo deu errado. A votação não foi aberta. Tente de novo.",
  busy: "Muitas tentativas. A votação não foi aberta. Espere um minuto.",
  error: "Algo deu errado. A votação não foi aberta. Tente de novo.",
};
