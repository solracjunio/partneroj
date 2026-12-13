// @vitest-environment jsdom
import type { BallotDetails } from "@partneroj/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BallotPage } from "./BallotPage";
import { fakeServer } from "./testing";

const id = "01a1c25b-7bf8-7cea-b37d-5194960ba990";
const routes = {
  ballot: `GET /api/ballots/${id}`,
  vote: `POST /api/ballots/${id}/votes`,
};

const open = (overrides: Partial<BallotDetails> = {}): BallotDetails => ({
  id,
  kind: "entry",
  targetMember: null,
  proposedRole: null,
  entryId: "e1",
  entry: {
    id: "e1",
    type: "expense",
    amountCents: "15000",
    occurredOn: "2026-11-10",
    category: "Material",
    description: null,
  },
  proposal: "archive",
  rule: "unanimity",
  reason: "valor errado",
  openedBy: { id: "m1", name: "Ana" },
  openedAt: "2026-11-11T12:00:00.000Z",
  closesAt: "2026-11-14T12:00:00.000Z",
  status: "open",
  outcome: null,
  outcomeReason: null,
  closedAt: null,
  tally: { yes: 0, no: 0, electorate: 2 },
  myVote: null,
  canVote: true,
  electorate: [
    { member: { id: "m1", name: "Ana" }, vote: null, at: null },
    { member: { id: "m2", name: "Beto" }, vote: null, at: null },
  ],
  proposedEntry: null,
  ...overrides,
});

const voted = (): BallotDetails =>
  open({
    canVote: false,
    myVote: "yes",
    tally: { yes: 1, no: 0, electorate: 2 },
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BallotPage", () => {
  it("shows the frozen member proposal and why it had no effect", async () => {
    fakeServer({
      [routes.ballot]: {
        status: 200,
        body: open({
          kind: "member",
          entryId: null,
          entry: null,
          proposal: null,
          targetMember: { id: "m2", name: "Beto" },
          proposedRole: "reader",
          outcome: "no-effect",
          outcomeReason: "too-few-admins",
          canVote: false,
          status: "closed",
        }),
      },
    });
    render(<BallotPage id={id} />);
    expect(
      await screen.findByRole("heading", { name: "Tornar Beto leitor" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "A sociedade precisa manter pelo menos dois administradores.",
      ),
    ).toBeTruthy();
  });

  it("shows what is proposed, why and who votes", async () => {
    fakeServer({ [routes.ballot]: { status: 200, body: open() } });
    render(<BallotPage id={id} />);
    expect(
      await screen.findByRole("heading", {
        name: "Arquivar o lançamento de R$ 150,00 em Material",
      }),
    ).toBeTruthy();
    expect(screen.getByText("valor errado")).toBeTruthy();
    expect(screen.getByText("Beto: ainda não votou")).toBeTruthy();
  });

  it("compares the original entry and proposed correction before the vote", async () => {
    const server = fakeServer({
      [routes.ballot]: {
        status: 200,
        body: open({
          proposal: "correct",
          proposedEntry: {
            type: "expense",
            amountCents: "12000",
            occurredOn: "2026-11-12",
            accrualOn: "2026-10-01",
            fromMember: { id: "m2", name: "Beto" },
            fromAccount: null,
            toMember: null,
            toAccount: null,
            category: { id: "c2", name: "Serviço" },
            description: "Valor corrigido",
          },
        }),
      },
      "GET /api/entries/e1": {
        status: 200,
        body: {
          ...open().entry,
          accrualOn: "2026-09-01",
          fromMember: { id: "m1", name: "Ana" },
          fromAccount: null,
          toMember: null,
          toAccount: null,
          description: "Valor original",
        },
      },
    });
    server.next("GET /api/entries/e1", "offline");
    render(<BallotPage id={id} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /lançamento original/,
    );
    expect(screen.getByText("Valor corrigido")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Concordo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Não concordo" })).toBeNull();
    expect(server.sent(routes.vote)).toHaveLength(0);
    await userEvent.click(
      screen.getByRole("button", { name: "Tentar de novo" }),
    );
    const comparison = await screen.findByRole("table", {
      name: "Comparação da correção",
    });
    expect(comparison.textContent).toMatch(/Original.*Proposta/);
    expect(comparison.textContent).toMatch(
      /Competência.*01\/09\/2026.*01\/10\/2026/,
    );
    expect(comparison.textContent).toMatch(/Origem.*Ana.*Beto/);
    expect(comparison.textContent).toMatch(/Categoria.*Material.*Serviço/);
    expect(comparison.textContent).toMatch(
      /Descrição.*Valor original.*Valor corrigido/,
    );
    expect(comparison.textContent).toMatch(/Valor.*150,00.*120,00/);
    expect(comparison.textContent).toMatch(
      /Data do lançamento.*10\/11\/2026.*12\/11\/2026/,
    );
    expect(
      comparison.compareDocumentPosition(
        screen.getByRole("button", { name: "Concordo" }),
      ),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(server.sent("GET /api/entries/e1")).toHaveLength(2);
    expect(server.sent(routes.ballot)).toHaveLength(2);
  });

  it("sends nothing on the first tap, and the vote on Confirmar", async () => {
    const server = fakeServer({
      [routes.ballot]: { status: 200, body: open() },
      [routes.vote]: { status: 204 },
    });
    server.next(
      routes.ballot,
      { status: 200, body: open() },
      {
        status: 200,
        body: voted(),
      },
    );
    render(<BallotPage id={id} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Concordo" }),
    );
    expect(server.sent(routes.vote)).toHaveLength(0);
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: Concordo" }),
    );
    expect(JSON.parse(server.sent(routes.vote)[0]!.body as string)).toEqual({
      vote: "yes",
    });
    expect(await screen.findByText("Você votou: Concordo.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Concordo" })).toBeNull();
  });

  it("sends Não concordo as no", async () => {
    const server = fakeServer({
      [routes.ballot]: { status: 200, body: open() },
      [routes.vote]: { status: 204 },
    });
    render(<BallotPage id={id} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Não concordo" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: Não concordo" }),
    );
    expect(JSON.parse(server.sent(routes.vote)[0]!.body as string)).toEqual({
      vote: "no",
    });
  });

  it("reloads on a 409 and shows the server's state, not a generic error", async () => {
    const closed = open({
      status: "closed",
      outcome: "approved",
      canVote: false,
      closedAt: "2026-11-12T12:00:00.000Z",
    });
    const server = fakeServer({
      [routes.ballot]: { status: 200, body: closed },
      [routes.vote]: { status: 409 },
    });
    server.next(routes.ballot, { status: 200, body: open() });
    render(<BallotPage id={id} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Concordo" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: Concordo" }),
    );
    expect(await screen.findByText("Aprovada")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("já terminou");
    expect(server.sent(routes.ballot)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Concordo" })).toBeNull();
  });

  it("says the vote went in when only the refresh after it fails", async () => {
    const server = fakeServer({
      [routes.ballot]: { status: 200, body: open() },
      [routes.vote]: { status: 204 },
    });
    server.next(routes.ballot, { status: 200, body: open() }, "offline");
    render(<BallotPage id={id} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Concordo" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: Concordo" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("foi registrado");
    expect(alert.textContent).not.toContain("não foi enviado");
  });

  it("keeps the buttons and says the vote was not sent when offline", async () => {
    const server = fakeServer({
      [routes.ballot]: { status: 200, body: open() },
      [routes.vote]: "offline",
    });
    render(<BallotPage id={id} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Concordo" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: Concordo" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "não foi enviado",
    );
    expect(screen.getByRole("button", { name: "Não concordo" })).toBeTruthy();
    expect(server.sent(routes.ballot)).toHaveLength(1);
  });

  it("says the member cannot vote on a 403, and Cancelar sends nothing", async () => {
    const server = fakeServer({
      [routes.ballot]: { status: 200, body: open() },
      [routes.vote]: { status: 403 },
    });
    render(<BallotPage id={id} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Não concordo" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(server.sent(routes.vote)).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Concordo" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar: Concordo" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "não pode votar",
    );
  });

  it("shows no buttons when the server says the member cannot vote", async () => {
    fakeServer({
      [routes.ballot]: { status: 200, body: open({ canVote: false }) },
    });
    render(<BallotPage id={id} />);
    await screen.findByText("valor errado");
    expect(screen.queryByRole("button", { name: "Concordo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Não concordo" })).toBeNull();
  });

  it("says when the ballot is not found", async () => {
    fakeServer({ [routes.ballot]: { status: 404 } });
    render(<BallotPage id={id} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Não achamos",
    );
  });
});
