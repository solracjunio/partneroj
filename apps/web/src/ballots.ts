// The words of the "Votações" screens: what is being voted, how it is
// going and how it ended. The server decides who may vote (canVote);
// nothing here looks at the member's role.
import type {
  BallotOutcome,
  BallotOutcomeReason,
  BallotSummary,
  BallotTally,
} from "@partneroj/contracts";

import type { Failure } from "./api";
import { formatCents } from "./money";

/** "Arquivar o lançamento de R$ 150,00 em Material". */
export function ballotTitle(ballot: BallotSummary): string {
  if (ballot.targetMember != null && ballot.proposedRole != null) {
    const role = ballot.proposedRole === "partner" ? "sócio" : "leitor";
    return `Tornar ${ballot.targetMember.name} ${role}`;
  }
  if (ballot.entry === null) return "Votação";
  const amount = `R$ ${formatCents(ballot.entry.amountCents.replace(/^-/, ""))}`;
  const where =
    ballot.entry.category === null ? "" : ` em ${ballot.entry.category}`;
  const verb = ballot.proposal === "correct" ? "Corrigir" : "Arquivar";
  return `${verb} o lançamento de ${amount}${where}`;
}

const outcomeLabel: Record<BallotOutcome, string> = {
  approved: "Aprovada",
  rejected: "Rejeitada",
  moot: "Cancelada",
  "no-effect": "Sem efeito",
};

const outcomeWhy: Record<BallotOutcomeReason, string> = {
  "account-archived": "A conta foi arquivada antes de aplicar o resultado.",
  "account-overdrawn": "Aplicar o resultado deixaria a conta negativa.",
  "member-role-changed": "O papel do membro já mudou desde a abertura.",
  "too-few-admins":
    "A sociedade precisa manter pelo menos dois administradores.",
};

/** "Aprovada", "Prejudicada" …; null while the ballot is open. */
export function outcomeText(ballot: BallotSummary): {
  label: string;
  why: string | null;
} | null {
  if (ballot.outcome === null) return null;
  const why =
    ballot.outcome === "moot"
      ? "O autor desfez o lançamento durante a votação."
      : ballot.outcomeReason === null
        ? null
        : outcomeWhy[ballot.outcomeReason];
  return { label: outcomeLabel[ballot.outcome], why };
}

/** "2 concordam, 1 não concorda, de 4 votantes". */
export function tallyText(tally: BallotTally): string {
  const agree = tally.yes === 1 ? "1 concorda" : `${tally.yes} concordam`;
  const disagree =
    tally.no === 1 ? "1 não concorda" : `${tally.no} não concordam`;
  const voters =
    tally.electorate === 1 ? "1 votante" : `${tally.electorate} votantes`;
  return `${agree}, ${disagree}, de ${voters}`;
}

export const loadProblemText: Record<Failure, string> = {
  offline: "Sem conexão. Confira a internet e toque em Tentar de novo.",
  "signed-out": "Você saiu do Partneroj. Abra o app de novo para entrar.",
  busy: "Muitas tentativas. Espere um minuto e toque em Tentar de novo.",
  unusable: "Não achamos esta votação.",
  error: "Algo deu errado. Toque em Tentar de novo.",
  refused: "Algo deu errado. Toque em Tentar de novo.",
  unsupported: "Algo deu errado. Toque em Tentar de novo.",
  conflict: "Algo deu errado. Toque em Tentar de novo.",
};

/** The vote went in but reading the ballot again failed. */
export const refreshProblemText =
  "Seu voto foi registrado, mas não conseguimos atualizar a tela. Recarregue a página para ver o placar.";

export const voteProblemText: Record<Failure, string> = {
  offline: "Sem conexão. Seu voto não foi enviado. Tente de novo.",
  "signed-out": "Você saiu do Partneroj. Abra o app de novo para entrar.",
  busy: "Muitas tentativas. Espere um minuto e tente de novo.",
  refused: "Você não pode votar nesta votação.",
  unusable: "Não achamos esta votação.",
  conflict: "Esta votação já terminou ou você já votou.",
  error: "Algo deu errado. Seu voto não foi enviado. Tente de novo.",
  unsupported: "Algo deu errado. Seu voto não foi enviado. Tente de novo.",
};
