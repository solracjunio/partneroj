import type { CurrentProject, ProjectBalances } from "@partneroj/contracts";
import { useEffect, useState } from "react";

import { api, type Me, type Result } from "./api";
import { BalanceSummary } from "./BalanceSummary";
import { DemoLogin } from "./DemoLogin";
import { HomeLinks } from "./HomeLinks";
import { InstallCard } from "./InstallCard";
import { NotificationsCard } from "./NotificationsCard";
import { PasskeyCard } from "./PasskeyCard";
import { PasskeyLogin } from "./PasskeyLogin";
import { navigate } from "./routes";

/**
 * The first screen: who is signed in, how much they already put in, the
 * "Fiz um gasto" button and the ways to the other screens (plan section 5).
 */
export function HomePage() {
  const [me, setMe] = useState<Result<Me> | null>(null);
  const [unread, setUnread] = useState(0);
  // Undefined while loading; null when there is nothing to show.
  const [balances, setBalances] = useState<ProjectBalances | null>();
  const [project, setProject] = useState<CurrentProject["project"]>();
  // Asked only without a session; null until the answer.
  const [demo, setDemo] = useState<boolean | null>(null);
  // Counts the loads: signing in with the passkey loads the screen again.
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    let current = true;
    void api.me().then((result) => {
      if (!current) return;
      setMe(result);
      if (!result.ok && result.failure === "signed-out") {
        void api.demo().then((answer) => {
          if (current) setDemo(answer.ok);
        });
      }
    });
    // Only a hint on the row: without it, the row just says
    // "Atividades".
    void api.unreadCount().then((result) => {
      if (current && result.ok) setUnread(result.value.count);
    });
    // Also only a hint: without it (no project yet, no connection) the
    // screen has no summary, and the rest works.
    void api.balances().then((result) => {
      if (current) setBalances(result.ok ? result.value : null);
    });
    void api.currentProject().then((result) => {
      if (current && result.ok) {
        setProject(result.value.project);
      }
    });
    return () => {
      current = false;
    };
  }, [loads]);

  if (me === null) return <p className="muted">Carregando…</p>;

  if (me.ok) {
    return (
      <section>
        <h1>Olá, {me.value.name}.</h1>
        {project && <p className="muted project-name">{project.name}</p>}
        {!me.value.demo && <PasskeyCard hasPasskey={me.value.hasPasskey} />}
        {balances === undefined && me.value.role !== "reader" && (
          <div className="summary summary-loading">Carregando o saldo…</div>
        )}
        {balances && (
          <BalanceSummary balances={balances} memberId={me.value.memberId} />
        )}
        <div className="actions">
          {/* Plan section 2: a reader only follows. */}
          {me.value.role !== "reader" && (
            <button
              type="button"
              className="primary"
              onClick={() => navigate("/gasto")}
            >
              <span aria-hidden="true">+ </span>
              Fiz um gasto
            </button>
          )}
          {me.value.role !== "reader" && (
            <button
              type="button"
              className="secondary"
              onClick={() => navigate("/lancamentos/novo")}
            >
              Outros lançamentos
            </button>
          )}
        </div>
        <HomeLinks
          role={me.value.role}
          unread={unread}
          // Only a construction project has a settlement to link to.
          hasSettlement={project?.kind === "construction"}
        />
        {!me.value.demo && (
          <>
            <InstallCard />
            <NotificationsCard />
          </>
        )}
      </section>
    );
  }

  if (me.failure === "signed-out") {
    const signedIn = () => {
      setMe(null);
      setLoads((n) => n + 1);
    };
    if (demo === null) return <p className="muted">Carregando…</p>;
    if (demo) {
      return (
        <section>
          <h1>Partneroj</h1>
          <DemoLogin onSignedIn={signedIn} />
        </section>
      );
    }
    return (
      <section>
        <h1>Partneroj</h1>
        <PasskeyLogin onSignedIn={signedIn} />
        <p>Para entrar, peça um convite a um administrador.</p>
        <p className="muted">
          Se você já entrou antes, abra o Partneroj pelo mesmo navegador daquela
          vez.
        </p>
      </section>
    );
  }

  return (
    <section>
      <h1>Sem conexão</h1>
      <p>Confira a internet e abra de novo.</p>
    </section>
  );
}
