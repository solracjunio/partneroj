import type { Choice } from "@partneroj/contracts";
import { type FormEvent, useEffect, useState } from "react";

import {
  api,
  type ChoiceKind,
  type Failure,
  type Me,
  type Result,
} from "./api";
import { ChoiceItem } from "./ChoiceItem";
import { changeProblem, choiceWords, nameProblem } from "./choices";

const signedOut = "Você saiu do Partneroj. Abra o app de novo para entrar.";

/**
 * "Contas e categorias" (block 5B): admins only. The API lets every
 * member read both lists, so the screen asks who is looking first.
 */
export function ChoicesPage() {
  const [me, setMe] = useState<Result<Me> | null>(null);

  useEffect(() => {
    let current = true;
    void api.me().then((result) => {
      if (current) setMe(result);
    });
    return () => {
      current = false;
    };
  }, []);

  let content;
  if (me === null) content = <p className="muted">Carregando…</p>;
  else if (!me.ok) {
    content = (
      <p role="alert" className="problem">
        {me.failure === "signed-out"
          ? signedOut
          : "Não foi possível verificar seu acesso. Abra a tela de novo."}
      </p>
    );
  } else if (me.value.role !== "admin") {
    content = <p>Só administradores mudam contas e categorias.</p>;
  } else {
    content = (
      <>
        <ChoiceList kind="account" />
        <ChoiceList kind="category" />
      </>
    );
  }

  return (
    <section>
      <p>
        <a href="/">← Voltar ao início</a>
      </p>
      <h1>Contas e categorias</h1>
      {content}
    </section>
  );
}

/** One of the two lists, loaded and retried on its own. */
function ChoiceList({ kind }: { kind: ChoiceKind }) {
  const words = choiceWords[kind];
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function load() {
    setFailure(null);
    const found = await api.allChoices(kind);
    if (!found.ok) return setFailure(found.failure);
    setChoices(found.value);
  }

  useEffect(() => {
    void load();
    // Only once, on opening the screen.
  }, []);

  // The answer of one change must not undo another's still in the list.
  const changed = (choice: Choice) =>
    setChoices(
      (list) => list?.map((c) => (c.id === choice.id ? choice : c)) ?? null,
    );
  const items = (shown: Choice[]) =>
    shown.map((choice) => (
      <ChoiceItem
        key={choice.id}
        kind={kind}
        choice={choice}
        onChanged={changed}
      />
    ));

  const active = choices?.filter((c) => c.archivedAt === null) ?? [];
  const archived = choices?.filter((c) => c.archivedAt !== null) ?? [];
  const headingId = `choices-${kind}`;

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>{words.title}</h2>
      {failure !== null && (
        <div className="actions">
          <p role="alert" className="problem">
            {failure === "signed-out"
              ? signedOut
              : "Não foi possível carregar a lista. Confira a conexão."}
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
      {failure === null && choices === null && (
        <p className="muted">Carregando…</p>
      )}
      {choices !== null && (
        <>
          <NewChoiceForm
            kind={kind}
            onCreated={(choice) =>
              setChoices((list) => [...(list ?? []), choice])
            }
          />
          {active.length === 0 ? (
            <p className="muted">{words.empty}</p>
          ) : (
            <ul className="balances">{items(active)}</ul>
          )}
          {archived.length > 0 && (
            <>
              <h3 id={`${headingId}-archived`}>{words.archived}</h3>
              <ul
                className="balances"
                aria-labelledby={`${headingId}-archived`}
              >
                {items(archived)}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

function NewChoiceForm({
  kind,
  onCreated,
}: {
  kind: ChoiceKind;
  onCreated: (created: Choice) => void;
}) {
  const words = choiceWords[kind];
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function create(event: FormEvent) {
    event.preventDefault();
    const wrong = nameProblem(name);
    if (wrong !== null) return setProblem(wrong);
    setSending(true);
    setProblem(null);
    const result = await api.createChoice(kind, name.trim());
    setSending(false);
    if (!result.ok) return setProblem(changeProblem(kind, result));
    setName("");
    onCreated(result.value);
  }

  return (
    <form
      className="actions"
      noValidate
      onSubmit={(event) => void create(event)}
    >
      <div className="field">
        <label htmlFor={`new-${kind}`}>{words.newLabel}</label>
        <input
          id={`new-${kind}`}
          value={name}
          readOnly={sending}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <button type="submit" className="primary" disabled={sending}>
        {sending ? "Criando…" : words.create}
      </button>
      {problem !== null && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
    </form>
  );
}
