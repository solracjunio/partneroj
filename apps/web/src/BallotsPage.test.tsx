// @vitest-environment jsdom
import type { BallotSummary } from "@partneroj/contracts";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BallotsPage } from "./BallotsPage";
import { fakeServer } from "./testing";

const ballot = (
  id: string,
  overrides: Partial<BallotSummary> = {},
): BallotSummary => ({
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
  tally: { yes: 1, no: 0, electorate: 3 },
  myVote: null,
  canVote: true,
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BallotsPage", () => {
  it("lets a voter select a member and open a ballot with a reason", async () => {
    const empty = {
      status: 200,
      body: { items: [], next: null, canOpenMemberBallot: true },
    };
    const server = fakeServer({
      "GET /api/ballots?status=open": empty,
      "GET /api/ballots?status=closed": empty,
      "GET /api/members/ballot-candidates": {
        status: 200,
        body: [{ id: "m2", name: "Bruno", role: "reader" }],
      },
      "POST /api/members/m2/ballots": {
        status: 201,
        body: { id: "b3", closesAt: "2026-11-18T12:00:00.000Z" },
      },
    });
    render(<BallotsPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Votar sobre membro" }),
    );
    await userEvent.selectOptions(await screen.findByLabelText("Membro"), "m2");
    await userEvent.type(screen.getByLabelText("Motivo"), "Entrada do Bruno");
    await userEvent.click(
      screen.getByRole("button", { name: "Abrir votação" }),
    );
    expect(server.sent("POST /api/members/m2/ballots")[0]?.body).toBe(
      JSON.stringify({ reason: "Entrada do Bruno" }),
    );
    expect(window.location.pathname).toBe("/votacoes/b3");
    window.history.replaceState(null, "", "/");
  });

  it("lists open ballots first, with the missing vote flagged, then closed", async () => {
    fakeServer({
      "GET /api/ballots?status=open": {
        status: 200,
        body: { items: [ballot("b1")], next: null },
      },
      "GET /api/ballots?status=closed": {
        status: 200,
        body: {
          items: [
            ballot("b2", {
              status: "closed",
              outcome: "rejected",
              canVote: false,
            }),
          ],
          next: null,
        },
      },
    });
    render(<BallotsPage />);
    expect(await screen.findByText("Falta o seu voto")).toBeTruthy();
    expect(screen.getByText("Rejeitada")).toBeTruthy();
    const links = screen.getAllByRole("link", { name: /Arquivar/ });
    expect(links[0]!.getAttribute("href")).toBe("/votacoes/b1");
  });

  it("says so when there is nothing", async () => {
    const empty = { status: 200, body: { items: [], next: null } };
    fakeServer({
      "GET /api/ballots?status=open": empty,
      "GET /api/ballots?status=closed": empty,
    });
    render(<BallotsPage />);
    expect(
      await screen.findByText("Nenhuma votação em andamento."),
    ).toBeTruthy();
    expect(screen.getByText("Nenhuma votação encerrada.")).toBeTruthy();
  });

  it("adds the next page of closed ballots with Ver mais, without asking for the open ones again", async () => {
    const closed = (id: string) =>
      ballot(id, { status: "closed", outcome: "approved", canVote: false });
    const server = fakeServer({
      "GET /api/ballots?status=open": {
        status: 200,
        body: { items: [], next: null },
      },
      "GET /api/ballots?status=closed": {
        status: 200,
        body: { items: [closed("b2")], next: "b2" },
      },
      "GET /api/ballots?status=closed&before=b2": {
        status: 200,
        body: { items: [closed("b3")], next: null },
      },
    });
    render(<BallotsPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Ver mais" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Ver mais" })).toBeNull(),
    );
    const hrefs = screen
      .getAllByRole("link", { name: /Arquivar/ })
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/votacoes/b2", "/votacoes/b3"]);
    expect(server.sent("GET /api/ballots?status=open")).toHaveLength(1);
  });

  it("offers Tentar de novo when offline", async () => {
    fakeServer({
      "GET /api/ballots?status=open": "offline",
      "GET /api/ballots?status=closed": "offline",
    });
    render(<BallotsPage />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeTruthy();
  });
});
