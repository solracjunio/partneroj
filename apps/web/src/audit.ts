import type { AuditChange, AuditItem } from "@partneroj/contracts";

import type { Failure } from "./api";
import { signedReais } from "./balances";
import { roleLabel } from "./members";

// Also includes actions that are no longer written, but remain in the log.
export const actionLabels: ReadonlyMap<string, string> = new Map([
  ["partnership.create", "Sociedade criada"],
  ["partnership.set_entry_ballot_rule", "Regra de votação alterada"],
  ["member.create", "Membro cadastrado"],
  ["member.emergency_create", "Administrador cadastrado por emergência"],
  ["member.role_change", "Papel alterado"],
  ["member_access.revoke", "Acesso revogado"],
  ["session.revoke", "Sessões encerradas"],
  ["project.create", "Projeto criado"],
  ["account.create", "Conta criada"],
  ["account.rename", "Conta renomeada"],
  ["account.archive", "Conta arquivada"],
  ["account.restore", "Conta restaurada"],
  ["category.create", "Categoria criada"],
  ["category.rename", "Categoria renomeada"],
  ["category.archive", "Categoria arquivada"],
  ["category.restore", "Categoria restaurada"],
  ["entry.record", "Lançamento registrado"],
  ["entry.reverse", "Lançamento estornado"],
  ["receipt.add", "Comprovante anexado"],
  ["invite.create", "Convite gerado"],
  ["invite.accept", "Convite aceito"],
  ["credential.register", "Chave de acesso cadastrada"],
  ["credential.login", "Entrada com chave de acesso"],
]);

type TargetKind = NonNullable<AuditItem["target"]>["kind"];
export const targetLabels: Record<TargetKind, string> = {
  member: "Membro",
  account: "Conta",
  category: "Categoria",
};

const ballotRuleLabels: Record<
  NonNullable<AuditChange["entryBallotRule"]>,
  string
> = {
  majority: "Maioria",
  unanimity: "Unanimidade",
};

/** Only fields named by the contract, never arbitrary keys from a response. */
export function changeFields(change: AuditChange): [string, string][] {
  const result: [string, string][] = [];
  if (change.amountCents !== undefined) {
    result.push(["Valor", signedReais(change.amountCents)]);
  }
  if (change.description !== undefined) {
    result.push(["Descrição", change.description]);
  }
  if (change.name !== undefined) result.push(["Nome", change.name]);
  if (change.role !== undefined) result.push(["Papel", roleLabel(change.role)]);
  if (change.reversalReason !== undefined) {
    result.push(["Motivo do estorno", change.reversalReason]);
  }
  if (change.entryBallotRule !== undefined) {
    result.push(["Regra de votação", ballotRuleLabels[change.entryBallotRule]]);
  }
  return result;
}

export function loadProblemText(problem: Failure): string {
  if (problem === "signed-out") {
    return "Sua sessão terminou. Volte ao início para entrar novamente.";
  }
  if (problem === "offline") {
    return "Sem conexão. Confira a internet e toque em Tentar de novo.";
  }
  if (problem === "busy") {
    return "Muitas tentativas. Espere um minuto e toque em Tentar de novo.";
  }
  return "Não foi possível carregar a auditoria. Toque em Tentar de novo.";
}
