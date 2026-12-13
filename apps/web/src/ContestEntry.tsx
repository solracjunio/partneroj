import type { Choice, EntryDetails } from "@partneroj/contracts";
import { useState } from "react";

import { api, type Failure } from "./api";
import {
  canCorrect,
  type ContestMode,
  type ContestProblem,
  contestFailureText,
  contestProblemText,
  readContest,
} from "./contest";
import { type ExpenseDraft, formatDate, localDate } from "./expenseDraft";
import { ballotLink } from "./routes";

type Step =
  | { step: "closed" }
  | { step: "asking"; problems: ContestProblem[] }
  | { step: "sending" }
  | { step: "done" }
  | { step: "failed"; failure: Failure };

type Categories =
  | { status: "idle" | "loading" | "failed" }
  | { status: "ready"; choices: Choice[] };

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
  const [state, setState] = useState<Step>({ step: "closed" });
  const [mode, setMode] = useState<ContestMode>("archive");
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<ExpenseDraft>(() => draftOf(entry));
  const [categories, setCategories] = useState<Categories>({ status: "idle" });

  async function loadCategories() {
    setCategories({ status: "loading" });
    const result = await api.categories();
    if (!result.ok) {
      setCategories({ status: "failed" });
      return;
    }
    setCategories({ status: "ready", choices: result.value });
    setDraft((d) =>
      result.value.some((choice) => choice.id === d.categoryId)
        ? d
        : { ...d, categoryId: null },
    );
  }

  function choose(next: ContestMode) {
    setMode(next);
    if (next === "correct" && categories.status === "idle")
      void loadCategories();
  }

  async function send() {
    const read = readContest(entry, { mode, reason, draft });
    if (!read.ok) return setState({ step: "asking", problems: read.problems });
    setState({ step: "sending" });
    const result = await api.openBallot(entry.id, read.body);
    setState(
      result.ok
        ? { step: "done" }
        : { step: "failed", failure: result.failure },
    );
    // Opened now, or someone got there first (409): the screen shows the
    // server's state either way, never a guess of it.
    if (result.ok || result.failure === "conflict") await onChanged();
  }

  const asking = state.step === "asking" || state.step === "sending";
  return (
    <>
      {entry.openBallotId !== null && (
        <p>
          <a className="entry-link" href={ballotLink(entry.openBallotId)}>
            Há uma votação sobre este lançamento. Ver e votar ▸
          </a>
        </p>
      )}
      {state.step === "done" && (
        <p role="status" className="notice">
          Votação aberta. Os outros sócios foram avisados.
        </p>
      )}
      {state.step === "failed" && (
        <p role="alert" className="problem">
          {contestFailureText[state.failure]}
        </p>
      )}
      {entry.canContest && !asking && (
        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={() => setState({ step: "asking", problems: [] })}
          >
            Discordo deste lançamento
          </button>
        </div>
      )}
      {entry.canContest && asking && (
        <ContestForm
          entry={entry}
          mode={mode}
          reason={reason}
          draft={draft}
          categories={categories}
          problems={state.step === "asking" ? state.problems : []}
          sending={state.step === "sending"}
          onMode={choose}
          onRetryCategories={() => void loadCategories()}
          onReason={setReason}
          onDraft={(change) => setDraft((d) => ({ ...d, ...change }))}
          onSend={() => void send()}
          onCancel={() => setState({ step: "closed" })}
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

function draftOf(entry: EntryDetails): ExpenseDraft {
  const cents = entry.amountCents.replace(/^-/, "");
  const padded = cents.padStart(3, "0");
  return {
    amount: `${padded.slice(0, -2)},${padded.slice(-2)}`,
    categoryId: entry.categoryId,
    occurredOn: entry.occurredOn || localDate(new Date()),
    description: entry.description ?? "",
  };
}

interface FormProps {
  entry: EntryDetails;
  mode: ContestMode;
  reason: string;
  draft: ExpenseDraft;
  categories: Categories;
  problems: ContestProblem[];
  sending: boolean;
  onMode: (mode: ContestMode) => void;
  onRetryCategories: () => void;
  onReason: (reason: string) => void;
  onDraft: (change: Partial<ExpenseDraft>) => void;
  onSend: () => void;
  onCancel: () => void;
}

function ContestForm(props: FormProps) {
  const { entry, mode, problems, sending, categories } = props;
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
            Corrigir os dados do gasto
          </label>
        )}
      </fieldset>

      {mode === "correct" &&
        (categories.status === "ready" ? (
          <CorrectionFields {...props} choices={categories.choices} has={has} />
        ) : categories.status === "failed" ? (
          <div className="actions">
            <p role="alert" className="problem">
              Não foi possível carregar as categorias.
            </p>
            <button
              type="button"
              className="secondary"
              onClick={props.onRetryCategories}
            >
              Tentar de novo
            </button>
          </div>
        ) : (
          <p role="status">Carregando categorias…</p>
        ))}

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
          disabled={
            sending || (mode === "correct" && categories.status !== "ready")
          }
          onClick={props.onSend}
        >
          {sending ? "Abrindo…" : "Confirmar: abrir votação"}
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

function CorrectionFields({
  entry,
  draft,
  choices,
  sending,
  onDraft,
  has,
}: FormProps & { choices: Choice[]; has: (p: ContestProblem) => boolean }) {
  return (
    <fieldset disabled={sending}>
      <legend>Como deveria ser</legend>
      <p className="muted">
        Projeto: {entry.project.name}. Competência mantida:{" "}
        {formatDate(entry.accrualOn)}.
      </p>
      <div className="field">
        <label htmlFor="contest-amount">Valor (R$)</label>
        <input
          id="contest-amount"
          inputMode="decimal"
          value={draft.amount}
          aria-invalid={has("amount")}
          onChange={(e) => onDraft({ amount: e.target.value })}
        />
        {has("amount") && (
          <p className="problem">{contestProblemText.amount}</p>
        )}
      </div>
      <div className="field">
        <label htmlFor="contest-category">O que foi</label>
        {entry.category &&
          !choices.some((choice) => choice.id === entry.categoryId) && (
            <p className="muted">
              A categoria original ({entry.category}) não está mais disponível.
              Escolha outra.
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
      <div className="field">
        <label htmlFor="contest-date">Dia do gasto</label>
        <input
          id="contest-date"
          type="date"
          value={draft.occurredOn}
          aria-invalid={has("date")}
          onChange={(e) => onDraft({ occurredOn: e.target.value })}
        />
        {has("date") && <p className="problem">{contestProblemText.date}</p>}
      </div>
      <div className="field">
        <label htmlFor="contest-description">Descrição (opcional)</label>
        <input
          id="contest-description"
          maxLength={200}
          value={draft.description}
          aria-invalid={has("description")}
          onChange={(e) => onDraft({ description: e.target.value })}
        />
      </div>
    </fieldset>
  );
}
