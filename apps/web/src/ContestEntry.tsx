import type { EntryDetails, OpenEntryBallotBody } from "@partneroj/contracts";
import { useState } from "react";

import { api } from "./api";
import {
  canCorrect,
  type ContestMode,
  type ContestProblem,
  contestFailure,
  contestProblemText,
  isMovement,
  readContest,
} from "./contest";
import {
  type CorrectionDraft,
  type CorrectionOptions,
  CorrectionContext,
  correctionDraftOf,
  ContestMovementFields,
  hasCategory,
  loadCorrectionOptions,
  retainAvailableChoices,
} from "./ContestMovementFields";
import { ContestNotice, type ContestStep } from "./ContestNotice";
import { ContestReview } from "./ContestReview";
import { EntryFields } from "./EntryFields";
import type { MovementOption } from "./movementOptions";
import { ballotLink } from "./routes";

type Options =
  | { status: "idle" | "loading" | "failed" }
  | { status: "ready"; choices: CorrectionOptions; stale?: boolean };

function canReview(options: Options) {
  return options.status === "ready" && !options.stale;
}

function needsOptions(options: Options) {
  return (
    options.status === "idle" || (options.status === "ready" && options.stale)
  );
}

/**
 * "Discordo deste lançamento": archive it or propose a correction, with a
 * reason, which opens a ballot for the other partners. It goes in steps, so
 * a single tap opens nothing. Rendered even when the entry can no longer be
 * contested, so "Votação aberta" still shows after the reload.
 */
export function ContestEntry({
  entry,
  onChanged,
}: {
  entry: EntryDetails;
  /** Reloads the entry: the screen shows the server's state. */
  onChanged: () => Promise<void>;
}) {
  const [state, setState] = useState<ContestStep>({ step: "closed" });
  const [mode, setMode] = useState<ContestMode>("archive");
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState(() => correctionDraftOf(entry));
  const [options, setOptions] = useState<Options>({ status: "idle" });
  const [review, setReview] = useState<OpenEntryBallotBody | null>(null);

  async function loadOptions() {
    setOptions({ status: "loading" });
    const result = await loadCorrectionOptions(entry.type);
    if (!result) {
      setOptions({ status: "failed" });
      return;
    }
    setOptions({ status: "ready", choices: result });
    setDraft((d) => retainAvailableChoices(d, entry, result));
    setState((current) =>
      current.step === "asking" && current.refreshOptions
        ? {
            ...current,
            refreshOptions: false,
            message:
              "Opções atualizadas. Confira as escolhas antes de revisar.",
          }
        : current,
    );
  }

  function choose(next: ContestMode) {
    setMode(next);
    if (next === "correct" && needsOptions(options)) void loadOptions();
  }

  function prepare() {
    if (mode === "correct" && !canReview(options)) return;
    if (
      mode === "correct" &&
      options.status === "ready" &&
      hasCategory(entry.type) &&
      draft.categoryId !== null &&
      !options.choices.categories.some(({ id }) => id === draft.categoryId)
    ) {
      return setState({ step: "asking", problems: ["category"] });
    }
    const read = readContest(entry, { mode, reason, draft });
    if (!read.ok) return setState({ step: "asking", problems: read.problems });
    if (read.body.proposal.kind === "correct") setReview(read.body);
    else void send(read.body);
  }

  async function send(body: OpenEntryBallotBody) {
    setState({ step: "sending" });
    const result = await api.openBallot(entry.id, body);
    setReview(null);
    if (result.ok) {
      setState({ step: "done", ballotId: result.value.id });
      await onChanged();
      return;
    }
    if (result.failure === "offline" || result.failure === "error") {
      setState({ step: "uncertain", checking: false });
      return;
    }
    showRefusal(result);
    // Someone else may have opened a ballot or the original may now be blocked.
    if (result.failure === "conflict") await onChanged();
  }

  function showRefusal(result: Parameters<typeof contestFailure>[0]) {
    const refreshOptions =
      result.reason === "account-not-found" ||
      result.reason === "category-not-found";
    if (refreshOptions)
      setOptions((current) =>
        current.status === "ready" ? { ...current, stale: true } : current,
      );
    setState({
      step: "asking",
      problems: [],
      message: contestFailure(result),
      refreshOptions,
    });
  }

  async function verify() {
    setState({ step: "uncertain", checking: true });
    const result = await api.entry(entry.id);
    if (!result.ok) return setState({ step: "uncertain", checking: false });
    if (result.value.openBallotId !== null)
      return setState({ step: "done", ballotId: result.value.openBallotId });
    if (!result.value.canContest) return setState({ step: "blocked" });
    setState({
      step: "asking",
      problems: [],
      message:
        "Nenhuma votação aberta. Confira os dados antes de tentar de novo.",
    });
  }

  const asking = state.step === "asking" || state.step === "sending";
  const ballotId =
    entry.openBallotId ?? (state.step === "done" ? state.ballotId : null);
  return (
    <>
      {ballotId !== null && (
        <p>
          <a className="entry-link" href={ballotLink(ballotId)}>
            Há uma votação sobre este lançamento. Ver e votar ▸
          </a>
        </p>
      )}
      {state.step === "done" && (
        <p role="status" className="notice">
          Votação aberta. Os outros sócios foram avisados.
        </p>
      )}
      <ContestNotice
        state={state}
        onVerify={() => void verify()}
        optionsReady={options.status === "ready"}
        onRefreshOptions={() => void loadOptions()}
      />
      {entry.canContest && state.step === "closed" && (
        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setState({ step: "asking", problems: [] });
              choose(mode);
            }}
          >
            Discordo deste lançamento
          </button>
        </div>
      )}
      {entry.canContest && asking && review === null && (
        <ContestForm
          entry={entry}
          mode={mode}
          reason={reason}
          draft={draft}
          options={options}
          problems={state.step === "asking" ? state.problems : []}
          sending={state.step === "sending"}
          onMode={choose}
          onRetryOptions={() => void loadOptions()}
          onReason={setReason}
          onDraft={(change) => setDraft((d) => ({ ...d, ...change }))}
          onSend={prepare}
          onCancel={() => setState({ step: "closed" })}
        />
      )}
      {entry.canContest && review !== null && (
        <ContestReview
          original={entry}
          body={review}
          options={options.status === "ready" ? options.choices : null}
          sending={state.step === "sending"}
          onConfirm={() => void send(review)}
          onEdit={() => setReview(null)}
        />
      )}
    </>
  );
}

/** What it takes to pass, under the partnership's rule (ADR 0004). */
const passesWhen: Record<EntryDetails["ballotRule"], string> = {
  majority: "Se mais da metade concordar",
  unanimity: "Se todos concordarem",
};

interface FormProps {
  entry: EntryDetails;
  mode: ContestMode;
  reason: string;
  draft: CorrectionDraft;
  options: Options;
  problems: ContestProblem[];
  sending: boolean;
  onMode: (mode: ContestMode) => void;
  onRetryOptions: () => void;
  onReason: (reason: string) => void;
  onDraft: (change: Partial<CorrectionDraft>) => void;
  onSend: () => void;
  onCancel: () => void;
}

function ContestForm(props: FormProps) {
  const { entry, mode, problems, sending, options } = props;
  const has = (p: ContestProblem) => problems.includes(p);
  return (
    <div className="undo">
      <fieldset disabled={sending}>
        <legend>O que você quer?</legend>
        <label>
          <input
            type="radio"
            name="contest-mode"
            checked={mode === "archive"}
            onChange={() => props.onMode("archive")}
          />{" "}
          Tirar este lançamento da conta (arquivar)
        </label>
        {canCorrect(entry) && (
          <label>
            <input
              type="radio"
              name="contest-mode"
              checked={mode === "correct"}
              onChange={() => props.onMode("correct")}
            />{" "}
            {entry.type === "expense"
              ? "Corrigir os dados do gasto"
              : "Corrigir os dados do lançamento"}
          </label>
        )}
      </fieldset>

      {mode === "correct" && <CorrectionEditor {...props} has={has} />}

      <div className="field">
        <label htmlFor="contest-reason">Por que você discorda?</label>
        <p className="muted">
          Os sócios votam, você também. {passesWhen[entry.ballotRule]}, a
          mudança vale; o lançamento continua no histórico.
        </p>
        <textarea
          id="contest-reason"
          rows={3}
          maxLength={200}
          value={props.reason}
          onChange={(event) => props.onReason(event.target.value)}
          aria-invalid={has("reason")}
          disabled={sending}
        />
        {has("reason") && (
          <p className="problem">{contestProblemText.reason}</p>
        )}
      </div>

      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={sending || (mode === "correct" && !canReview(options))}
          onClick={props.onSend}
        >
          {sending
            ? "Abrindo…"
            : mode === "correct"
              ? "Revisar correção"
              : "Confirmar: abrir votação"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={sending}
          onClick={props.onCancel}
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

function CorrectionEditor(
  props: FormProps & { has: (p: ContestProblem) => boolean },
) {
  const { options, entry } = props;
  if (options.status === "ready") {
    return isMovement(entry.type) ? (
      <ContestMovementFields
        entry={entry}
        kind={entry.type}
        draft={props.draft}
        options={options.choices}
        has={props.has}
        onChange={props.onDraft}
      />
    ) : (
      <CorrectionFields {...props} choices={options.choices.categories} />
    );
  }
  if (options.status !== "failed")
    return <p role="status">Carregando opções…</p>;
  return (
    <div className="actions">
      <p role="alert" className="problem">
        Não foi possível carregar as opções da correção.
      </p>
      <button
        type="button"
        className="secondary"
        onClick={props.onRetryOptions}
      >
        Tentar de novo
      </button>
    </div>
  );
}

function CorrectionFields({
  entry,
  draft,
  choices,
  sending,
  onDraft,
  has,
}: FormProps & {
  choices: MovementOption[];
  has: (p: ContestProblem) => boolean;
}) {
  return (
    <fieldset disabled={sending}>
      <legend>Como deveria ser</legend>
      <CorrectionContext entry={entry} />
      <EntryFields
        draft={draft}
        onChange={onDraft}
        dateLabel="Dia do gasto"
        descriptionOptional="(opcional)"
        problems={{
          amount: has("amount") ? contestProblemText.amount : undefined,
          occurredOn: has("date") ? contestProblemText.date : undefined,
          description: has("description")
            ? contestProblemText.description
            : undefined,
        }}
      >
        <div className="field">
          <label htmlFor="contest-category">O que foi</label>
          {entry.category &&
            !choices.some((choice) => choice.id === entry.categoryId) && (
              <p className="muted">
                A categoria original ({entry.category}) não está mais
                disponível. Escolha outra.
              </p>
            )}
          <select
            id="contest-category"
            value={draft.categoryId ?? ""}
            aria-invalid={has("category")}
            onChange={(e) => onDraft({ categoryId: e.target.value || null })}
          >
            <option value="">Escolha…</option>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {has("category") && (
            <p className="problem">{contestProblemText.category}</p>
          )}
        </div>
      </EntryFields>
    </fieldset>
  );
}
