import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { api, type Me, type Result } from "./api";
import { EntryFields } from "./EntryFields";
import { localDate } from "./expenseDraft";
import {
  emptyMovementDraft,
  type MovementDraft,
  movementSubmission,
} from "./movementDraft";
import {
  accountProblem,
  loadMovementOptions,
  type MovementOption,
  type MovementOptions,
  optionsProblem,
  partnerProblem,
} from "./movementOptions";
import {
  entryLink,
  movementChoices,
  type MovementKind,
  navigate,
} from "./routes";

export function MovementAccess({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<Result<Me> | null>(null);
  useEffect(() => {
    let active = true;
    void api
      .me()
      .catch((): Result<Me> => ({ ok: false, failure: "error" }))
      .then((result) => {
        if (active) setAccess(result);
      });
    return () => {
      active = false;
    };
  }, []);
  if (access === null) return <p className="muted">Carregando…</p>;
  if (!access.ok)
    return (
      <Unavailable
        text={
          access.failure === "signed-out"
            ? "Você saiu do Partneroj. Abra o app de novo para entrar."
            : "Não foi possível verificar seu acesso. Abra a tela de novo."
        }
      />
    );
  if (access.value.role === "reader") {
    return (
      <Unavailable text="Seu acesso permite acompanhar, mas não registrar lançamentos." />
    );
  }
  return children;
}

function Unavailable({ text }: { text: string }) {
  return (
    <section>
      <h1>Lançamento indisponível</h1>
      <p role="alert">{text}</p>
      <button type="button" className="secondary" onClick={() => navigate("/")}>
        Voltar ao início
      </button>
    </section>
  );
}

export function MovementPage({ kind }: { kind: MovementKind }) {
  const [options, setOptions] = useState<MovementOptions | string | null>(null);
  useEffect(() => {
    let active = true;
    void loadMovementOptions(kind)
      .catch(() => optionsProblem)
      .then((result) => {
        if (active) setOptions(result);
      });
    return () => {
      active = false;
    };
  }, [kind]);
  if (options === null) return <p className="muted">Carregando…</p>;
  if (typeof options === "string") return <Unavailable text={options} />;
  return <MovementForm kind={kind} options={options} />;
}

function MovementForm({
  kind,
  options,
}: {
  kind: MovementKind;
  options: MovementOptions;
}) {
  const today = localDate(new Date());
  const [draft, setDraft] = useState(() => emptyMovementDraft(today));
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);
  const [saveKey, setSaveKey] = useState(() => crypto.randomUUID());
  const [uncertainKey, setUncertainKey] = useState<string | null>(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  function change(fields: Partial<typeof draft>) {
    setDraft((before) => ({ ...before, ...fields }));
    setSaveKey(crypto.randomUUID());
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const submission = movementSubmission(kind, draft, options.project.id);
    if (!submission) {
      setProblem("Confira o valor, a data e as escolhas de origem e destino.");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setProblem("");
    const result = await api.recordMovement(submission, saveKey);
    if (!active.current) return;
    if (result.ok) {
      navigate(entryLink(result.value.id));
      return;
    }
    inFlight.current = false;
    setSaving(false);
    if (result.failure === "offline" || result.failure === "error") {
      setUncertainKey((previous) => previous ?? saveKey);
    }
    if (result.reason === "key-reused") setSaveKey(crypto.randomUUID());
    setProblem(movementProblem(result));
  }

  return (
    <section>
      <h1>{movementChoices[kind].title}</h1>
      <p className="muted">
        Projeto: <strong>{options.project.name}</strong>.
      </p>
      <form noValidate onSubmit={(event) => void save(event)}>
        <fieldset className="field" disabled={saving}>
          <EntryFields draft={draft} today={today} onChange={change}>
            <MovementSides
              kind={kind}
              options={options}
              draft={draft}
              onChange={change}
            />
          </EntryFields>
          <div className="actions">
            <button type="submit" className="primary">
              {saving ? "Salvando…" : "Salvar"}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => navigate("/lancamentos/novo")}
            >
              Cancelar
            </button>
          </div>
        </fieldset>
        {problem !== "" && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
        {uncertainKey !== null && (
          <p role="status" className="problem">
            {uncertainKey === saveKey
              ? "O lançamento pode ter sido salvo. Tente salvar sem alterar os dados ou confira Atividades antes de editar ou sair."
              : "O envio anterior pode ter sido salvo. Confira Atividades antes de salvar os dados alterados."}
          </p>
        )}
      </form>
    </section>
  );
}

const partnerLabels = {
  contribution: "De qual sócio sai",
  withdrawal: "Para qual sócio vai",
  income: "No bolso de qual sócio",
  "in-kind": "Qual sócio aportou o bem",
  reimbursement: "Qual sócio recebeu",
};

const accountLabels = {
  contribution: "Em qual conta entra",
  withdrawal: "De qual conta sai",
  income: "Em qual conta entra",
  reimbursement: "Qual conta pagou",
};

export function MovementSides({
  kind,
  options,
  draft,
  onChange,
}: {
  kind: MovementKind;
  options: MovementOptions;
  draft: MovementDraft;
  onChange: (fields: Partial<MovementDraft>) => void;
}) {
  if (kind === "transfer") {
    return (
      <TransferAccounts
        accounts={options.accounts ?? []}
        draft={draft}
        onChange={onChange}
      />
    );
  }
  const partner = (
    <OptionField
      label={partnerLabels[kind]}
      options={options.partners ?? []}
      value={draft.memberId}
      onChange={(memberId) => onChange({ memberId })}
    />
  );
  if (kind === "in-kind") {
    return (
      <>
        <p className="muted">
          Informe o valor atribuído ao bem. Nenhum dinheiro entra em conta.
        </p>
        {partner}
      </>
    );
  }
  const account = (
    <OptionField
      label={accountLabels[kind]}
      options={options.accounts ?? []}
      value={draft.accountId}
      onChange={(accountId) => onChange({ accountId })}
    />
  );
  if (kind === "income") {
    return (
      <IncomeDestination
        options={options}
        destination={draft.destination}
        onChange={(destination) =>
          onChange({ destination, accountId: "", memberId: "" })
        }
        account={account}
        partner={partner}
      />
    );
  }
  return kind === "contribution" ? (
    <>
      {partner}
      {account}
    </>
  ) : (
    <>
      {account}
      {partner}
    </>
  );
}

function TransferAccounts({
  accounts,
  draft,
  onChange,
}: {
  accounts: MovementOption[];
  draft: MovementDraft;
  onChange: (fields: Partial<MovementDraft>) => void;
}) {
  return (
    <>
      <OptionField
        label="De qual conta sai"
        options={accounts.filter(({ id }) => id !== draft.toAccountId)}
        value={draft.accountId}
        onChange={(accountId) => onChange({ accountId })}
      />
      <OptionField
        label="Em qual conta entra"
        options={accounts.filter(({ id }) => id !== draft.accountId)}
        value={draft.toAccountId}
        onChange={(toAccountId) => onChange({ toAccountId })}
      />
    </>
  );
}

function IncomeDestination({
  options,
  destination,
  onChange,
  account,
  partner,
}: {
  options: MovementOptions;
  destination: string;
  onChange: (value: string) => void;
  account: ReactNode;
  partner: ReactNode;
}) {
  const { accounts, partners } = options;
  const destinations = [];
  if (accounts?.length) {
    destinations.push({ id: "account", name: "Em uma conta da sociedade" });
  }
  if (partners?.length) {
    destinations.push({ id: "pocket", name: "No bolso de um sócio" });
  }
  return (
    <>
      <OptionField
        label="Onde o dinheiro entrou"
        options={destinations}
        value={destination}
        onChange={onChange}
      />
      {!accounts?.length && <p className="muted">{accountProblem(accounts)}</p>}
      {!partners?.length && <p className="muted">{partnerProblem(partners)}</p>}
      {destination === "account" && account}
      {destination === "pocket" && partner}
    </>
  );
}

function movementProblem(
  problem: Extract<Result<unknown>, { ok: false }>,
): string {
  switch (problem.reason) {
    case "same-account":
      return "Escolha contas diferentes para origem e destino.";
    case "account-overdrawn":
      return "Saldo insuficiente na conta de origem. Confira o valor ou escolha outra conta.";
    case "period-closed":
      return "O período dessa data está fechado. Confira a data do lançamento.";
    case "settlement-announced":
      return "O acerto já foi anunciado. Este projeto não aceita novos lançamentos.";
    case "project-not-found":
      return "O projeto não está mais disponível. Abra a tela de novo.";
    case "account-not-found":
      return "A conta escolhida não está mais disponível. Abra a tela de novo para atualizar as opções.";
    case "member-without-weight":
      return "Essa pessoa não é mais participante do projeto. Abra a tela de novo para atualizar as opções.";
    case "key-reused":
      return "O envio entrou em conflito com outro lançamento. Toque em Salvar de novo.";
  }
  switch (problem.failure) {
    case "offline":
      return "Sem conexão. Confira a internet e toque em Salvar de novo.";
    case "signed-out":
      return "Você saiu do Partneroj. Abra o app de novo para entrar.";
    case "refused":
      return "Não foi possível lançar com seu acesso ou com as opções escolhidas.";
    case "busy":
      return "Muitas tentativas. Espere um minuto antes de salvar de novo.";
    default:
      return "Não foi possível confirmar o lançamento. Toque em Salvar de novo.";
  }
}

export function OptionField({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: MovementOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="field">
      <label>
        {label}
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Escolha uma opção</option>
          {options.map(({ id, name }) => (
            <option value={id} key={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
