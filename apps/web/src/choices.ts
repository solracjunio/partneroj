// The words of the "Contas e categorias" screen (block 5B): the same
// screen shows both lists, and Portuguese needs each one's gender.
import { MAX_CHOICE_NAME_LENGTH } from "@partneroj/contracts";

import type { ChoiceKind, Failure } from "./api";

export const choiceWords = {
  account: {
    title: "Contas",
    newLabel: "Nova conta",
    create: "Criar conta",
    archived: "Arquivadas",
    empty: "Nenhuma conta ativa.",
    taken:
      "Já existe uma conta com esse nome. Ela pode estar arquivada: nesse caso, restaure.",
  },
  category: {
    title: "Categorias",
    newLabel: "Nova categoria",
    create: "Criar categoria",
    archived: "Arquivadas",
    empty: "Nenhuma categoria ativa.",
    taken:
      "Já existe uma categoria com esse nome. Ela pode estar arquivada: nesse caso, restaure.",
  },
} as const;

/** What is wrong with a typed name, before asking the API; null if fine. */
export function nameProblem(name: string): string | null {
  // By character, as the contract and the database count.
  const length = [...name.trim()].length;
  if (length === 0) return "Escreva um nome.";
  return length > MAX_CHOICE_NAME_LENGTH
    ? `O nome pode ter até ${MAX_CHOICE_NAME_LENGTH} caracteres.`
    : null;
}

const failureText: Record<Failure, string> = {
  offline: "Sem conexão. Confira a internet e tente de novo.",
  "signed-out": "Você saiu do Partneroj. Abra o app de novo para entrar.",
  refused: "Só administradores mudam contas e categorias.",
  unusable: "Este item não existe mais. Abra a tela de novo.",
  busy: "Muitas tentativas. Espere um minuto e tente de novo.",
  error: "Algo deu errado. Tente de novo.",
  unsupported: "Algo deu errado. Tente de novo.",
  conflict: "Algo deu errado. Tente de novo.",
};

/** The message for a refused or failed change. */
export function changeProblem(
  kind: ChoiceKind,
  failed: { failure: Failure; reason?: string },
): string {
  if (failed.reason === "name-taken") return choiceWords[kind].taken;
  if (failed.reason === "account-not-empty") {
    return "Só dá para arquivar uma conta com saldo zero. Transfira ou retire o saldo antes.";
  }
  return failureText[failed.failure];
}
