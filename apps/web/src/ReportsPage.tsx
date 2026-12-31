import type {
  CategoryExpensesReport,
  MonthlyFlowReport,
  UsageReport,
} from "@partneroj/contracts";
import { useEffect, useState } from "react";

import { api, type Failure } from "./api";
import { formatCents } from "./money";
import { monthLabel } from "./reports";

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

interface Reports {
  expenses: CategoryExpensesReport;
  flow: MonthlyFlowReport;
  /** Null to who is not an admin. */
  usage: UsageReport | null;
}

/**
 * "Relatórios" (block 5B): where the money went, by category and by
 * month, for every member, and how much the app was used (block 6), for
 * admins. Lists with text and value, no charts.
 */
export function ReportsPage() {
  const [reports, setReports] = useState<Reports | null>(null);
  const [problem, setProblem] = useState<Failure | null>(null);

  async function load() {
    setProblem(null);
    const [me, expenses, flow] = await Promise.all([
      api.me(),
      api.categoryExpenses(),
      api.monthlyFlow(),
    ]);
    if (!me.ok) return setProblem(me.failure);
    if (!expenses.ok) return setProblem(expenses.failure);
    if (!flow.ok) return setProblem(flow.failure);
    let usage: UsageReport | null = null;
    // The API refuses the others: they don't ask.
    if (me.value.role === "admin") {
      const found = await api.usage();
      if (!found.ok) return setProblem(found.failure);
      usage = found.value;
    }
    setReports({ expenses: expenses.value, flow: flow.value, usage });
  }

  useEffect(() => {
    void load();
    // Only once, on opening the screen.
  }, []);

  let content;
  if (problem !== null) {
    content = (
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
    );
  } else if (reports === null) {
    content = <p className="muted">Carregando…</p>;
  } else {
    content = (
      <>
        <CategoryExpenses report={reports.expenses} />
        <MonthlyFlowList report={reports.flow} />
        {reports.usage && <Usage report={reports.usage} />}
      </>
    );
  }

  return (
    <section>
      <p>
        <a href="/">← Voltar ao início</a>
      </p>
      <h1>
        Relatórios
        {problem === null && reports && ` · ${reports.expenses.project.name}`}
      </h1>
      {content}
    </section>
  );
}

function CategoryExpenses({ report }: { report: CategoryExpensesReport }) {
  return (
    <section aria-labelledby="by-category">
      <h2 id="by-category">Gastos por categoria</h2>
      {report.categories.length === 0 ? (
        <p className="muted">Nenhum gasto ainda.</p>
      ) : (
        <>
          <ul className="balances">
            {report.categories.map((c) => (
              <li key={c.categoryId ?? ""}>
                <p className="balances-name">{c.name ?? "Sem categoria"}</p>
                <p>R$ {formatCents(c.totalCents)}</p>
              </li>
            ))}
          </ul>
          <p>{`Total: R$ ${formatCents(report.totalCents)}`}</p>
        </>
      )}
      {report.inKindCents !== "0" && (
        <p className="muted">
          {`Aporte em bens, fora do total: R$ ${formatCents(report.inKindCents)}`}
        </p>
      )}
    </section>
  );
}

const flowParts = [
  ["expenseCents", "Gastos"],
  ["incomeCents", "Receitas"],
  ["inKindCents", "Aportes em bens"],
] as const;

function MonthlyFlowList({ report }: { report: MonthlyFlowReport }) {
  return (
    <section aria-labelledby="by-month">
      <h2 id="by-month">Fluxo mensal</h2>
      {report.months.length === 0 ? (
        <p className="muted">Nenhum movimento ainda.</p>
      ) : (
        <ul className="balances">
          {report.months.map((m) => (
            <li key={m.month}>
              <p className="balances-name">{monthLabel(m.month)}</p>
              {flowParts.map(
                ([key, label]) =>
                  m[key] !== "0" && (
                    <p key={key}>{`${label}: R$ ${formatCents(m[key])}`}</p>
                  ),
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Usage({ report }: { report: UsageReport }) {
  const numbers = [
    ["Lançamentos", report.entryCount],
    ["Valor registrado em gastos", `R$ ${formatCents(report.expenseCents)}`],
    ["Meses com lançamento", report.monthCount],
  ] as const;
  return (
    <section aria-labelledby="usage">
      <h2 id="usage">Uso · toda a sociedade</h2>
      <ul className="balances">
        {numbers.map(([label, value]) => (
          <li key={label}>
            <p className="balances-name">{label}</p>
            <p>{value}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
