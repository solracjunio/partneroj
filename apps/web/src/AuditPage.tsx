import type { AuditChange, AuditItem } from "@partneroj/contracts";
import { useEffect, useState } from "react";

import { api, type Failure } from "./api";
import {
  actionLabels,
  changeFields,
  loadProblemText,
  targetLabels,
} from "./audit";

const dateAndTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

export function AuditPage() {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [pending, setPending] = useState<{ before?: string } | null>({});
  const [problem, setProblem] = useState<Failure | null>(null);

  function load() {
    setProblem(null);
    setPending(next === null ? {} : { before: next });
  }

  useEffect(() => {
    if (pending === null) return;
    const { before } = pending;
    let current = true;
    void api.audit(before).then((page) => {
      if (!current) return;
      if (page.ok) {
        setItems((shown) =>
          before === undefined
            ? page.value.items
            : [...shown, ...page.value.items],
        );
        setNext(page.value.next);
      } else {
        setProblem(page.failure);
        if (page.failure === "signed-out") {
          setItems([]);
          setNext(null);
        }
      }
      setPending(null);
    });
    return () => {
      current = false;
    };
  }, [pending]);

  const loaded = pending === null && problem === null;
  return (
    <section>
      <p>
        <a href="/">← Voltar ao início</a>
      </p>
      <h1>Auditoria</h1>
      {loaded && items.length === 0 && (
        <p className="muted">Nenhum registro de auditoria ainda.</p>
      )}
      {items.length > 0 && (
        <ol className="feed" role="list">
          {items.map((item) => (
            <AuditRecord key={item.id} item={item} />
          ))}
        </ol>
      )}
      {pending !== null && (
        <p role="status" className="muted">
          Carregando…
        </p>
      )}
      {problem !== null && (
        <div className="actions">
          <p role="alert" className="problem">
            {loadProblemText(problem)}
          </p>
          {problem !== "signed-out" && (
            <button type="button" className="secondary" onClick={load}>
              Tentar de novo
            </button>
          )}
        </div>
      )}
      {loaded && next !== null && (
        <div className="actions">
          <button type="button" className="secondary" onClick={load}>
            Ver mais antigas
          </button>
        </div>
      )}
    </section>
  );
}

function AuditRecord({ item }: { item: AuditItem }) {
  const action = actionLabels.get(item.action);
  return (
    <li className="audit-record">
      <p className="feed-when muted">
        <time dateTime={item.at}>{dateAndTime.format(new Date(item.at))}</time>
        {item.actor === null && (
          <span className="badge badge-unattributed">
            Autoria não identificada
          </span>
        )}
      </p>
      <p className="feed-headline">
        {action ?? `Ação não reconhecida: ${item.action}`}
      </p>
      {item.actor !== null && <p>Autor: {item.actor.name}</p>}
      {action !== undefined && item.target !== null && (
        <p>
          {targetLabels[item.target.kind]}: {item.target.name}
        </p>
      )}
      {action !== undefined && (
        <>
          <AuditValues label="Antes" change={item.before} />
          <AuditValues label="Depois" change={item.after} />
        </>
      )}
    </li>
  );
}

function AuditValues({
  label,
  change,
}: {
  label: string;
  change: AuditChange | undefined;
}) {
  if (change === undefined) return null;
  const fields = changeFields(change);
  if (fields.length === 0) return null;
  return (
    <div className="audit-values">
      <p>{label}</p>
      <dl>
        {fields.map(([name, value]) => (
          <div key={name}>
            <dt>{name}:</dt> <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
