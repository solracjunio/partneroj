// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { fakeServer, stubDisplayMode } from "./testing";

const bank = {
  id: "01a1c25b-7bf8-7cea-b37d-5194960ba9a1",
  name: "Banco",
  archivedAt: null,
};
const old = {
  id: "01a1c25b-7bf8-7cea-b37d-5194960ba9a2",
  name: "Caixa antigo",
  archivedAt: "2026-12-01T12:00:00.000Z",
};
const cement = {
  id: "01a1c25b-7bf8-7cea-b37d-5194960ba9a3",
  name: "Cimento",
  archivedAt: null,
};

const accounts = "GET /api/accounts?archived=include";
const categories = "GET /api/categories?archived=include";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function server(role = "admin", routes: Parameters<typeof fakeServer>[0] = {}) {
  return fakeServer({
    "GET /api/me": { status: 200, body: { role } },
    [accounts]: { status: 200, body: [bank, old] },
    [categories]: { status: 200, body: [cement] },
    ...routes,
  });
}

function open() {
  window.history.replaceState(null, "", "/contas-e-categorias");
  render(<App />);
  return userEvent.setup();
}

const section = (name: string) => screen.findByRole("region", { name });

const row = async (list: string, name: string) =>
  within(await section(list))
    .getByText(name)
    .closest("li")!;

const sentBody = (api: ReturnType<typeof server>, route: string) =>
  api.sent(route).map((r) => JSON.parse(r.body as string) as unknown);

it("lists active and archived accounts and categories apart", async () => {
  server();
  open();

  const list = await section("Contas");
  expect(await within(list).findByText("Banco")).toBeDefined();
  const archived = within(list).getByRole("list", { name: "Arquivadas" });
  expect(within(archived).getByText("Caixa antigo")).toBeDefined();
  expect(within(archived).queryByText("Banco")).toBeNull();
  expect(
    await within(await section("Categorias")).findByText("Cimento"),
  ).toBeDefined();
});

it.each(["partner", "reader"])("shows a %s no lists", async (role) => {
  const api = server(role);
  open();

  expect(await screen.findByText(/Só administradores/)).toBeDefined();
  expect(screen.queryByRole("button")).toBeNull();
  expect(api.sent(accounts)).toHaveLength(0);
});

it("creates an account with the trimmed name", async () => {
  const created = { ...bank, id: cement.id, name: "Caixa" };
  const api = server("admin", {
    "POST /api/accounts": { status: 201, body: created },
  });
  const user = open();
  const list = await section("Contas");

  const field = await within(list).findByLabelText("Nova conta");
  await user.type(field, "  Caixa  ");
  await user.click(within(list).getByRole("button", { name: "Criar conta" }));

  expect(await within(list).findByText("Caixa")).toBeDefined();
  expect(sentBody(api, "POST /api/accounts")).toEqual([{ name: "Caixa" }]);
  expect((field as HTMLInputElement).value).toBe("");
});

it("keeps the typed name and explains a name already taken", async () => {
  server("admin", {
    "POST /api/categories": { status: 409, body: { message: "name-taken" } },
  });
  const user = open();
  const list = await section("Categorias");

  const field = await within(list).findByLabelText("Nova categoria");
  await user.type(field, "Cimento");
  await user.click(
    within(list).getByRole("button", { name: "Criar categoria" }),
  );

  expect((await within(list).findByRole("alert")).textContent).toMatch(
    /arquivad/,
  );
  expect((field as HTMLInputElement).value).toBe("Cimento");
});

it("refuses a name over 60 characters without asking the API", async () => {
  const api = server();
  const user = open();
  const list = await section("Contas");

  await user.type(
    await within(list).findByLabelText("Nova conta"),
    "a".repeat(61),
  );
  await user.click(within(list).getByRole("button", { name: "Criar conta" }));

  expect((await within(list).findByRole("alert")).textContent).toMatch(/60/);
  expect(api.sent("POST /api/accounts")).toHaveLength(0);
});

it("renames a category", async () => {
  const route = `PATCH /api/categories/${cement.id}`;
  const api = server("admin", {
    [route]: { status: 200, body: { ...cement, name: "Areia" } },
  });
  const user = open();
  await within(await section("Categorias")).findByText("Cimento");

  const item = await row("Categorias", "Cimento");
  await user.click(within(item).getByRole("button", { name: "Renomear" }));
  const field = within(item).getByLabelText("Novo nome de Cimento");
  await user.clear(field);
  await user.type(field, "Areia");
  await user.click(within(item).getByRole("button", { name: "Salvar" }));

  expect(await within(item).findByText("Areia")).toBeDefined();
  expect(sentBody(api, route)).toEqual([{ name: "Areia" }]);
});

it("asks before archiving an account, and says when it has money", async () => {
  const route = `PATCH /api/accounts/${bank.id}`;
  const api = server("admin", {
    [route]: { status: 409, body: { message: "account-not-empty" } },
  });
  const user = open();
  await within(await section("Contas")).findByText("Banco");

  const item = await row("Contas", "Banco");
  await user.click(within(item).getByRole("button", { name: "Arquivar" }));
  expect(within(item).getByText(/não poderão ser desfeitos/)).toBeDefined();
  expect(api.sent(route)).toHaveLength(0);
  await user.click(within(item).getByRole("button", { name: "Sim, arquivar" }));

  expect((await within(item).findByRole("alert")).textContent).toMatch(
    /saldo zero/,
  );
  expect(sentBody(api, route)).toEqual([{ archived: true }]);
});

it("archives a category in one tap and restores an account", async () => {
  const archive = `PATCH /api/categories/${cement.id}`;
  const restore = `PATCH /api/accounts/${old.id}`;
  const api = server("admin", {
    [archive]: {
      status: 200,
      body: { ...cement, archivedAt: old.archivedAt },
    },
    [restore]: { status: 200, body: { ...old, archivedAt: null } },
  });
  const user = open();
  await within(await section("Contas")).findByText("Banco");
  await within(await section("Categorias")).findByText("Cimento");

  await user.click(
    within(await row("Categorias", "Cimento")).getByRole("button", {
      name: "Arquivar",
    }),
  );
  await user.click(
    within(await row("Contas", "Caixa antigo")).getByRole("button", {
      name: "Restaurar",
    }),
  );

  expect(
    within(await section("Categorias")).getByRole("list", {
      name: "Arquivadas",
    }).textContent,
  ).toMatch(/Cimento/);
  expect(
    within(await section("Contas")).queryByRole("list", { name: "Arquivadas" }),
  ).toBeNull();
  expect(sentBody(api, archive)).toEqual([{ archived: true }]);
  expect(sentBody(api, restore)).toEqual([{ archived: false }]);
});

it("offers to try again after a list failed to load", async () => {
  const api = server();
  api.next(accounts, "offline");
  const user = open();
  const list = await section("Contas");

  await user.click(
    await within(list).findByRole("button", { name: "Tentar de novo" }),
  );

  expect(await within(list).findByText("Banco")).toBeDefined();
});

it("links to the screen from an admin's home", async () => {
  stubDisplayMode({ standalone: true });
  fakeServer({
    "GET /api/me": {
      status: 200,
      body: { name: "Ana", role: "admin", memberId: bank.id },
    },
    "GET /api/activities/unread": { status: 200, body: { count: 0 } },
    "GET /api/projects/current/balances": { status: 404 },
    "GET /api/projects/current": { status: 404 },
  });
  window.history.replaceState(null, "", "/");
  render(<App />);

  const link = await screen.findByRole("link", {
    name: "Contas e categorias ▸",
  });
  expect(link.getAttribute("href")).toBe("/contas-e-categorias");
});
