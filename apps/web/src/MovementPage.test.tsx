// @vitest-environment jsdom
import type { EntryDetails } from "@partneroj/contracts";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { fakeServer } from "./testing";

const project = { id: "01a1c25b-7bf8-7cea-b37d-5194960ba9a0", name: "Obra" };
const person = "01a1c25b-7bf8-7cea-b37d-5194960ba9a1";
const account = "01a1c25b-7bf8-7cea-b37d-5194960ba9a2";
const entry = "01a1c25b-7bf8-7cea-b37d-5194960ba9a3";
const contribution = "POST /api/entries/contributions";
const withdrawal = "POST /api/entries/withdrawals";
const income = "POST /api/entries/incomes";
const inKind = "POST /api/entries/in-kind-contributions";
const transfer = "POST /api/entries/transfers";
const reimbursement = "POST /api/entries/reimbursements";
const otherAccount = "01a1c25b-7bf8-7cea-b37d-5194960ba9a4";
const today = "2026-12-13";
const detailRoute = `GET /api/entries/${entry}`;

function detail(
  type: "income" | "in-kind" | "transfer" | "reimbursement",
  sides: Partial<EntryDetails>,
): EntryDetails {
  return {
    accrualOn: today,
    contestParticipants: [],
    id: entry,
    project,
    type,
    amountCents: "1250",
    occurredOn: today,
    category: null,
    categoryId: null,
    description: null,
    fromMember: null,
    fromAccount: null,
    toMember: null,
    toAccount: null,
    paidBy: null,
    author: { id: account, name: "Ana" },
    recordedAt: `${today}T12:00:00.000Z`,
    receipts: [],
    status: "confirmed",
    reversal: null,
    reversalOf: null,
    canReverse: false,
    canAddReceipt: false,
    canContest: false,
    ballotRule: "majority",
    openBallotId: null,
    ...sides,
  };
}

function open(path: string) {
  window.history.replaceState(null, "", path);
  render(<App />);
}

function server(balanceProject = project, role = "partner") {
  const saved = {
    status: 201,
    body: { id: entry, amountCents: "1250", occurredOn: today },
  };
  return fakeServer({
    "GET /api/me": { status: 200, body: { role } },
    "GET /api/projects/current": {
      status: 200,
      body: { project, categories: [] },
    },
    "GET /api/projects/current/balances": {
      status: 200,
      body: {
        project: balanceProject,
        partners: [
          { memberId: person, name: "Bia (leitora)", weight: 1 },
          { memberId: entry, name: "Sem peso", weight: 0 },
        ],
        accounts: [{ id: entry, name: "Conta arquivada" }],
      },
    },
    "GET /api/accounts": {
      status: 200,
      body: [{ id: account, name: "Caixa zerado", archivedAt: null }],
    },
    [contribution]: saved,
    [withdrawal]: saved,
    [income]: saved,
    [inKind]: saved,
    [transfer]: saved,
    [reimbursement]: saved,
    [detailRoute]: { status: 404 },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("transfers between different active accounts without loading participants", async () => {
  const api = server();
  api.next(transfer, { status: 422, body: { message: "account-overdrawn" } });
  api.next(detailRoute, {
    status: 200,
    body: detail("transfer", {
      fromAccount: { id: account, name: "Caixa" },
      toAccount: { id: otherAccount, name: "Banco" },
    }),
  });
  api.next("GET /api/accounts", {
    status: 200,
    body: [
      { id: account, name: "Caixa", archivedAt: null },
      { id: otherAccount, name: "Banco", archivedAt: null },
    ],
  });
  const user = userEvent.setup();
  open("/lancamentos/transferencia");
  await screen.findByRole("heading", { name: "Transferência" });
  const origin = screen.getByLabelText<HTMLSelectElement>("De qual conta sai");
  const destination = screen.getByLabelText<HTMLSelectElement>(
    "Em qual conta entra",
  );
  await user.selectOptions(origin, account);
  expect(Array.from(destination.options, ({ value }) => value)).not.toContain(
    account,
  );
  await user.selectOptions(destination, otherAccount);
  expect(Array.from(origin.options, ({ value }) => value)).not.toContain(
    otherAccount,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  const { value: occurredOn } = screen.getByLabelText<HTMLInputElement>("Data");
  const save = screen.getByRole("button", { name: "Salvar" });
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /saldo insuficiente/i,
  );
  expect([origin.value, destination.value]).toEqual([account, otherAccount]);
  expect(screen.getByLabelText<HTMLInputElement>("Valor (R$)").value).toBe(
    "12,50",
  );
  await user.click(save);
  expect(api.sent("GET /api/projects/current/balances")).toHaveLength(0);
  const [request, retry] = api.sent(transfer);
  expect(request?.headers.get("Idempotency-Key")).toBeTruthy();
  expect(retry?.headers.get("Idempotency-Key")).toBe(
    request?.headers.get("Idempotency-Key"),
  );
  expect(retry?.body).toBe(request?.body);
  expect(JSON.parse(String(request?.body))).toStrictEqual({
    projectId: project.id,
    amountCents: "1250",
    occurredOn,
    fromAccountId: account,
    toAccountId: otherAccount,
  });
  expect(await screen.findByText("Caixa")).toBeTruthy();
  expect(screen.getByText("Banco")).toBeTruthy();
  expect(window.location.pathname).toBe(`/lancamento/${entry}`);
});

it("requires two active accounts to open the transfer form", async () => {
  const api = server();
  open("/lancamentos/transferencia");
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /duas contas ativas/i,
  );
  expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
  expect(api.sent(transfer)).toHaveLength(0);
});

it("keeps the reimbursement draft after insufficient funds and saves a corrected amount", async () => {
  const api = server();
  api.next(reimbursement, {
    status: 422,
    body: { message: "account-overdrawn" },
  });
  api.next(detailRoute, {
    status: 200,
    body: detail("reimbursement", {
      amountCents: "250",
      fromAccount: { id: account, name: "Caixa zerado" },
      toMember: { id: person, name: "Bia" },
    }),
  });
  const user = userEvent.setup();
  open("/lancamentos/reembolso");
  await screen.findByRole("heading", { name: "Reembolso" });
  const payer = screen.getByLabelText<HTMLSelectElement>("Qual conta pagou");
  const recipient =
    screen.getByLabelText<HTMLSelectElement>("Qual sócio recebeu");
  const amount = screen.getByLabelText<HTMLInputElement>("Valor (R$)");
  const description = screen.getByLabelText<HTMLInputElement>(/descrição/i);
  const { value: occurredOn } = screen.getByLabelText<HTMLInputElement>("Data");
  await user.selectOptions(payer, account);
  await user.selectOptions(recipient, person);
  await user.type(amount, "12,50");
  await user.type(description, "Material");
  const save = screen.getByRole("button", { name: "Salvar" });
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /saldo insuficiente/i,
  );
  expect([
    payer.value,
    recipient.value,
    amount.value,
    description.value,
  ]).toEqual([account, person, "12,50", "Material"]);
  expect(screen.getByLabelText<HTMLInputElement>("Data").value).toBe(
    occurredOn,
  );
  await user.clear(amount);
  await user.type(amount, "2,50");
  await user.click(save);
  const [initial, corrected] = api.sent(reimbursement);
  expect(initial?.headers.get("Idempotency-Key")).toBeTruthy();
  expect(corrected?.headers.get("Idempotency-Key")).not.toBe(
    initial?.headers.get("Idempotency-Key"),
  );
  expect(JSON.parse(String(corrected?.body))).toStrictEqual({
    projectId: project.id,
    amountCents: "250",
    occurredOn,
    description: "Material",
    accountId: account,
    memberId: person,
  });
  expect(await screen.findByText("Caixa zerado")).toBeTruthy();
  expect(screen.getByText("Bia")).toBeTruthy();
  expect(window.location.pathname).toBe(`/lancamento/${entry}`);
});

it("records income into a partnership account and opens the entry", async () => {
  const api = server();
  api.next("GET /api/projects/current/balances", { status: 503 });
  api.next(detailRoute, {
    status: 200,
    body: detail("income", {
      toAccount: { id: account, name: "Caixa zerado" },
    }),
  });
  const user = userEvent.setup();
  open("/lancamentos/receita");
  await screen.findByRole("heading", { name: "Receita" });
  await user.selectOptions(
    screen.getByLabelText("Onde o dinheiro entrou"),
    "account",
  );
  await user.selectOptions(
    screen.getByLabelText("Em qual conta entra"),
    account,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  const { value: occurredOn } = screen.getByLabelText<HTMLInputElement>("Data");
  await user.click(screen.getByRole("button", { name: "Salvar" }));

  const [request] = api.sent(income);
  expect(JSON.parse(String(request?.body))).toStrictEqual({
    projectId: project.id,
    amountCents: "1250",
    occurredOn,
    to: { accountId: account },
  });
  expect(await screen.findByText("Caixa zerado")).toBeTruthy();
  expect(window.location.pathname).toBe(`/lancamento/${entry}`);
});

it("records income into a weighted partner's pocket without active accounts", async () => {
  const api = server();
  api.next("GET /api/accounts", { status: 200, body: [] });
  api.next(detailRoute, {
    status: 200,
    body: detail("income", { toMember: { id: person, name: "Bia" } }),
  });
  const user = userEvent.setup();
  open("/lancamentos/receita");
  await screen.findByRole("heading", { name: "Receita" });
  await user.selectOptions(
    screen.getByLabelText("Onde o dinheiro entrou"),
    "pocket",
  );
  expect(screen.queryByLabelText("Em qual conta entra")).toBeNull();
  expect(screen.queryByRole("option", { name: "Sem peso" })).toBeNull();
  await user.selectOptions(
    screen.getByLabelText("No bolso de qual sócio"),
    person,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  const { value: occurredOn } = screen.getByLabelText<HTMLInputElement>("Data");
  await user.click(screen.getByRole("button", { name: "Salvar" }));

  const [request] = api.sent(income);
  expect(JSON.parse(String(request?.body))).toStrictEqual({
    projectId: project.id,
    amountCents: "1250",
    occurredOn,
    to: { memberId: person },
  });
  expect(await screen.findByText("Bia")).toBeTruthy();
  expect(window.location.pathname).toBe(`/lancamento/${entry}`);
});

it("records a contribution in kind without loading or moving cash accounts", async () => {
  const api = server();
  api.next(detailRoute, {
    status: 200,
    body: detail("in-kind", { fromMember: { id: person, name: "Bia" } }),
  });
  const user = userEvent.setup();
  open("/lancamentos/aporte-em-bens");
  await screen.findByRole("heading", { name: "Aporte em bens" });
  expect(screen.getByText(/nenhum dinheiro entra em conta/i)).toBeTruthy();
  expect(screen.queryByLabelText(/qual conta/i)).toBeNull();
  await user.selectOptions(
    screen.getByLabelText("Qual sócio aportou o bem"),
    person,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  await user.clear(screen.getByLabelText("Data"));
  await user.type(screen.getByLabelText("Data"), today);
  await user.click(screen.getByRole("button", { name: "Salvar" }));

  expect(api.sent("GET /api/accounts")).toHaveLength(0);
  const [request] = api.sent(inKind);
  expect(JSON.parse(String(request?.body))).toEqual({
    projectId: project.id,
    amountCents: "1250",
    occurredOn: today,
    memberId: person,
  });
  expect(await screen.findByText("Bia")).toBeTruthy();
  expect(window.location.pathname).toBe(`/lancamento/${entry}`);
});

it("retries unchanged income with the same key and replaces it after switching destination", async () => {
  const api = server();
  api.next(income, "offline", "offline");
  const user = userEvent.setup();
  open("/lancamentos/receita");
  await screen.findByRole("heading", { name: "Receita" });
  const destination = screen.getByLabelText("Onde o dinheiro entrou");
  await user.selectOptions(destination, "account");
  await user.selectOptions(
    screen.getByLabelText("Em qual conta entra"),
    account,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  const { value: occurredOn } = screen.getByLabelText<HTMLInputElement>("Data");
  const save = screen.getByRole("button", { name: "Salvar" });
  await user.click(save);
  expect(await screen.findByRole("status")).toBeTruthy();
  await user.click(save);
  await user.selectOptions(destination, "pocket");
  await user.click(save);
  expect(api.sent(income)).toHaveLength(2);
  await user.selectOptions(
    screen.getByLabelText("No bolso de qual sócio"),
    person,
  );
  expect(screen.getByRole("status").textContent).toMatch(/envio anterior/i);
  await user.click(save);

  const [first, retry, changed] = api.sent(income);
  const key = first?.headers.get("Idempotency-Key");
  expect(key).toBeTruthy();
  expect(retry?.headers.get("Idempotency-Key")).toBe(key);
  expect(retry?.body).toBe(first?.body);
  expect(changed?.headers.get("Idempotency-Key")).not.toBe(key);
  expect(JSON.parse(String(changed?.body))).toStrictEqual({
    projectId: project.id,
    amountCents: "1250",
    occurredOn,
    to: { memberId: person },
  });
});

it("keeps the key and draft after a refused withdrawal and after a lost response", async () => {
  const api = server();
  api.next(
    withdrawal,
    { status: 422, body: { message: "account-overdrawn" } },
    "offline",
    { status: 201 },
  );
  const user = userEvent.setup();
  window.history.replaceState(null, "", "/lancamentos/retirada");
  render(<App />);
  await screen.findByText("Obra");
  await user.selectOptions(screen.getByLabelText("De qual conta sai"), account);
  await user.selectOptions(
    screen.getByLabelText("Para qual sócio vai"),
    person,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  const save = screen.getByRole("button", { name: "Salvar" });
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /saldo insuficiente/i,
  );
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /sem conexão/i,
  );
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /não foi possível confirmar/i,
  );
  expect(screen.getByRole("status").textContent).toMatch(
    /pode ter sido salvo/i,
  );
  await user.click(save);
  const requests = api.sent(withdrawal);
  expect(requests).toHaveLength(4);
  expect(requests[0]?.headers.get("Idempotency-Key")).toBeTruthy();
  expect(
    new Set(requests.map((request) => request.headers.get("Idempotency-Key")))
      .size,
  ).toBe(1);
  expect(new Set(requests.map((request) => request.body)).size).toBe(1);
  expect(window.location.pathname).toBe(`/lancamento/${entry}`);
});

it.each([
  ["aporte", contribution],
  ["receita", income],
  ["aporte-em-bens", inKind],
  ["reembolso", reimbursement],
])("blocks %s if the two project reads disagree", async (path, route) => {
  const api = server({ ...project, id: entry });
  open(`/lancamentos/${path}`);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /projeto atual mudou/i,
  );
  expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
  expect(api.sent(route)).toHaveLength(0);
});

it.each([
  ["GET /api/me", /verificar seu acesso/i],
  ["GET /api/accounts", /carregar as opções/i],
] as const)("recovers when %s returns no JSON body", async (route, message) => {
  const api = server();
  api.next(route, { status: 200 });
  open("/lancamentos/aporte");
  expect((await screen.findByRole("alert")).textContent).toMatch(message);
  expect(screen.queryByText("Carregando…")).toBeNull();
});

it.each([
  "novo",
  "aporte",
  "retirada",
  "receita",
  "aporte-em-bens",
  "transferencia",
  "reembolso",
])("blocks a reader opening %s directly", async (path) => {
  const api = server(project, "reader");
  open(`/lancamentos/${path}`);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /não registrar/i,
  );
  expect(api.sent().map(({ route }) => route)).toEqual(["GET /api/me"]);
});

it("shows distinct conflicts and only replaces the key for key reuse or an edit", async () => {
  const api = server();
  api.next(
    contribution,
    { status: 409, body: { message: "period-closed" } },
    { status: 409, body: { message: "settlement-announced" } },
    { status: 409, body: { message: "key-reused" } },
    "offline",
  );
  const user = userEvent.setup();
  open("/lancamentos/aporte");
  await screen.findByText("Obra");
  const save = screen.getByRole("button", { name: "Salvar" });
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /confira o valor/i,
  );
  expect(api.sent(contribution)).toHaveLength(0);
  await user.selectOptions(screen.getByLabelText("De qual sócio sai"), person);
  await user.selectOptions(
    screen.getByLabelText("Em qual conta entra"),
    account,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  for (const problem of [
    /período.*fechado/i,
    /acerto já foi anunciado/i,
    /conflito/i,
    /sem conexão/i,
  ]) {
    await user.click(save);
    expect((await screen.findByRole("alert")).textContent).toMatch(problem);
  }
  expect(screen.getByRole("status").textContent).toMatch(
    /pode ter sido salvo.*sem alterar.*atividades/i,
  );
  await user.type(screen.getByLabelText(/descrição/i), "Material");
  expect(screen.getByRole("status").textContent).toMatch(
    /pode ter sido salvo/i,
  );
  await user.click(save);
  const keys = api
    .sent(contribution)
    .map(({ headers }) => headers.get("Idempotency-Key"));
  expect(keys).toHaveLength(5);
  expect(keys.slice(0, 3)).toEqual([keys[0], keys[0], keys[0]]);
  expect(new Set([keys[0], keys[3], keys[4]]).size).toBe(3);
  expect(JSON.parse(String(api.sent(contribution)[4]?.body))).toMatchObject({
    description: "Material",
  });
});

it("records a cash contribution from a participant into an active account and opens its detail", async () => {
  const api = server();
  const user = userEvent.setup();
  window.history.replaceState(null, "", "/lancamentos/aporte");
  render(<App />);
  await screen.findByText("Obra");
  expect(screen.queryByRole("option", { name: "Conta arquivada" })).toBeNull();
  expect(screen.queryByRole("option", { name: "Sem peso" })).toBeNull();
  await user.selectOptions(screen.getByLabelText("De qual sócio sai"), person);
  await user.selectOptions(
    screen.getByLabelText("Em qual conta entra"),
    account,
  );
  await user.type(screen.getByLabelText("Valor (R$)"), "12,50");
  await user.clear(screen.getByLabelText("Data"));
  await user.type(screen.getByLabelText("Data"), today);
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  expect(api.sent(contribution)).toHaveLength(1);
  expect(JSON.parse(String(api.sent(contribution)[0]?.body))).toEqual({
    projectId: project.id,
    accountId: account,
    memberId: person,
    amountCents: "1250",
    occurredOn: today,
  });
  expect(window.location.pathname).toBe(`/lancamento/${entry}`);
});
