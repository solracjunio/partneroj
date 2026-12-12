// The words of a notification (plan section 4): the feed's own sentence
// (apps/web/src/feed.ts), so the phone and the "Atividades" screen say the
// same thing about the same entry.
import { formatCents, type PushMessage } from "@partneroj/contracts";
import type {
  BallotClosedNotice,
  BallotOpenedNotice,
  BallotReminderNotice,
  EntryNotice,
} from "@partneroj/db";

export function emergencyMessage(activityId: string): PushMessage {
  return {
    title: "Um novo administrador foi criado pelo procedimento de emergência.",
    body: "Toque para ver em Atividades.",
    tag: activityId,
    url: "/atividades",
  };
}

export function roleChangeMessage(activityId: string): PushMessage {
  return {
    title: "Um papel na sociedade mudou.",
    body: "Toque para ver em Atividades.",
    tag: activityId,
    url: "/atividades",
  };
}

/** "R$ 1.200,00", also for a reversal, whose amount is negative. */
function reais(cents: bigint): string {
  const positive = cents < 0n ? -cents : cents;
  return `R$ ${formatCents(positive.toString())}`;
}

/**
 * The notification for an entry. Example: "João fez um gasto de
 * R$ 1.200,00 em Material." with the description below. A tap opens the
 * entry; on an undo, the entry undone, which shows it as "Desfeito".
 */
export function entryMessage(notice: EntryNotice): PushMessage {
  const who = notice.authorName;
  const amount = reais(notice.amount);
  const where = notice.category === null ? "" : ` em ${notice.category}`;

  if (notice.reversalOf !== null) {
    return {
      title: `${who} desfez o gasto de ${amount}${where}.`,
      body: `Motivo: "${notice.reversalReason ?? ""}"`,
      tag: notice.entryId,
      url: `/lancamento/${notice.reversalOf}`,
    };
  }

  const what = describeNew(notice, amount, where);
  return {
    title: `${who} ${what}.`,
    body:
      notice.description === null
        ? "Toque para ver os detalhes."
        : `"${notice.description}"`,
    tag: notice.entryId,
    url: `/lancamento/${notice.entryId}`,
  };
}

/** "fez um gasto de …", "registrou um aporte de … de Maria", and so on. */
function describeNew(
  notice: EntryNotice,
  amount: string,
  where: string,
): string {
  const partner = notice.partnerName;
  switch (notice.type) {
    case "expense":
      return `fez um gasto de ${amount}${where}`;
    case "contribution":
      return `registrou um aporte de ${amount}${partner === null ? "" : ` em nome de ${partner}`}`;
    case "withdrawal":
      return `registrou uma retirada de ${amount}${partner === null ? "" : ` para ${partner}`}`;
    default:
      return `registrou ${amount}${where}`;
  }
}

export function ballotOpenedMessage(notice: BallotOpenedNotice): PushMessage {
  if (notice.kind !== "entry" || notice.proposal === null) {
    return {
      title: "Uma votação na sociedade foi aberta.",
      body: "Toque para ver em Votações.",
      tag: notice.ballotId,
      url: `/votacoes/${notice.ballotId}`,
    };
  }
  const title =
    notice.proposal === "archive"
      ? `${notice.openedByName} propôs arquivar um lançamento.`
      : `${notice.openedByName} propôs corrigir um lançamento.`;
  return {
    title,
    body: `Motivo: "${notice.reason}"`,
    tag: notice.ballotId,
    url: `/votacoes/${notice.ballotId}`,
  };
}

export function ballotReminderMessage(
  notice: Extract<BallotReminderNotice, { status: "due" }>,
): PushMessage {
  const body =
    notice.kind === "entry"
      ? `Você ainda não votou na proposta de ${notice.openedByName}.`
      : "Você ainda não votou. Toque para ver em Votações.";
  return {
    title: "Faltam 24 h para votar.",
    body,
    tag: notice.ballotId,
    url: `/votacoes/${notice.ballotId}`,
  };
}

export function ballotClosedMessage(notice: BallotClosedNotice): PushMessage {
  const url = `/votacoes/${notice.ballotId}`;
  switch (notice.outcome) {
    case "approved":
      return {
        title: "Votação aprovada.",
        body: "A proposta foi aplicada. Toque para ver o resultado.",
        tag: notice.ballotId,
        url,
      };
    case "rejected":
      return {
        title: "Votação rejeitada.",
        body:
          notice.kind === "member"
            ? "O papel do membro não mudou. Toque para ver o resultado."
            : "O lançamento continua como estava. Toque para ver o resultado.",
        tag: notice.ballotId,
        url,
      };
    case "moot":
      return {
        title: "Votação encerrada: o lançamento foi desfeito.",
        body: "O autor desfez o lançamento antes do prazo. Toque para ver.",
        tag: notice.ballotId,
        url,
      };
    case "no-effect":
      return {
        title: "Votação aprovada, mas sem efeito.",
        body: "A proposta não pôde ser aplicada. Toque para ver o motivo.",
        tag: notice.ballotId,
        url,
      };
  }
}
