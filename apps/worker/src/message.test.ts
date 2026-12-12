import type {
  BallotClosedNotice,
  BallotOpenedNotice,
  BallotReminderNotice,
  EntryNotice,
} from "@partneroj/db";
import { describe, expect, it } from "vitest";

import {
  ballotClosedMessage,
  ballotOpenedMessage,
  ballotReminderMessage,
  emergencyMessage,
  entryMessage,
} from "./message.js";

it("sends a generic emergency message that opens Atividades", () => {
  expect(emergencyMessage("activity-id")).toEqual({
    title: "Um novo administrador foi criado pelo procedimento de emergência.",
    body: "Toque para ver em Atividades.",
    tag: "activity-id",
    url: "/atividades",
  });
});

const entryId = "01a1c25b-7bf8-7cea-b37d-5194960ba97f";
const undoneId = "01a1c25b-6e0e-789c-be70-3b6100b2b90e";

const expense: EntryNotice = {
  entryId,
  type: "expense",
  amount: 120000n,
  category: "Material",
  description: "cimento e areia",
  authorName: "João",
  partnerName: null,
  reversalOf: null,
  reversalReason: null,
  createdAt: new Date("2027-01-12T12:00:00Z"),
  subscriptionIds: [],
};

describe("entryMessage", () => {
  it("says a contribution or a withdrawal, naming the partner when it is another's", () => {
    const base = { ...expense, category: null, description: null };
    expect(entryMessage({ ...base, type: "contribution" }).title).toBe(
      "João registrou um aporte de R$ 1.200,00.",
    );
    expect(
      entryMessage({ ...base, type: "contribution", partnerName: "Maria" })
        .title,
    ).toBe("João registrou um aporte de R$ 1.200,00 em nome de Maria.");
    expect(entryMessage({ ...base, type: "withdrawal" }).title).toBe(
      "João registrou uma retirada de R$ 1.200,00.",
    );
    expect(
      entryMessage({ ...base, type: "withdrawal", partnerName: "Maria" }).title,
    ).toBe("João registrou uma retirada de R$ 1.200,00 para Maria.");
  });

  it("says who spent how much and where, as the feed does", () => {
    expect(entryMessage(expense)).toEqual({
      title: "João fez um gasto de R$ 1.200,00 em Material.",
      body: '"cimento e areia"',
      tag: entryId,
      url: `/lancamento/${entryId}`,
    });
  });

  it("points to the details when there is no description", () => {
    expect(entryMessage({ ...expense, description: null }).body).toBe(
      "Toque para ver os detalhes.",
    );
  });

  it("leaves the place out when there is no category", () => {
    expect(entryMessage({ ...expense, category: null }).title).toBe(
      "João fez um gasto de R$ 1.200,00.",
    );
  });

  it("says registrou for an entry that is not an expense", () => {
    expect(entryMessage({ ...expense, type: "income" }).title).toBe(
      "João registrou R$ 1.200,00 em Material.",
    );
  });

  it("tells about an undo with the reason, and opens the entry undone", () => {
    const reversal: EntryNotice = {
      ...expense,
      entryId,
      amount: -120000n,
      reversalOf: undoneId,
      reversalReason: "lancei duas vezes",
    };

    expect(entryMessage(reversal)).toEqual({
      title: "João desfez o gasto de R$ 1.200,00 em Material.",
      body: 'Motivo: "lancei duas vezes"',
      tag: entryId,
      url: `/lancamento/${undoneId}`,
    });
  });

  it("shows cents", () => {
    expect(entryMessage({ ...expense, amount: 1n }).title).toBe(
      "João fez um gasto de R$ 0,01 em Material.",
    );
  });
});

const ballotId = "01a1c25b-7bf8-7cea-b37d-5194960ba97f";

describe("ballot messages", () => {
  const opened: BallotOpenedNotice = {
    ballotId,
    kind: "entry",
    proposal: "archive",
    openedByName: "Maria",
    reason: "Gasto duplicado",
    createdAt: new Date("2027-01-12T12:00:00Z"),
    closesAt: new Date("2027-01-19T12:00:00Z"),
    subscriptionIds: [],
  };

  it("formats ballotOpenedMessage for archive, correct and generic ballots", () => {
    expect(ballotOpenedMessage(opened)).toEqual({
      title: "Maria propôs arquivar um lançamento.",
      body: 'Motivo: "Gasto duplicado"',
      tag: ballotId,
      url: `/votacoes/${ballotId}`,
    });
    expect(ballotOpenedMessage({ ...opened, proposal: "correct" }).title).toBe(
      "Maria propôs corrigir um lançamento.",
    );
    expect(
      ballotOpenedMessage({ ...opened, kind: "member", proposal: null }),
    ).toEqual({
      title: "Uma votação na sociedade foi aberta.",
      body: "Toque para ver em Votações.",
      tag: ballotId,
      url: `/votacoes/${ballotId}`,
    });
  });

  it("formats ballotReminderMessage without naming who voted or abstained", () => {
    const reminder: Extract<BallotReminderNotice, { status: "due" }> = {
      status: "due",
      ballotId,
      kind: "entry",
      proposal: "archive",
      openedByName: "Maria",
      createdAt: new Date("2027-01-18T12:00:00Z"),
      closesAt: new Date("2027-01-19T12:00:00Z"),
      subscriptionIds: [],
    };
    expect(ballotReminderMessage(reminder)).toEqual({
      title: "Faltam 24 h para votar.",
      body: "Você ainda não votou na proposta de Maria.",
      tag: ballotId,
      url: `/votacoes/${ballotId}`,
    });
    expect(
      ballotReminderMessage({ ...reminder, kind: "member", proposal: null }),
    ).toEqual({
      title: "Faltam 24 h para votar.",
      body: "Você ainda não votou. Toque para ver em Votações.",
      tag: ballotId,
      url: `/votacoes/${ballotId}`,
    });
  });

  it("formats ballotClosedMessage for all four outcomes", () => {
    const base: BallotClosedNotice = {
      ballotId,
      kind: "entry",
      proposal: "archive",
      outcome: "approved",
      outcomeReason: null,
      createdAt: new Date("2027-01-19T12:00:00Z"),
      subscriptionIds: [],
    };

    expect(ballotClosedMessage(base)).toEqual({
      title: "Votação aprovada.",
      body: "A proposta foi aplicada. Toque para ver o resultado.",
      tag: ballotId,
      url: `/votacoes/${ballotId}`,
    });
    expect(ballotClosedMessage({ ...base, outcome: "rejected" }).title).toBe(
      "Votação rejeitada.",
    );
    expect(ballotClosedMessage({ ...base, outcome: "moot" })).toMatchObject({
      title: "Votação encerrada: o lançamento foi desfeito.",
      tag: ballotId,
      url: `/votacoes/${ballotId}`,
    });
    expect(
      ballotClosedMessage({
        ...base,
        outcome: "no-effect",
        outcomeReason: "account-overdrawn",
      }).title,
    ).toBe("Votação aprovada, mas sem efeito.");
  });

  it("does not refer to an entry when a member ballot is rejected", () => {
    const message = ballotClosedMessage({
      ballotId,
      kind: "member",
      proposal: null,
      outcome: "rejected",
      outcomeReason: null,
      createdAt: new Date("2027-01-19T12:00:00Z"),
      subscriptionIds: [],
    });
    expect(message.body).toBe(
      "O papel do membro não mudou. Toque para ver o resultado.",
    );
  });
});
