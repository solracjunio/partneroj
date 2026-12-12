import type { BallotSummary } from "@partneroj/contracts";
import { useEffect, useState } from "react";

import { MemberBallotForm } from "./MemberBallotForm";
import { api, type Failure } from "./api";
import {
  ballotTitle,
  loadProblemText,
  outcomeText,
  tallyText,
} from "./ballots";
import { ballotLink } from "./routes";

/**
 * "Votações": the open ones first, then the closed ones. Each opens its
 * own screen, where the voting happens.
 */
export function BallotsPage() {
  const [open, setOpen] = useState<BallotSummary[] | null>(null);
  const [closed, setClosed] = useState<BallotSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [problem, setProblem] = useState<Failure | null>(null);
  const [loading, setLoading] = useState(true);
  const [canOpenMemberBallot, setCanOpenMemberBallot] = useState(false);

  async function load(before?: string) {
    setLoading(true);
    setProblem(null);
    const [opened, past] = await Promise.all([
      before === undefined
        ? api.ballots({ status: "open" })
        : Promise.resolve(null),
      api.ballots({ status: "closed", before }),
    ]);
    setLoading(false);
    if (opened !== null) {
      if (!opened.ok) return setProblem(opened.failure);
      setOpen(opened.value.items);
      setCanOpenMemberBallot(opened.value.canOpenMemberBallot);
    }
    if (!past.ok) return setProblem(past.failure);
    setClosed((shown) =>
      before === undefined ? past.value.items : [...shown, ...past.value.items],
    );
    setNext(past.value.next);
  }

  useEffect(() => {
    void load();
    // Only once, on opening the screen.
  }, []);

  return (
    <section>
      <p>
        <a href="/">← Voltar ao início</a>
      </p>
      <h1>Votações</h1>
      {canOpenMemberBallot && <MemberBallotForm />}

      {problem !== null && (
        <div className="actions">
          <p role="alert" className="problem">
            {loadProblemText[problem]}
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => void load()}
          >
            Tentar de novo
          </button>
        </div>
      )}

      {open !== null && (
        <>
          <h2>Em andamento</h2>
          {open.length === 0 ? (
            <p className="muted">Nenhuma votação em andamento.</p>
          ) : (
            <BallotList items={open} />
          )}
          <h2>Encerradas</h2>
          {closed.length === 0 && !loading && (
            <p className="muted">Nenhuma votação encerrada.</p>
          )}
          {closed.length > 0 && <BallotList items={closed} />}
          {next !== null && (
            <button
              type="button"
              className="secondary"
              disabled={loading}
              onClick={() => void load(next)}
            >
              Ver mais
            </button>
          )}
        </>
      )}

      {open === null && problem === null && (
        <p className="muted">Carregando…</p>
      )}
    </section>
  );
}

function BallotList({ items }: { items: BallotSummary[] }) {
  return (
    <ol className="feed">
      {items.map((ballot) => {
        const outcome = outcomeText(ballot);
        return (
          <li key={ballot.id}>
            <a className="entry-link" href={ballotLink(ballot.id)}>
              {ballotTitle(ballot)} ▸
            </a>
            <p className="muted">{ballot.reason}</p>
            <p className="muted">
              {outcome === null ? tallyText(ballot.tally) : outcome.label}
              {ballot.canVote && (
                <span className="badge badge-Novo">Falta o seu voto</span>
              )}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
