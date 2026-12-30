import { useEffect, useState } from "react";

import { AuditPage } from "./AuditPage";
import { BalancesPage } from "./BalancesPage";
import { BallotPage } from "./BallotPage";
import { BallotsPage } from "./BallotsPage";
import { ChoicesPage } from "./ChoicesPage";
import { EntryPage } from "./EntryPage";
import { ExpenseForm } from "./ExpenseForm";
import { FeedPage } from "./FeedPage";
import { HomePage } from "./HomePage";
import { InvitePage } from "./InvitePage";
import { MemberPage, MembersPage } from "./MembersPage";
import { MovementPicker } from "./MovementPicker";
import { MovementAccess, MovementPage } from "./MovementPage";
import { SettlementPage } from "./SettlementPage";
import { ReportsPage } from "./ReportsPage";
import { matchRoute, type Route } from "./routes";

export function App() {
  const [pathname, setPathname] = useState(window.location.pathname);

  // The phone's "back", and navigate() from routes.ts.
  useEffect(() => {
    const follow = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, []);

  const route = matchRoute(pathname);
  return (
    <main>
      {route.page === "home" && <HomePage />}
      {route.page === "expense" && <ExpenseForm />}
      {route.page === "movement-picker" && (
        <MovementAccess>
          <MovementPicker />
        </MovementAccess>
      )}
      {route.page === "movement" && (
        <MovementAccess>
          <MovementPage key={route.kind} kind={route.kind} />
        </MovementAccess>
      )}
      {route.page === "feed" && <FeedPage />}
      {route.page === "audit" && <AuditPage />}
      {route.page === "balances" && <BalancesPage />}
      {route.page === "reports" && <ReportsPage />}
      {route.page === "settlement" && <SettlementPage />}
      {route.page === "entry" && <EntryPage key={route.id} id={route.id} />}
      {route.page === "ballots" && <BallotsPage />}
      {route.page === "ballot" && <BallotPage key={route.id} id={route.id} />}
      {route.page === "invite" && <InvitePage token={route.token} />}
      <AdminScreens route={route} />
      {route.page === "not-found" && (
        <section>
          <h1>Página não encontrada</h1>
          <p>
            <a href="/">Voltar ao início</a>
          </p>
        </section>
      )}
    </main>
  );
}

/** The pages only an admin uses (plan section 5, "Administração"). */
function AdminScreens({ route }: { route: Route }) {
  if (route.page === "members") return <MembersPage />;
  if (route.page === "member") {
    return <MemberPage key={route.id} id={route.id} />;
  }
  return route.page === "choices" ? <ChoicesPage /> : null;
}
