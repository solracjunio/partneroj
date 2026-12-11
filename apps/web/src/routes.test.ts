import { describe, expect, it } from "vitest";

import {
  ballotLink,
  entryLink,
  inviteLink,
  matchRoute,
  memberLink,
} from "./routes";

const token = "OkusGjZ1yakES04LodPZ3cPKyaMiDC0COzKAQKulFzA";

describe("matchRoute", () => {
  it("opens the home page at the root", () => {
    expect(matchRoute("/")).toEqual({ page: "home" });
  });

  it("opens an invite from its link, with or without a final slash", () => {
    expect(matchRoute(`/convite/${token}`)).toEqual({ page: "invite", token });
    expect(matchRoute(`/convite/${token}/`)).toEqual({ page: "invite", token });
  });

  it("opens the expense form", () => {
    expect(matchRoute("/gasto")).toEqual({ page: "expense" });
    expect(matchRoute("/gasto/")).toEqual({ page: "expense" });
  });

  it("opens the feed", () => {
    expect(matchRoute("/atividades")).toEqual({ page: "feed" });
    expect(matchRoute("/atividades/")).toEqual({ page: "feed" });
    expect(matchRoute("/saldos")).toEqual({ page: "balances" });
    expect(matchRoute("/saldos/")).toEqual({ page: "balances" });
  });

  it("opens an entry from its link, and reads back the link it makes", () => {
    const id = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09";
    expect(matchRoute(`/lancamento/${id}`)).toEqual({ page: "entry", id });
    expect(matchRoute(`/lancamento/${id}/`)).toEqual({ page: "entry", id });
    expect(matchRoute(entryLink(id))).toEqual({ page: "entry", id });
    expect(matchRoute(`/lancamento/${id.toUpperCase()}`)).toEqual({
      page: "entry",
      id,
    });
  });

  it("opens the ballots list and one ballot, as the push notice links it", () => {
    const id = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09";
    expect(matchRoute("/votacoes")).toEqual({ page: "ballots" });
    expect(matchRoute("/votacoes/")).toEqual({ page: "ballots" });
    expect(matchRoute(`/votacoes/${id}`)).toEqual({ page: "ballot", id });
    expect(matchRoute(ballotLink(id))).toEqual({ page: "ballot", id });
    expect(matchRoute("/votacoes/not-an-id")).toEqual({ page: "not-found" });
  });

  it("opens the members and one member, and reads back its link", () => {
    const id = "0196f3a2-7c1e-7b3d-9a4f-2e8c5d6b1a09";
    expect(matchRoute("/membros")).toEqual({ page: "members" });
    expect(matchRoute("/membros/")).toEqual({ page: "members" });
    expect(matchRoute(memberLink(id))).toEqual({ page: "member", id });
    expect(matchRoute(`/membros/${id}/`)).toEqual({ page: "member", id });
    expect(matchRoute(`/membros/${id.toUpperCase()}`)).toEqual({
      page: "member",
      id,
    });
    expect(matchRoute("/membros/abc")).toEqual({ page: "not-found" });
    expect(matchRoute(`/x/membros/${id}`)).toEqual({ page: "not-found" });
  });

  it("finds nothing at an entry link without a valid id", () => {
    expect(matchRoute("/lancamento/")).toEqual({ page: "not-found" });
    expect(matchRoute("/lancamento/abc")).toEqual({ page: "not-found" });
  });

  it("finds nothing elsewhere", () => {
    expect(matchRoute("/convite/")).toEqual({ page: "not-found" });
    expect(matchRoute("/convite/a/b")).toEqual({ page: "not-found" });
    expect(matchRoute("/outra")).toEqual({ page: "not-found" });
  });

  it("reads back the link it makes", () => {
    const link = new URL(inviteLink("https://example.test", token));
    expect(matchRoute(link.pathname)).toEqual({ page: "invite", token });
  });
});
