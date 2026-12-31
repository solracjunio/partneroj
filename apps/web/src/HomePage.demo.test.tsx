// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Me } from "./api";
import { HomePage } from "./HomePage";
import { fakeServer, stubDisplayMode } from "./testing";

const visitor: Me = {
  memberId: "01a1c25b-7bf8-7cea-b37d-5194960ba9a0",
  partnershipId: "01a1c25b-7bf8-7cea-b37d-5194960ba9a1",
  name: "Visitante",
  role: "partner",
  hasPasskey: false,
  demo: true,
};

const signedOut = () =>
  fakeServer({
    "GET /api/me": { status: 401 },
    "GET /api/demo": { status: 200, body: { demo: true } },
    "GET /api/activities/unread": { status: 200, body: { count: 0 } },
    "GET /api/projects/current/balances": { status: 404 },
    "GET /api/projects/current": { status: 404 },
    "POST /api/auth/demo/enter": { status: 204 },
  });

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  stubDisplayMode({ standalone: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("lets a visitor in with one tap, with no invite or passkey asked", async () => {
  const server = signedOut();
  server.next("GET /api/me", { status: 401 }, { status: 200, body: visitor });
  const user = userEvent.setup();
  render(<HomePage />);

  await user.click(
    await screen.findByRole("button", { name: "Entrar como visitante" }),
  );
  await screen.findByRole("heading", { name: "Olá, Visitante." });

  expect(server.sent("POST /api/auth/demo/enter")).toHaveLength(1);
  expect(screen.queryByText(/convite|digital|Instalar|avisos/i)).toBeNull();
});

it("says why it could not let the visitor in", async () => {
  const server = signedOut();
  server.next("POST /api/auth/demo/enter", { status: 429 });
  const user = userEvent.setup();
  render(<HomePage />);

  await user.click(
    await screen.findByRole("button", { name: "Entrar como visitante" }),
  );

  expect((await screen.findByRole("alert")).textContent).toBe(
    "A demonstração está com muitos acessos. Espere um pouco e tente de novo.",
  );
});
