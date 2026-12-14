// "Discordo deste lançamento" without React: what the member typed in, the
// body the API wants out. The last word is the shared openEntryBallotBody,
// the very schema the API checks, so the form never sends what it refuses.
import {
  type EntryDetails,
  type OpenEntryBallotBody,
  openEntryBallotBody,
} from "@partneroj/contracts";

import type { Failure, Result } from "./api";
import type { ExpenseDraft } from "./expenseDraft";
import { parseReaisToCents } from "./money";
import type { MovementDraft } from "./movementDraft";
import { movementChoices, type MovementKind } from "./routes";

export type ContestDraft = ExpenseDraft & Partial<MovementDraft>;

export type ContestMode = "archive" | "correct";

export type ContestProblem =
  "reason" | "amount" | "category" | "date" | "description" | "sides";

export type ContestResult =
  | { ok: true; body: OpenEntryBallotBody }
  | { ok: false; problems: ContestProblem[] };

export function isMovement(type: string): type is MovementKind {
  return Object.hasOwn(movementChoices, type);
}

export function canCorrect(entry: EntryDetails): boolean {
  return (
    isMovement(entry.type) ||
    (entry.type === "expense" && entry.paidBy !== null)
  );
}

/** Checks the whole form at once, in the order the fields appear. */
export function readContest(
  entry: EntryDetails,
  input: { mode: ContestMode; reason: string; draft: ContestDraft },
): ContestResult {
  const result = openEntryBallotBody.safeParse({
    reason: input.reason,
    proposal:
      input.mode === "archive"
        ? { kind: "archive" }
        : { kind: "correct", entry: correctionOf(entry, input.draft) },
  });
  return result.success
    ? { ok: true, body: result.data }
    : {
        ok: false,
        problems: [
          ...new Set(
            result.error.issues.map(({ path }) => contestProblem(path)),
          ),
        ],
      };
}

function correctionOf(entry: EntryDetails, draft: ContestDraft) {
  if (!canCorrect(entry)) return null;
  return {
    type: entry.type,
    amountCents: parseReaisToCents(draft.amount),
    occurredOn: draft.occurredOn,
    ...(entry.accrualOn !== entry.occurredOn && { accrualOn: entry.accrualOn }),
    ...(draft.description.trim() && { description: draft.description }),
    ...correctionSides(entry, draft),
  };
}

function correctionSides(entry: EntryDetails, draft: ContestDraft) {
  const { accountId, toAccountId, memberId, destination, categoryId } = draft;
  switch (entry.type) {
    case "expense":
      return { from: { memberId: entry.paidBy?.id }, categoryId };
    case "income":
      return {
        to:
          destination === "account"
            ? { accountId }
            : destination === "pocket"
              ? { memberId }
              : null,
        ...(categoryId && { categoryId }),
      };
    case "in-kind":
      return { memberId, ...(categoryId && { categoryId }) };
    case "transfer":
      return { fromAccountId: accountId, toAccountId };
    default:
      return { accountId, memberId };
  }
}

function contestProblem(path: PropertyKey[]): ContestProblem {
  if (path[0] === "reason") return "reason";
  switch (path[2]) {
    case "amountCents":
      return "amount";
    case "occurredOn":
      return "date";
    case "description":
      return "description";
    case "categoryId":
      return "category";
    default:
      return "sides";
  }
}

export const contestProblemText: Record<ContestProblem, string> = {
  reason: "Escreva o motivo, com até 200 letras.",
  amount: "Digite o valor, por exemplo 12,50.",
  category: "Escolha o que foi.",
  date: "Escolha a data do lançamento.",
  description: "A descrição pode ter até 200 letras.",
  sides: "Confira as escolhas de origem e destino.",
};

/** What each way of failing means to the member; nothing was opened. */
const contestFailureText: Record<Failure, string> = {
  conflict:
    "Este lançamento já tem ou já teve uma votação, ou o período dele já foi fechado. Recarregue a página.",
  refused: "O Partneroj não deixou abrir a votação com esses dados.",
  unusable: "Este lançamento não foi encontrado.",
  "signed-out": "Você saiu do Partneroj. Abra o app de novo para entrar.",
  offline: "Não foi possível confirmar se a votação abriu.",
  unsupported: "Algo deu errado. A votação não foi aberta. Tente de novo.",
  busy: "Muitas tentativas. A votação não foi aberta. Espere um minuto.",
  error: "Não foi possível confirmar se a votação abriu.",
};

const refusalText = new Map([
  [
    "account-overdrawn",
    "Aplicar a mudança deixaria uma conta com saldo negativo.",
  ],
  [
    "account-archived",
    "Uma conta do lançamento original foi arquivada. A votação não pode ser aberta.",
  ],
  [
    "account-not-found",
    "A conta escolhida não está mais disponível. Consulte as opções novamente.",
  ],
  [
    "category-not-found",
    "A categoria escolhida não está mais disponível. Consulte as opções novamente.",
  ],
  [
    "member-without-weight",
    "O sócio escolhido não tem peso no projeto do lançamento original.",
  ],
  ["period-closed", "O período do lançamento ou da proposta já foi fechado."],
  [
    "settlement-announced",
    "O acerto do projeto foi anunciado. Não é mais possível abrir uma votação.",
  ],
  ["not-voter", "Você não tem permissão para abrir esta votação."],
]);

export function contestFailure(
  result: Extract<Result<unknown>, { ok: false }>,
) {
  return (
    refusalText.get(result.reason ?? "") ?? contestFailureText[result.failure]
  );
}
