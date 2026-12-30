import type {
  ProjectBalances,
  ProjectSettlement,
  SettlementTransfer,
} from "@partneroj/contracts";
import { useEffect, useState } from "react";

import { api, type Failure } from "./api";
import { formatCents } from "./money";

const loadProblemText: Record<Failure, string> = {
  unusable: "Ainda não há um projeto aberto.",
  "signed-out": "Você saiu do Partneroj. Abra o app de novo para entrar.",
  offline: "Sem conexão. Confira a internet e toque em Tentar de novo.",
  busy: "Muitas tentativas. Espere um minuto e toque em Tentar de novo.",
  error: "Algo deu errado. Toque em Tentar de novo.",
  refused: "Algo deu errado. Toque em Tentar de novo.",
  unsupported: "Algo deu errado. Toque em Tentar de novo.",
  conflict: "Algo deu errado. Toque em Tentar de novo.",
};

interface Loaded {
  project: { id: string; name: string };
  isAdmin: boolean;
  /** Null for an ongoing project, which has no settlement. */
  settlement: ProjectSettlement | null;
  /** The names of the partners and accounts: every member may read them. */
  balances: ProjectBalances | null;
}

async function loadSettlement() {
  const [me, current] = await Promise.all([api.me(), api.currentProject()]);
  if (!me.ok) return me;
  if (!current.ok) return current;
  const { project } = current.value;
  const loaded: Loaded = {
    project,
    isAdmin: me.value.role === "admin",
    settlement: null,
    balances: null,
  };
  if (project.kind !== "construction") {
    return { ok: true as const, value: loaded };
  }
  const [settlement, balances] = await Promise.all([
    api.settlement(project.id),
    api.balances(),
  ]);
  if (!settlement.ok) return settlement;
  if (!balances.ok) return balances;
  return {
    ok: true as const,
    value: {
      ...loaded,
      settlement: settlement.value,
      balances: balances.value,
    },
  };
}

/**
 * "Acerto" (block 5B): what the server says about the construction's
 * final settlement, and its announcement. No payment is made here.
 */
export function SettlementPage() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<Failure | null>(null);
  const [refused, setRefused] = useState(false);

  async function load() {
    setProblem(null);
    setLoaded(null);
    const result = await loadSettlement();
    if (result.ok) setLoaded(result.value);
    else setProblem(result.failure);
  }

  useEffect(() => {
    void load();
    // Only once, on opening the screen.
  }, []);

  async function announce(projectId: string) {
    setRefused(false);
    const result = await api.announceSettlement(projectId);
    // Even after a lost answer it may have arrived: ask the server before
    // offering the button again.
    setRefused(!result.ok);
    await load();
  }

  return (
    <section>
      <p>
        <a href="/">← Voltar ao início</a>
      </p>
      <h1>Acerto{loaded && ` · ${loaded.project.name}`}</h1>

      {problem !== null && (
        <div className="actions">
          <p role="alert" className="problem">
            {loadProblemText[problem]}
          </p>
          {(problem === "offline" || problem === "error") && (
            <button
              type="button"
              className="secondary"
              onClick={() => void load()}
            >
              Tentar de novo
            </button>
          )}
        </div>
      )}
      {problem === null && loaded === null && (
        <p className="muted">Carregando…</p>
      )}
      {loaded && (
        <State loaded={loaded} refused={refused} onAnnounce={announce} />
      )}

      <div className="notice">
        <p>
          Este acerto mostra quanto cada um contribuiu. Ele não define quem é
          dono do imóvel.
        </p>
      </div>
    </section>
  );
}

function State({
  loaded,
  refused,
  onAnnounce,
}: {
  loaded: Loaded;
  refused: boolean;
  onAnnounce: (projectId: string) => Promise<void>;
}) {
  const { settlement, balances } = loaded;
  if (settlement === null || balances === null) {
    return <p>Este projeto não tem acerto.</p>;
  }
  if (settlement.state === "not-announced") {
    return (
      <>
        <p>
          O acerto ainda não foi anunciado. Quando for, sai em pelo menos 7 dias
          a lista de quem paga quem para os saldos ficarem em dia.
        </p>
        {refused && (
          <p role="alert" className="problem">
            O acerto não foi anunciado. Tente de novo.
          </p>
        )}
        {loaded.isAdmin && (
          <Announce onConfirm={() => onAnnounce(loaded.project.id)} />
        )}
      </>
    );
  }
  if (settlement.state === "pending") {
    return (
      <>
        <p>Acerto anunciado em {dateTime(settlement.announcedAt)}.</p>
        <p>O resultado sai a partir de {dateTime(settlement.availableAt)}.</p>
        <p>
          As votações abertas precisam terminar antes. Novos lançamentos estão
          bloqueados.
        </p>
        <p>
          <a className="entry-link" href="/votacoes">
            Votações ▸
          </a>
        </p>
      </>
    );
  }
  return <Transfers transfers={settlement.transfers} balances={balances} />;
}

/** The button, then the step that says there is no way back. */
function Announce({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const [step, setStep] = useState<"closed" | "asking" | "sending">("closed");

  if (step === "closed") {
    return (
      <div className="actions">
        <button
          type="button"
          className="secondary"
          onClick={() => setStep("asking")}
        >
          Anunciar acerto
        </button>
      </div>
    );
  }
  return (
    <div className="actions">
      <p>
        Anunciar o acerto não tem volta. A partir de agora ninguém registra nem
        desfaz lançamentos, e não se abrem votações sobre eles. As votações já
        abertas continuam.
      </p>
      <button
        type="button"
        className="primary"
        disabled={step === "sending"}
        onClick={() => {
          setStep("sending");
          // A quick reload may keep this component: don't leave it sending.
          void onConfirm().then(() => setStep("closed"));
        }}
      >
        {step === "sending" ? "Anunciando…" : "Sim, anunciar"}
      </button>
      <button
        type="button"
        className="secondary"
        disabled={step === "sending"}
        onClick={() => setStep("closed")}
      >
        Voltar
      </button>
    </div>
  );
}

const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});
const fullDate = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** "08/12/2027 às 09:00", in the phone's zone. */
function dateTime(iso: string): string {
  const at = new Date(iso);
  const time = dateTimeFormat.format(at).split(" ").at(-1);
  return `${fullDate.format(at)} às ${time}`;
}

const groups = [
  { kind: "withdrawal", id: "withdrawals", title: "Retiradas" },
  { kind: "pix", id: "pix", title: "Pix entre sócios" },
] as const;

function Transfers({
  transfers,
  balances,
}: {
  transfers: SettlementTransfer[];
  balances: ProjectBalances;
}) {
  if (transfers.length === 0) return <p>Não há nada a acertar.</p>;

  const names = new Map([
    ...balances.partners.map((p) => [p.memberId, p.name] as const),
    ...balances.accounts.map((a) => [a.id, a.name] as const),
  ]);
  const name = (party: SettlementTransfer["from"]) =>
    names.get("memberId" in party ? party.memberId : party.accountId);

  return (
    <>
      <p>Cada um faz a sua parte por fora do app.</p>
      {groups.map(({ kind, id, title }) => {
        const list = transfers.filter((t) => t.kind === kind);
        if (list.length === 0) return null;
        return (
          <section key={id} aria-labelledby={id}>
            <h2 id={id}>{title}</h2>
            <ul className="balances">
              {list.map((t, index) => (
                <li key={index}>
                  <p className="balances-name">
                    {`${name(t.from)} → ${name(t.to)}`}
                  </p>
                  <p>R$ {formatCents(t.amountCents)}</p>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
