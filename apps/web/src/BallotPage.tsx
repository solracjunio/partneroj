import type {
  BallotDetails,
  BallotVoteChoice,
  EntryDetails,
} from "@partneroj/contracts";
import { useEffect, useState } from "react";

import { api, type Failure } from "./api";
import {
  ballotTitle,
  loadProblemText,
  outcomeText,
  tallyText,
  refreshProblemText,
  voteProblemText,
} from "./ballots";
import { CorrectionComparison } from "./CorrectionComparison";
import { formatWhen } from "./feed";
import { entryLink } from "./routes";

/**
 * A vote goes in steps, so one tap sends nothing: the button picks the
 * answer, and only "Confirmar" sends it.
 */
type Step =
  | { step: "idle" }
  | { step: "confirming"; vote: BallotVoteChoice }
  | { step: "sending"; vote: BallotVoteChoice }
  | { step: "failed"; message: string };

const voteWord: Record<BallotVoteChoice, string> = {
  yes: "Concordo",
  no: "Não concordo",
};

/**
 * One ballot: what is proposed, why, how it stands and, for whoever may
 * vote, "Concordo" and "Não concordo". The server's canVote decides who
 * sees the buttons, never the member's current role: the electorate was
 * frozen when the ballot opened.
 */
export function BallotPage({ id }: { id: string }) {
  const [ballot, setBallot] = useState<BallotDetails | null>(null);
  const [problem, setProblem] = useState<Failure | null>(null);
  const [step, setStep] = useState<Step>({ step: "idle" });
  const [original, setOriginal] = useState<EntryDetails | null>(null);
  const [originalFailed, setOriginalFailed] = useState(false);

  async function loadOriginal(entryId: string, refreshBallot = false) {
    setOriginalFailed(false);
    const result = await api.entry(entryId);
    if (result.ok && (!refreshBallot || (await load())))
      setOriginal(result.value);
    else setOriginalFailed(true);
  }

  async function load(): Promise<boolean> {
    setProblem(null);
    const details = await api.ballot(id);
    if (!details.ok) {
      setProblem(details.failure);
      return false;
    }
    setBallot(details.value);
    return true;
  }

  useEffect(() => {
    void load();
    // Only once: App gives each ballot its own page (key).
  }, []);

  const originalId = ballot?.proposal === "correct" ? ballot.entryId : null;
  useEffect(() => {
    if (originalId !== null) void loadOriginal(originalId);
  }, [originalId]);

  async function confirm(vote: BallotVoteChoice) {
    setStep({ step: "sending", vote });
    const result = await api.castVote(id, { vote });
    // Voted, or the ballot closed or the vote already counted (409): the
    // screen shows the server's state either way, never a guess of it.
    // A vote can close the ballot, so the tally and status can change.
    if (!result.ok && result.failure !== "conflict") {
      return setStep({
        step: "failed",
        message: voteProblemText[result.failure],
      });
    }
    const loaded = await load();
    if (!loaded) {
      // The vote is in; only the refresh failed. Never say it was not sent.
      return setStep({ step: "failed", message: refreshProblemText });
    }
    setStep(
      result.ok
        ? { step: "idle" }
        : { step: "failed", message: voteProblemText.conflict },
    );
  }

  const back = (
    <p>
      <a href="/votacoes">← Voltar às votações</a>
    </p>
  );

  if (problem !== null && ballot === null) {
    return (
      <section>
        {back}
        <h1>Votação</h1>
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
      </section>
    );
  }
  if (ballot === null) {
    return (
      <section>
        {back}
        <h1>Votação</h1>
        <p className="muted">Carregando…</p>
      </section>
    );
  }

  return (
    <section>
      {back}
      <BallotFacts ballot={ballot} />

      {originalId !== null && (
        <BallotCorrection
          proposal={ballot.proposedEntry}
          original={original}
          failed={originalFailed}
          onRetry={() => void loadOriginal(originalId, true)}
        />
      )}

      {ballot.myVote !== null && (
        <p role="status" className="notice">
          Você votou: {voteWord[ballot.myVote]}.
        </p>
      )}

      {step.step === "failed" && (
        <p role="alert" className="problem">
          {step.message}
        </p>
      )}

      {ballot.canVote &&
        (ballot.proposal !== "correct" ||
          (original && ballot.proposedEntry)) && (
          <VoteControls
            step={step}
            onPick={(vote) => setStep({ step: "confirming", vote })}
            onConfirm={(vote) => void confirm(vote)}
            onCancel={() => setStep({ step: "idle" })}
          />
        )}
    </section>
  );
}

function BallotCorrection({
  proposal,
  original,
  failed,
  onRetry,
}: {
  proposal: BallotDetails["proposedEntry"];
  original: EntryDetails | null;
  failed: boolean;
  onRetry: () => void;
}) {
  if (!proposal) {
    return (
      <p role="alert" className="problem">
        A proposta de correção está indisponível.
      </p>
    );
  }
  if (original)
    return <CorrectionComparison original={original} proposal={proposal} />;
  if (!failed) return <p role="status">Carregando o lançamento original…</p>;
  return (
    <>
      <CorrectionComparison original={null} proposal={proposal} />
      <div className="actions">
        <p role="alert" className="problem">
          Não foi possível carregar o lançamento original para votar.
        </p>
        <button type="button" className="secondary" onClick={onRetry}>
          Tentar de novo
        </button>
      </div>
    </>
  );
}

/** What is proposed, why, how it stands and who votes. */
function BallotFacts({ ballot }: { ballot: BallotDetails }) {
  const outcome = outcomeText(ballot);
  const now = new Date();
  return (
    <>
      <h1>{ballotTitle(ballot)}</h1>

      <p className="entry-status">
        <span className="badge">
          {outcome === null ? "Em andamento" : outcome.label}
        </span>
      </p>
      {outcome?.why != null && <p>{outcome.why}</p>}

      <dl className="entry-facts">
        <div>
          <dt>Motivo</dt>
          <dd>{ballot.reason}</dd>
        </div>
        <div>
          <dt>Aberta por</dt>
          <dd>
            {ballot.openedBy.name}, {formatWhen(ballot.openedAt, now)}
          </dd>
        </div>
        <div>
          <dt>{outcome === null ? "Encerra" : "Encerrou"}</dt>
          <dd>{formatWhen(ballot.closedAt ?? ballot.closesAt, now)}</dd>
        </div>
        <div>
          <dt>Placar</dt>
          <dd>{tallyText(ballot.tally)}</dd>
        </div>
      </dl>

      {ballot.entryId !== null && (
        <p>
          <a className="entry-link" href={entryLink(ballot.entryId)}>
            Ver o lançamento ▸
          </a>
        </p>
      )}

      <h2>Quem vota</h2>
      <ul>
        {ballot.electorate.map((elector) => (
          <li key={elector.member.id}>
            {elector.member.name}:{" "}
            {elector.vote === null ? "ainda não votou" : voteWord[elector.vote]}
          </li>
        ))}
      </ul>
    </>
  );
}

/** "Concordo" and "Não concordo", then the step that asks to confirm. */
function VoteControls({
  step,
  onPick,
  onConfirm,
  onCancel,
}: {
  step: Step;
  onPick: (vote: BallotVoteChoice) => void;
  onConfirm: (vote: BallotVoteChoice) => void;
  onCancel: () => void;
}) {
  if (step.step === "confirming" || step.step === "sending") {
    const busy = step.step === "sending";
    return (
      <div className="undo" role="status">
        <p>
          Confirmar o seu voto: {voteWord[step.vote]}? Depois de confirmar, o
          voto não muda.
        </p>
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => onConfirm(step.vote)}
          >
            {busy ? "Enviando…" : `Confirmar: ${voteWord[step.vote]}`}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancelar
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="actions">
      <button type="button" className="primary" onClick={() => onPick("yes")}>
        Concordo
      </button>
      <button type="button" className="secondary" onClick={() => onPick("no")}>
        Não concordo
      </button>
    </div>
  );
}
