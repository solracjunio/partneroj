// The app's pages, from the address bar. A few pages need no router
// library; one comes in when the app has more screens.

export type Route =
  | { page: "home" }
  | { page: "expense" }
  | { page: "movement-picker" }
  | { page: "movement"; kind: MovementKind }
  | { page: "feed" }
  | { page: "audit" }
  | { page: "balances" }
  | { page: "reports" }
  | { page: "settlement" }
  | { page: "entry"; id: string }
  | { page: "ballots" }
  | { page: "ballot"; id: string }
  | { page: "invite"; token: string }
  | { page: "members" }
  | { page: "choices" }
  | { page: "member"; id: string }
  | { page: "not-found" };

export const movementChoices = {
  contribution: { title: "Aporte em dinheiro", path: "/lancamentos/aporte" },
  withdrawal: { title: "Retirada", path: "/lancamentos/retirada" },
  income: { title: "Receita", path: "/lancamentos/receita" },
  "in-kind": { title: "Aporte em bens", path: "/lancamentos/aporte-em-bens" },
  transfer: { title: "Transferência", path: "/lancamentos/transferencia" },
  reimbursement: { title: "Reembolso", path: "/lancamentos/reembolso" },
} as const;
export type MovementKind = keyof typeof movementChoices;

const staticRoutes = new Map<string, Route>([
  ["/gasto", { page: "expense" }],
  ["/lancamentos/novo", { page: "movement-picker" }],
  [
    movementChoices.contribution.path,
    { page: "movement", kind: "contribution" },
  ],
  [movementChoices.withdrawal.path, { page: "movement", kind: "withdrawal" }],
  [movementChoices.income.path, { page: "movement", kind: "income" }],
  [movementChoices["in-kind"].path, { page: "movement", kind: "in-kind" }],
  [movementChoices.transfer.path, { page: "movement", kind: "transfer" }],
  [
    movementChoices.reimbursement.path,
    { page: "movement", kind: "reimbursement" },
  ],
  ["/atividades", { page: "feed" }],
  ["/auditoria", { page: "audit" }],
  ["/saldos", { page: "balances" }],
  ["/relatorios", { page: "reports" }],
  ["/acerto", { page: "settlement" }],
  ["/membros", { page: "members" }],
  ["/contas-e-categorias", { page: "choices" }],
  ["/votacoes", { page: "ballots" }],
]);

/** The link made by admin-cli and by the app: /convite/<token>. */
const invitePath = /^\/convite\/([A-Za-z0-9_-]+)\/?$/;

/** One entry: /lancamento/<id>, the id a UUID as the API makes them. */
const entryPath =
  /^\/lancamento\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/** One member, on the admin's screen: /membros/<id>, as entryPath. */
const memberPath =
  /^\/membros\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/** One ballot: /votacoes/<id>, the link the push notices open. */
const ballotPath =
  /^\/votacoes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

export function matchRoute(pathname: string): Route {
  if (pathname === "/" || pathname === "") return { page: "home" };
  const fixed = staticRoutes.get(pathname.replace(/\/$/, ""));
  if (fixed) return fixed;
  const member = memberPath.exec(pathname);
  if (member) return { page: "member", id: member[1]!.toLowerCase() };
  const ballot = ballotPath.exec(pathname);
  if (ballot) return { page: "ballot", id: ballot[1]!.toLowerCase() };
  const entry = entryPath.exec(pathname);
  if (entry) return { page: "entry", id: entry[1]!.toLowerCase() };
  const invite = invitePath.exec(pathname);
  if (invite) return { page: "invite", token: invite[1]! };
  return { page: "not-found" };
}

/** The address of an invite, for the admin screen to share. */
export function inviteLink(origin: string, token: string): string {
  return `${origin}/convite/${token}`;
}

/** The address of a member on the "Membros" screen. */
export function memberLink(id: string): string {
  return `/membros/${id}`;
}

/** The address of an entry's screen, from the feed. */
export function entryLink(id: string): string {
  return `/lancamento/${id}`;
}

/** The address of a ballot, as the push notices make it. */
export function ballotLink(id: string): string {
  return `/votacoes/${id}`;
}

/**
 * Goes to another page without reloading. pushState doesn't tell anyone,
 * so a popstate is sent by hand: App listens to it, as it does for the
 * phone's "back".
 */
export function navigate(path: string): void {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
