// @vitest-environment jsdom
import type { AuditItem, AuditResponse } from "@partneroj/contracts";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { App } from "./App";
import { fakeServer, later } from "./testing";

const first = "GET /api/audit";
// The cursor comes from the API, not from the last card's id.
const cursor = "01a1c25b-7bf8-7cea-b37d-5194960ba9b9";
const older = `${first}?before=${cursor}`;
const record: AuditItem = {
  id: "01a1c25b-7bf8-7cea-b37d-5194960ba9b0",
  action: "member.role_change",
  at: "2026-11-30T19:00:00.000Z",
  actor: { name: "Ana" },
  target: { kind: "member", name: "Bruno" },
};
const oldRecord: AuditItem = {
  ...record,
  id: "01a1c25b-7bf8-7cea-b37d-5194960ba9b1",
  action: "session.revoke",
};

const page = (items: AuditItem[], next: string | null = null) => ({
  status: 200,
  body: { items, next } satisfies AuditResponse,
});

function open(path = "/auditoria") {
  window.history.replaceState(null, "", path);
  render(<App />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

it("opens the audit directly and shows when, who and what changed", async () => {
  const server = fakeServer({ [first]: page([record]) });
  open("/auditoria/");
  expect(screen.getByRole("heading", { name: "Auditoria" })).toBeTruthy();
  expect(
    (await screen.findByText("Papel alterado")).closest("li"),
  ).toBeTruthy();
  const item = screen.getByRole("listitem");
  expect(within(item).getByText("Autor: Ana")).toBeTruthy();
  expect(within(item).getByText("Membro: Bruno")).toBeTruthy();
  expect(item.querySelector("time")?.getAttribute("datetime")).toBe(record.at);
  expect(server.sent().map((request) => request.route)).toEqual([first]);
});

it("shows an unknown action without assigning it an author or showing details", async () => {
  const unknown = {
    ...record,
    action: "future.action",
    actor: null,
    after: { description: "Detalhe de ação desconhecida" },
  };
  fakeServer({ [first]: page([unknown]) });
  open();

  await screen.findByText("Ação não reconhecida: future.action");
  expect(screen.getByText("Autoria não identificada")).toBeTruthy();
  expect(screen.queryByText(/Bruno|Detalhe de ação/)).toBeNull();
});

it("shows only the released fields, keeping the before and after values distinct", async () => {
  const reversal = {
    ...record,
    action: "entry.reverse",
    actor: null,
    target: null,
    before: { amountCents: "0" },
    after: {
      amountCents: "-9007199254740993",
      reversalReason: "Lançado duas vezes",
      description: "Material de obra",
      secret: "Dado não previsto no contrato",
    },
  };
  fakeServer({
    [first]: page([
      reversal,
      {
        ...record,
        id: "01a1c25b-7bf8-7cea-b37d-5194960ba9b1",
        before: { role: "reader" },
        after: { role: "partner" },
      },
      {
        ...record,
        id: "01a1c25b-7bf8-7cea-b37d-5194960ba9b2",
        action: "partnership.create",
        target: null,
        after: { name: "Obra", entryBallotRule: "unanimity" },
      },
    ]),
  });
  open();

  const row = (await screen.findByText("Lançamento estornado")).closest("li")!;
  const fields = within(row);
  expect(fields.getByText("Autoria não identificada")).toBeTruthy();
  expect(fields.getByText("Antes").nextElementSibling?.textContent).toContain(
    "R$ 0,00",
  );
  expect(fields.getByText("Depois").nextElementSibling?.textContent).toContain(
    "− R$ 90.071.992.547.409,93",
  );
  expect(fields.getByText("Lançado duas vezes")).toBeTruthy();
  expect(fields.getByText("Material de obra")).toBeTruthy();
  expect(fields.queryByText("Dado não previsto no contrato")).toBeNull();
  expect(fields.queryByText(/^Membro:|^Conta:|^Categoria:/)).toBeNull();
  expect(screen.getByText("Leitor")).toBeTruthy();
  expect(screen.getByText("Sócio")).toBeTruthy();
  expect(screen.getByText("Obra")).toBeTruthy();
  expect(screen.getByText("Unanimidade")).toBeTruthy();
});

it("loads older records by the returned cursor, keeping the newer ones first", async () => {
  const pending = later<ReturnType<typeof page>>();
  const server = fakeServer({
    [first]: page([record], cursor),
    [older]: pending.promise,
  });
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole("button", { name: "Ver mais antigas" }),
  );
  expect(screen.getByRole("status").textContent).toBe("Carregando…");
  expect(screen.queryByRole("button", { name: "Ver mais antigas" })).toBeNull();
  expect(screen.getByText("Papel alterado")).toBeTruthy();

  pending.settle(page([oldRecord]));
  await screen.findByText("Sessões encerradas");
  const [newer, oldest] = screen.getAllByRole("listitem");
  expect(newer?.textContent).toContain("Papel alterado");
  expect(oldest?.textContent).toContain("Sessões encerradas");
  expect(screen.queryByRole("button", { name: "Ver mais antigas" })).toBeNull();
  expect(server.sent(older)).toHaveLength(1);
});

it("retries a failed older page with the same cursor without losing the list", async () => {
  const server = fakeServer({
    [first]: page([record], cursor),
    [older]: page([oldRecord]),
  });
  server.next(older, "offline");
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole("button", { name: "Ver mais antigas" }),
  );
  expect((await screen.findByRole("alert")).textContent).toMatch(/Sem conexão/);
  expect(screen.getByText("Papel alterado")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Ver mais antigas" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await screen.findByText("Sessões encerradas");
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(server.sent(older)).toHaveLength(2);
});

it("removes previously shown records when the session has ended", async () => {
  fakeServer({ [first]: page([record], cursor), [older]: { status: 401 } });
  const user = userEvent.setup();
  open();

  await user.click(
    await screen.findByRole("button", { name: "Ver mais antigas" }),
  );
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /sessão terminou/,
  );
  expect(screen.queryByRole("list")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(
    screen.getByRole("link", { name: /Voltar ao início/ }).getAttribute("href"),
  ).toBe("/");
});

it("shows an empty audit only after the first page succeeds", async () => {
  const server = fakeServer({ [first]: page([]) });
  server.next(first, { status: 500 });
  const user = userEvent.setup();
  open();

  await screen.findByRole("alert");
  expect(screen.queryByText("Nenhum registro de auditoria ainda.")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Tentar de novo" }));

  await screen.findByText("Nenhum registro de auditoria ainda.");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("list")).toBeNull();
  expect(server.sent(first)).toHaveLength(2);
});
