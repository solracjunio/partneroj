// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { fakeServer, stubDisplayMode } from "./testing";

const project = { id: "01a1c25b-7bf8-7cea-b37d-5194960ba9a0", name: "Casa" };
const byCategory = "GET /api/projects/current/reports/categories";
const monthly = "GET /api/projects/current/reports/monthly";
const usage = "GET /api/reports/usage";
const me = (role: "admin" | "partner") => ({
  status: 200,
  body: { name: "João", role, memberId: project.id },
});

const categories = {
  project,
  categories: [
    { categoryId: "c1", name: "Cimento", totalCents: "125050" },
    { categoryId: null, name: null, totalCents: "700" },
  ],
  totalCents: "125750",
  inKindCents: "3001",
};
const months = {
  project,
  months: [
    {
      month: "2027-02",
      expenseCents: "700",
      incomeCents: "0",
      inKindCents: "0",
    },
    {
      month: "2027-01",
      expenseCents: "125050",
      incomeCents: "501",
      inKindCents: "3001",
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function server(routes: Parameters<typeof fakeServer>[0] = {}) {
  return fakeServer({
    "GET /api/me": me("partner"),
    [byCategory]: { status: 200, body: categories },
    [monthly]: { status: 200, body: months },
    ...routes,
  });
}

function open() {
  window.history.replaceState(null, "", "/relatorios");
  render(<App />);
  return userEvent.setup();
}

const section = (name: string) => screen.findByRole("region", { name });
const lines = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent);

it("shows the expenses by category, with in-kind apart", async () => {
  server();
  open();

  const list = await section("Gastos por categoria");
  expect(lines(list)).toEqual(["CimentoR$ 1.250,50", "Sem categoriaR$ 7,00"]);
  expect(within(list).getByText("Total: R$ 1.257,50")).toBeDefined();
  expect(
    within(list).getByText("Aporte em bens, fora do total: R$ 30,01"),
  ).toBeDefined();
  expect(
    screen.getByRole("heading", { name: "Relatórios · Casa" }),
  ).toBeDefined();
});

it("shows each month in the API's order, without the zero values", async () => {
  server();
  open();

  expect(lines(await section("Fluxo mensal"))).toEqual([
    "Fevereiro de 2027Gastos: R$ 7,00",
    "Janeiro de 2027Gastos: R$ 1.250,50Receitas: R$ 5,01" +
      "Aportes em bens: R$ 30,01",
  ]);
});

it("says so in each list of a project without entries", async () => {
  server({
    [byCategory]: {
      status: 200,
      body: { project, categories: [], totalCents: "0", inKindCents: "0" },
    },
    [monthly]: { status: 200, body: { project, months: [] } },
  });
  open();

  const expenses = await section("Gastos por categoria");
  expect(within(expenses).getByText("Nenhum gasto ainda.")).toBeDefined();
  expect(within(expenses).queryByText(/Aporte em bens/)).toBeNull();
  expect(
    within(await section("Fluxo mensal")).getByText("Nenhum movimento ainda."),
  ).toBeDefined();
});

it("shows an admin how much the partnership used the app", async () => {
  server({
    "GET /api/me": me("admin"),
    [usage]: {
      status: 200,
      body: { entryCount: 12, expenseCents: "125750", monthCount: 3 },
    },
  });
  open();

  expect(lines(await section("Uso · toda a sociedade"))).toEqual([
    "Lançamentos12",
    "Valor registrado em gastosR$ 1.257,50",
    "Meses com lançamento3",
  ]);
});

it("neither shows nor asks for the usage to who is not an admin", async () => {
  const api = server();
  open();

  await section("Fluxo mensal");
  expect(screen.queryByRole("region", { name: /^Uso/ })).toBeNull();
  expect(api.sent(usage)).toEqual([]);
});

it("offers to try again without connection", async () => {
  const api = server();
  api.next(monthly, "offline");
  const user = open();

  await user.click(
    await screen.findByRole("button", { name: "Tentar de novo" }),
  );

  expect(await section("Fluxo mensal")).toBeDefined();
});

it.each([
  [404, /não há um projeto/],
  [401, /Você saiu/],
])("explains a %i, with nothing to retry", async (status, text) => {
  server({ [byCategory]: { status }, [monthly]: { status } });
  open();

  expect((await screen.findByRole("alert")).textContent).toMatch(text);
  expect(screen.queryByRole("button")).toBeNull();
});

it("links to the reports from a reader's home", async () => {
  stubDisplayMode({ standalone: true });
  fakeServer({
    "GET /api/me": {
      status: 200,
      body: { name: "Leo", role: "reader", memberId: project.id },
    },
    "GET /api/activities/unread": { status: 200, body: { count: 0 } },
    "GET /api/projects/current/balances": { status: 404 },
    "GET /api/projects/current": { status: 404 },
  });
  window.history.replaceState(null, "", "/");
  render(<App />);

  const link = await screen.findByRole("link", { name: "Relatórios" });
  expect(link.getAttribute("href")).toBe("/relatorios");
});
