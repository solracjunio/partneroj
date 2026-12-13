// The words of the "Atividades" screen: plain sentences, built from the
// API's feed items (plan section 5, "linguagem simples").
import type { FeedItem } from "@partneroj/contracts";

import { entryKind } from "./entry-kind";
import { formatDate, localDate } from "./expenseDraft";
import { formatCents } from "./money";

export interface FeedText {
  /** One sentence: who did what, how much and where. */
  headline: string;
  /** The description or the reason, and the day of the entry. */
  details: string[];
  /** Badges: "Novo" until read; "Desfeito" on an entry undone later. */
  badges: ("Novo" | "Desfeito")[];
}

/** "R$ 150,00", also for a reversal, whose amount comes negative. */
function reais(cents: string): string {
  return `R$ ${formatCents(cents.replace(/^-/, ""))}`;
}

/**
 * The sentence for an item. `meId` is the signed-in member: their own
 * activities say "Você". Example: "João fez um gasto de R$ 150,00 em
 * Material."
 */
export function describeItem(item: FeedItem, meId: string): FeedText {
  const badges: FeedText["badges"] = item.unread ? ["Novo"] : [];
  if (item.action === "emergency_admin_created") {
    return {
      headline: `Um novo administrador foi criado pelo procedimento de emergência: ${item.targetMember!.name}.`,
      details: [],
      badges,
    };
  }

  const who = item.actor!.id === meId ? "Você" : item.actor!.name;
  if (item.action === "member_promoted" || item.action === "member_demoted") {
    const role = item.action === "member_promoted" ? "Administrador" : "Sócio";
    return {
      headline: `${who} mudou o papel de ${item.targetMember!.name} para ${role}.`,
      details: [],
      badges,
    };
  }
  const entry = item.entry;

  if (entry === null) {
    return {
      headline: `${who} entrou no Partneroj.`,
      details: [],
      badges,
    };
  }

  const where = entry.category === null ? "" : ` em ${entry.category}`;
  const kind = entryKind(entry.type);
  const expense = entry.type === "expense";
  const date = formatDate(entry.occurredOn);
  const day = expense ? `Gasto do dia ${date}` : `Data do lançamento: ${date}`;
  const value = `${reais(entry.amountCents)}${where}`;

  if (item.action === "entry_reversed") {
    return {
      headline: `${who} desfez ${kind.definite} de ${value}.`,
      details: [`Motivo: "${entry.reversalReason ?? ""}"`, day],
      badges,
    };
  }

  if (entry.reversedBy !== null) badges.push("Desfeito");
  const verb = expense ? "fez" : "registrou";
  return {
    headline: `${who} ${verb} ${kind.indefinite} de ${value}.`,
    details: [
      ...(entry.description === null ? [] : [`"${entry.description}"`]),
      day,
    ],
    badges,
  };
}

/**
 * When it happened, in the phone's own time: "Hoje, 09:54", "Ontem,
 * 18:02" or "05/11/2026, 09:54".
 */
export function formatWhen(at: string, now: Date): string {
  const when = new Date(at);
  const time = `${String(when.getHours()).padStart(2, "0")}:${String(
    when.getMinutes(),
  ).padStart(2, "0")}`;
  const day = localDate(when);
  if (day === localDate(now)) return `Hoje, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day === localDate(yesterday)) return `Ontem, ${time}`;
  return `${formatDate(day)}, ${time}`;
}

/** The link text of a receipt: a photo or a PDF. */
export function receiptLabel(contentType: string): string {
  return contentType === "application/pdf"
    ? "Ver comprovante (PDF)"
    : "Ver foto do comprovante";
}

/** The ids to mark as read: the page's items still new to the reader. */
export function unreadIds(items: FeedItem[]): string[] {
  return items.filter((item) => item.unread).map((item) => item.id);
}

/** The home button: "Atividades", or "Atividades (3 novas)". */
export function feedButtonLabel(unread: number): string {
  if (unread <= 0) return "Atividades";
  return `Atividades (${unread} ${unread === 1 ? "nova" : "novas"})`;
}
