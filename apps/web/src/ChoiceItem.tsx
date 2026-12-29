import type { Choice, ChoiceChange } from "@partneroj/contracts";
import { type FormEvent, useState } from "react";

import { api, type ChoiceKind } from "./api";
import { changeProblem, nameProblem } from "./choices";

type Mode = "view" | "renaming" | "confirming";

/** One account or category: rename, and archive or restore. */
export function ChoiceItem({
  kind,
  choice,
  onChanged,
}: {
  kind: ChoiceKind;
  choice: Choice;
  onChanged: (changed: Choice) => void;
}) {
  const [mode, setMode] = useState<Mode>("view");
  const [name, setName] = useState(choice.name);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const archived = choice.archivedAt !== null;

  function show(next: Mode) {
    setProblem(null);
    setMode(next);
  }

  async function change(wanted: ChoiceChange) {
    setSending(true);
    setProblem(null);
    const result = await api.changeChoice(kind, choice.id, wanted);
    setSending(false);
    if (!result.ok) return setProblem(changeProblem(kind, result));
    setMode("view");
    onChanged(result.value);
  }

  function rename(event: FormEvent) {
    event.preventDefault();
    const wrong = nameProblem(name);
    if (wrong !== null) return setProblem(wrong);
    void change({ name: name.trim() });
  }

  const alert = problem !== null && (
    <p role="alert" className="problem">
      {problem}
    </p>
  );
  const cancel = (
    <button
      type="button"
      className="secondary"
      disabled={sending}
      onClick={() => show("view")}
    >
      Cancelar
    </button>
  );

  if (mode === "renaming") {
    return (
      <li>
        <form className="actions" noValidate onSubmit={rename}>
          <div className="field">
            <label htmlFor={`name-${choice.id}`}>
              Novo nome de {choice.name}
            </label>
            <input
              id={`name-${choice.id}`}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <button type="submit" className="primary" disabled={sending}>
            {sending ? "Salvando…" : "Salvar"}
          </button>
          {cancel}
          {alert}
        </form>
      </li>
    );
  }

  return (
    <li>
      <p className="balances-name">{choice.name}</p>
      {mode === "confirming" ? (
        <div className="notice">
          <p>
            Arquivar {choice.name}? Enquanto a conta estiver arquivada, os
            lançamentos que passaram por ela não poderão ser desfeitos.
          </p>
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={sending}
              onClick={() => void change({ archived: true })}
            >
              {sending ? "Arquivando…" : "Sim, arquivar"}
            </button>
            {cancel}
            {alert}
          </div>
        </div>
      ) : (
        <div className="actions">
          <button
            type="button"
            className="secondary"
            disabled={sending}
            onClick={() => {
              setName(choice.name);
              show("renaming");
            }}
          >
            Renomear
          </button>
          <button
            type="button"
            className="secondary"
            disabled={sending}
            onClick={() => {
              // Only an account locks the undo of its entries.
              if (!archived && kind === "account") return show("confirming");
              void change({ archived: !archived });
            }}
          >
            {archived ? "Restaurar" : "Arquivar"}
          </button>
          {alert}
        </div>
      )}
    </li>
  );
}
