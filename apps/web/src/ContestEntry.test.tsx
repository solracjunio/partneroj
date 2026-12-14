// @vitest-environment jsdom
import type { EntryDetails } from "@partneroj/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContestEntry } from "./ContestEntry";
import { fakeServer } from "./testing";

const joao = { id: "01a1c25b-7bf8-7cea-b37d-5194960ba990", name: "João" };
const category = "01a1c25b-7bf8-7cea-b37d-5194960ba991";
const ballot = "01a1c25b-7bf8-7cea-b37d-5194960ba992";
const routes = {
  open: "POST /api/entries/e1/ballots",
  project: "GET /api/projects/current",
  categories: "GET /api/categories",
};

const entry = (overrides: Partial<EntryDetails> = {}): EntryDetails => ({
  id: "e1",
  project: { id: "01a1c25b-7bf8-7cea-b37d-5194960ba993", name: "Casa" },
  type: "expense",
  amountCents: "15000",
  occurredOn: "2026-11-10",
  accrualOn: "2026-10-01",
  category: "Material",
  categoryId: category,
  description: "cimento",
  fromMember: joao,
  fromAccount: null,
  toMember: null,
  toAccount: null,
  paidBy: joao,
  author: joao,
  recordedAt: "2026-11-10T12:00:00.000Z",
  receipts: [],
  status: "confirmed",
  reversal: null,
  reversalOf: null,
  canReverse: false,
  canAddReceipt: false,
  canContest: true,
  contestParticipants: [joao],
  openBallotId: null,
  ballotRule: "majority",
  ...overrides,
});

const server = (open: { status: number; body?: unknown } | "offline") =>
  fakeServer({
    [routes.open]: open,
    [routes.categories]: {
      status: 200,
      body: [
        { id: category, name: "Material de construção", archivedAt: null },
      ],
    },
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ContestEntry", () => {
  it("shows nothing to do when the server says the member cannot contest", () => {
    render(
      <ContestEntry entry={entry({ canContest: false })} onChanged={vi.fn()} />,
    );
    expect(
      screen.queryByRole("button", { name: "Discordo deste lançamento" }),
    ).toBeNull();
  });

  it.each([
    ["majority", "Se mais da metade concordar"],
    ["unanimity", "Se todos concordarem"],
  ] as const)("explains the %s rule before opening", async (rule, text) => {
    render(
      <ContestEntry entry={entry({ ballotRule: rule })} onChanged={vi.fn()} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    expect(
      screen.getByText(/Os sócios votam, você também/).textContent,
    ).toContain(text);
  });

  it("links to the open ballot", () => {
    render(
      <ContestEntry
        entry={entry({ canContest: false, openBallotId: ballot })}
        onChanged={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("link", { name: /Há uma votação/ }).getAttribute("href"),
    ).toBe(`/votacoes/${ballot}`);
  });

  it("opens nothing on the first tap, then sends the archive with the reason", async () => {
    const fake = server({ status: 201, body: { id: ballot, closesAt: "x" } });
    const changed = vi.fn(() => Promise.resolve());
    render(<ContestEntry entry={entry()} onChanged={changed} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    expect(fake.sent(routes.open)).toHaveLength(0);
    await userEvent.type(
      screen.getByLabelText("Por que você discorda?"),
      "não é da obra",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect(JSON.parse(fake.sent(routes.open)[0]!.body as string)).toEqual({
      reason: "não é da obra",
      proposal: { kind: "archive" },
    });
    expect((await screen.findByRole("status")).textContent).toContain(
      "Votação aberta",
    );
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("asks for the reason before sending", async () => {
    const fake = server({ status: 201, body: { id: ballot } });
    render(<ContestEntry entry={entry()} onChanged={vi.fn()} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect(
      screen.getByText("Escreva o motivo, com até 200 letras."),
    ).toBeTruthy();
    expect(fake.sent(routes.open)).toHaveLength(0);
  });

  it("proposes a correction of an expense, prefilled from the entry", async () => {
    const fake = server({ status: 201, body: { id: ballot } });
    render(<ContestEntry entry={entry()} onChanged={vi.fn()} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.click(screen.getByLabelText(/Corrigir os dados/));
    const amount = await screen.findByLabelText("Valor (R$)");
    expect(screen.getByLabelText<HTMLSelectElement>("O que foi").value).toBe(
      category,
    );
    expect(fake.sent(routes.project)).toHaveLength(0);
    expect((amount as HTMLInputElement).value).toBe("150,00");
    await userEvent.clear(amount);
    await userEvent.type(amount, "120,50");
    await userEvent.type(
      screen.getByLabelText("Por que você discorda?"),
      "valor errado",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Revisar correção" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect(JSON.parse(fake.sent(routes.open)[0]!.body as string)).toEqual({
      reason: "valor errado",
      proposal: {
        kind: "correct",
        entry: {
          type: "expense",
          amountCents: "12050",
          occurredOn: "2026-11-10",
          accrualOn: "2026-10-01",
          description: "cimento",
          from: { memberId: joao.id },
          categoryId: category,
        },
      },
    });
  });

  it("offers only archiving for an entry that is not a pocket expense", async () => {
    server({ status: 201, body: { id: ballot } });
    render(
      <ContestEntry entry={entry({ paidBy: null })} onChanged={vi.fn()} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    expect(screen.queryByLabelText(/Corrigir os dados/)).toBeNull();
  });

  it("reuses historical options and reviews the edited contribution before opening a ballot", async () => {
    const account = { id: ballot, name: "Caixa zerado", archivedAt: null };
    const reader = { id: category, name: "Leitor com peso" };
    const fake = fakeServer({
      [routes.open]: { status: 201, body: { id: ballot } },
      "GET /api/accounts": { status: 200, body: [account] },
    });
    render(
      <ContestEntry
        entry={entry({
          type: "contribution",
          paidBy: null,
          categoryId: null,
          category: null,
          toAccount: account,
          contestParticipants: [joao, reader],
        })}
        onChanged={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.click(screen.getByLabelText(/Corrigir os dados/));
    const member =
      await screen.findByLabelText<HTMLSelectElement>("De qual sócio sai");
    expect(member.value).toBe(joao.id);
    expect(
      screen.getByLabelText<HTMLSelectElement>("Em qual conta entra").value,
    ).toBe(account.id);
    await userEvent.selectOptions(member, reader.id);
    await userEvent.type(
      screen.getByLabelText("Por que você discorda?"),
      "sócio errado",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Revisar correção" }),
    );
    expect(
      screen.getByRole("table", { name: "Comparação da correção" }).textContent,
    ).toContain(reader.name);
    expect(fake.sent(routes.open)).toHaveLength(0);
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect(fake.sent(routes.open)).toHaveLength(1);
    expect(JSON.parse(fake.sent(routes.open)[0]!.body as string)).toEqual({
      reason: "sócio errado",
      proposal: {
        kind: "correct",
        entry: {
          type: "contribution",
          amountCents: "15000",
          occurredOn: "2026-11-10",
          accrualOn: "2026-10-01",
          description: "cimento",
          accountId: account.id,
          memberId: reader.id,
        },
      },
    });
  });

  it("does not silently substitute an active category with the same name", async () => {
    const fake = server({ status: 201, body: { id: ballot } });
    fake.next(routes.categories, {
      status: 200,
      body: [{ id: ballot, name: "Material", archivedAt: null }],
    });
    render(<ContestEntry entry={entry()} onChanged={vi.fn()} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.click(screen.getByLabelText(/Corrigir os dados/));
    expect(
      await screen.findByText(/categoria original \(Material\)/i),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>("O que foi").value).toBe(
      "",
    );
  });

  it("lets an in-kind correction remove an unavailable category explicitly without fetching accounts", async () => {
    const fake = server({ status: 201, body: { id: ballot } });
    fake.next(routes.categories, {
      status: 200,
      body: [{ id: category, name: "Material", archivedAt: "2027-01-01" }],
    });
    render(
      <ContestEntry
        entry={entry({ type: "in-kind", accrualOn: "2026-11-10" })}
        onChanged={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.click(screen.getByLabelText(/Corrigir os dados/));
    const choices =
      await screen.findByLabelText<HTMLSelectElement>("Categoria");
    expect(choices.value).toBe(category);
    await userEvent.type(
      screen.getByLabelText("Por que você discorda?"),
      "data errada",
    );
    const review = screen.getByRole("button", { name: "Revisar correção" });
    await userEvent.click(review);
    expect(screen.queryByRole("table")).toBeNull();
    await userEvent.selectOptions(choices, "");
    await userEvent.clear(screen.getByLabelText("Data"));
    await userEvent.type(screen.getByLabelText("Data"), "2026-11-09");
    await userEvent.click(review);
    const table = screen.getByRole("table");
    expect(table.textContent).toContain("Material");
    expect(
      screen.getByRole("row", { name: /Competência/ }).textContent,
    ).toContain("09/11/2026");
    expect(fake.sent("GET /api/accounts")).toHaveLength(0);
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect(JSON.parse(fake.sent(routes.open)[0]!.body as string)).toEqual({
      reason: "data errada",
      proposal: {
        kind: "correct",
        entry: {
          type: "in-kind",
          amountCents: "15000",
          occurredOn: "2026-11-09",
          description: "cimento",
          memberId: joao.id,
        },
      },
    });
  });

  it("reloads on a 409 and says why nothing was opened", async () => {
    server({ status: 409 });
    const changed = vi.fn(() => Promise.resolve());
    render(<ContestEntry entry={entry()} onChanged={changed} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.type(screen.getByLabelText("Por que você discorda?"), "x");
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "já tem ou já teve",
    );
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("checks for a ballot after losing the response without posting again", async () => {
    const fake = fakeServer({
      [routes.open]: "offline",
      "GET /api/entries/e1": {
        status: 200,
        body: entry({ openBallotId: ballot, canContest: false }),
      },
    });
    const changed = vi.fn(() => Promise.resolve());
    render(<ContestEntry entry={entry()} onChanged={changed} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.type(screen.getByLabelText("Por que você discorda?"), "x");
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Não foi possível confirmar",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Verificar se a votação abriu" }),
    );
    expect(
      await screen.findByRole("link", { name: /Ver e votar/ }),
    ).toBeTruthy();
    expect(fake.sent(routes.open)).toHaveLength(1);
    expect(changed).not.toHaveBeenCalled();
  });

  it("keeps the draft and shows the reason for a refused correction", async () => {
    const fake = server({
      status: 422,
      body: { message: "category-not-found" },
    });
    render(<ContestEntry entry={entry()} onChanged={vi.fn()} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.click(screen.getByLabelText(/Corrigir os dados/));
    const amount = await screen.findByLabelText<HTMLInputElement>("Valor (R$)");
    await userEvent.clear(amount);
    await userEvent.type(amount, "130,00");
    await userEvent.type(
      screen.getByLabelText("Por que você discorda?"),
      "valor",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Revisar correção" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /categoria.*disponível/,
    );
    expect(screen.getByLabelText<HTMLInputElement>("Valor (R$)").value).toBe(
      "130,00",
    );
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("Por que você discorda?")
        .value,
    ).toBe("valor");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Revisar correção",
      }).disabled,
    ).toBe(true);
    fake.next(routes.categories, { status: 200, body: [] });
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    expect(
      (await screen.findByLabelText<HTMLSelectElement>("O que foi")).value,
    ).toBe("");
    expect(screen.getByLabelText<HTMLInputElement>("Valor (R$)").value).toBe(
      "130,00",
    );
  });

  it("requires a visible participant when the original one is unavailable", async () => {
    const reader = { id: category, name: "Leitor com peso" };
    server({ status: 201, body: { id: ballot } });
    render(
      <ContestEntry
        entry={entry({
          type: "in-kind",
          category: null,
          categoryId: null,
          contestParticipants: [reader],
        })}
        onChanged={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.type(
      screen.getByLabelText("Por que você discorda?"),
      "Sócio",
    );
    await userEvent.click(screen.getByLabelText(/Corrigir os dados/));
    const member = await screen.findByLabelText<HTMLSelectElement>(
      "Qual sócio aportou o bem",
    );
    expect(member.value).toBe("");
    await userEvent.click(
      screen.getByRole("button", { name: "Revisar correção" }),
    );
    expect(screen.queryByRole("table")).toBeNull();
    await userEvent.selectOptions(member, reader.id);
    await userEvent.click(
      screen.getByRole("button", { name: "Revisar correção" }),
    );
    expect(screen.getByRole("row", { name: /Origem/ }).textContent).toContain(
      joao.name,
    );
    expect(screen.getByRole("row", { name: /Origem/ }).textContent).toContain(
      reader.name,
    );
  });

  it("keeps valid choices when retrying an account refresh after a failure", async () => {
    const from = { id: ballot, name: "Banco", archivedAt: null };
    const to = { id: category, name: "Caixa", archivedAt: null };
    const reserve = { id: joao.id, name: "Reserva", archivedAt: null };
    const accounts = "GET /api/accounts";
    const fake = fakeServer({
      [accounts]: { status: 200, body: [from, to, reserve] },
      [routes.open]: { status: 422, body: { message: "account-not-found" } },
    });
    render(
      <ContestEntry
        entry={entry({ type: "transfer", fromAccount: from, toAccount: to })}
        onChanged={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discordo deste lançamento" }),
    );
    await userEvent.click(screen.getByLabelText(/Corrigir os dados/));
    await screen.findByLabelText("Em qual conta entra");
    await userEvent.type(
      screen.getByLabelText("Por que você discorda?"),
      "Conta errada",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Revisar correção" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: abrir votação" }),
    );
    fake.next(accounts, "offline");
    await userEvent.click(
      await screen.findByRole("button", { name: "Atualizar opções" }),
    );
    fake.next(accounts, { status: 200, body: [from, reserve] });
    await userEvent.click(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    );
    const destination = await screen.findByLabelText<HTMLSelectElement>(
      "Em qual conta entra",
    );
    expect(destination.value).toBe("");
    expect(
      screen.getByLabelText<HTMLSelectElement>("De qual conta sai").value,
    ).toBe(from.id);
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("Por que você discorda?")
        .value,
    ).toBe("Conta errada");
    await userEvent.selectOptions(destination, reserve.id);
    await userEvent.click(
      screen.getByRole("button", { name: "Revisar correção" }),
    );
    expect(screen.getByRole("row", { name: /Destino/ }).textContent).toContain(
      reserve.name,
    );
    expect(fake.sent(routes.open)).toHaveLength(1);
  });
});
