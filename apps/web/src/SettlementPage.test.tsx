// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { type Answer, fakeServer } from "./testing";

const id = "01a1c25b-7bf8-7cea-b37d-5194960ba9a0";
const current = "GET /api/projects/current";
const read = `GET /api/projects/${id}/settlement`;
const announce = `POST /api/projects/${id}/settlement/announce`;
const balances = "GET /api/projects/current/balances";

const ok = (body: unknown): Answer => ({ status: 200, body });
const project = (kind = "construction") =>
  ok({ project: { id, name: "Casa", kind }, categories: [] });
const me = (role = "admin") => ok({ name: "Ana", role, memberId: "ana" });
const notAnnounced = ok({ state: "not-announced" });
const notice = {
  announcedAt: "2027-12-01T12:00:00.000Z",
  availableAt: "2027-12-08T12:00:00.000Z",
};
const pending = ok({ state: "pending", ...notice });
const people = ok({
  partners: [
    { memberId: "ana", name: "Ana" },
    { memberId: "bia", name: "Bia" },
  ],
  accounts: [{ id: "caixa", name: "Caixa" }],
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function server(routes: Record<string, Answer> = {}) {
  return fakeServer({
    "GET /api/me": me(),
    [current]: project(),
    [read]: notAnnounced,
    [balances]: people,
    [announce]: { status: 204 },
    ...routes,
  });
}

function open() {
  window.history.replaceState(null, "", "/acerto");
  render(<App />);
  return userEvent.setup();
}

const button = (name: string) => screen.findByRole("button", { name });
const owner = () => screen.getByText(/não define quem é dono do imóvel/);

it("announces only after the confirmation", async () => {
  const api = server();
  api.next(read, notAnnounced, pending);
  const user = open();

  await user.click(await button("Anunciar acerto"));
  expect(screen.getByText(/não tem volta/)).toBeDefined();
  expect(api.sent(announce)).toHaveLength(0);
  await user.click(await button("Voltar"));
  await user.click(await button("Anunciar acerto"));
  await user.click(await button("Sim, anunciar"));

  expect(await screen.findByText(/Acerto anunciado em/)).toBeDefined();
  expect(api.sent(announce)).toHaveLength(1);
});

it.each(["partner", "reader"])("offers a %s no button", async (role) => {
  server({ "GET /api/me": me(role) });
  open();

  expect(await screen.findByText(/ainda não foi anunciado/)).toBeDefined();
  expect(screen.queryByRole("button")).toBeNull();
  expect(owner()).toBeDefined();
});

it("shows the dates and the way to the ballots while waiting", async () => {
  server({ [read]: pending });
  open();

  expect(await screen.findByText(/anunciado em 01\/12\/2027/)).toBeDefined();
  expect(screen.getByText(/a partir de 08\/12\/2027/)).toBeDefined();
  const link = screen.getByRole("link", { name: "Votações ▸" });
  expect(link.getAttribute("href")).toBe("/votacoes");
  expect(screen.queryByRole("button")).toBeNull();
  expect(owner()).toBeDefined();
});

it("shows who pays whom, withdrawals apart from pix", async () => {
  server({
    [read]: ok({
      state: "ready",
      ...notice,
      transfers: [
        {
          kind: "withdrawal",
          from: { accountId: "caixa" },
          to: { memberId: "ana" },
          amountCents: "125050",
        },
        {
          kind: "pix",
          from: { memberId: "bia" },
          to: { memberId: "ana" },
          amountCents: "700",
        },
      ],
    }),
  });
  open();

  const withdrawals = await screen.findByRole("region", { name: "Retiradas" });
  expect(within(withdrawals).getByRole("listitem").textContent).toBe(
    "Caixa → AnaR$ 1.250,50",
  );
  const pix = screen.getByRole("region", { name: "Pix entre sócios" });
  expect(within(pix).getByRole("listitem").textContent).toBe(
    "Bia → AnaR$ 7,00",
  );
  expect(owner()).toBeDefined();
});

it("says so when there is nothing to settle", async () => {
  server({ [read]: ok({ state: "ready", ...notice, transfers: [] }) });
  open();

  expect(await screen.findByText("Não há nada a acertar.")).toBeDefined();
});

it("has no settlement for an ongoing project", async () => {
  server({ [current]: project("ongoing") });
  open();

  expect(await screen.findByText("Este projeto não tem acerto.")).toBeDefined();
});

it.each([
  [current, { status: 404 }, /não há um projeto/],
  [read, { status: 401 }, /Você saiu/],
  [read, { status: 500 }, /Algo deu errado/],
])("explains a failure of %s", async (route, answer, text) => {
  server({ [route]: answer });
  open();

  expect((await screen.findByRole("alert")).textContent).toMatch(text);
});

it("reads the state again after a lost answer", async () => {
  const api = server();
  // The announcement arrived, and its answer did not.
  api.next(read, notAnnounced, "offline", pending);
  api.next(announce, "offline");
  const user = open();

  await user.click(await button("Anunciar acerto"));
  await user.click(await button("Sim, anunciar"));
  await user.click(await button("Tentar de novo"));

  expect(await screen.findByText(/Acerto anunciado em/)).toBeDefined();
  expect(screen.queryByRole("button")).toBeNull();
});

it("says when the server refused the announcement", async () => {
  server({ [announce]: { status: 403 } });
  const user = open();

  await user.click(await button("Anunciar acerto"));
  await user.click(await button("Sim, anunciar"));

  expect((await screen.findByRole("alert")).textContent).toMatch(
    "O acerto não foi anunciado.",
  );
  expect(await button("Anunciar acerto")).toBeDefined();
});
