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

  it("says nothing was opened when offline, and keeps what was typed", async () => {
    server("offline");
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
      "não foi aberta",
    );
    expect(changed).not.toHaveBeenCalled();
  });
});
