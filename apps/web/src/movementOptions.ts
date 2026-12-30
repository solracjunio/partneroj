import type { Choice, CurrentProject } from "@partneroj/contracts";

import { api } from "./api";
import type { MovementKind } from "./routes";

export type MovementOption = Pick<Choice, "id" | "name">;

export type MovementOptions = {
  project: Pick<CurrentProject["project"], "id" | "name">;
  accounts: MovementOption[] | null;
  partners: MovementOption[] | null;
};

export const optionsProblem =
  "Não foi possível carregar as opções. Confira a conexão e abra a tela de novo.";

async function loadAccounts() {
  const result = await api.accounts();
  return result.ok && Array.isArray(result.value) ? result.value : null;
}

async function loadPartners() {
  const result = await api.balances();
  if (!result.ok || !Array.isArray(result.value?.partners)) return null;
  return {
    projectId: result.value.project.id,
    choices: result.value.partners
      .filter(({ weight }) => weight > 0)
      .map(({ memberId, name }) => ({ id: memberId, name })),
  };
}

export async function loadMovementOptions(
  kind: MovementKind,
): Promise<MovementOptions | string> {
  const [current, participants, accounts] = await Promise.all([
    api.currentProject(),
    kind === "transfer" ? null : loadPartners().catch(() => null),
    kind === "in-kind" ? null : loadAccounts().catch(() => null),
  ]);
  if (!current.ok) {
    return current.failure === "unusable"
      ? "Ainda não há um projeto aberto. Peça a um administrador para criar um."
      : optionsProblem;
  }
  const { project } = current.value;
  if (participants && project.id !== participants.projectId) {
    return "O projeto atual mudou. Abra a tela de novo antes de lançar.";
  }
  const partners = participants?.choices ?? null;
  const problem = missingOptions(kind, accounts, partners);
  return problem ?? { project, accounts, partners };
}

export const accountProblem = (accounts: MovementOption[] | null) =>
  accounts === null
    ? "Não foi possível carregar as contas."
    : "Não há contas ativas para lançar.";

export const partnerProblem = (partners: MovementOption[] | null) =>
  partners === null
    ? "Não foi possível carregar os participantes."
    : "O projeto não tem participantes com peso.";

function missingOptions(
  kind: MovementKind,
  accounts: MovementOption[] | null,
  partners: MovementOption[] | null,
) {
  if (kind === "income") {
    if (accounts?.length || partners?.length) return null;
    return `${accountProblem(accounts)} ${partnerProblem(partners)}`;
  }
  if (kind === "in-kind") {
    return partners?.length ? null : partnerProblem(partners);
  }
  if (kind === "transfer") return transferOptionsProblem(accounts);
  if (!accounts || !partners) return optionsProblem;
  if (!accounts.length) return accountProblem(accounts);
  if (!partners.length) return partnerProblem(partners);
  return null;
}

function transferOptionsProblem(accounts: MovementOption[] | null) {
  if (!accounts) return optionsProblem;
  return accounts.length < 2
    ? "São necessárias duas contas ativas para transferir."
    : null;
}
