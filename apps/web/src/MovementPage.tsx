import { newAccountEntry, type CurrentProject } from "@partneroj/contracts";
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
import { parseReaisToCents } from "./money";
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

type Option = { id: string; name: string };
type Options = {
  project: CurrentProject["project"];
  accounts: Option[];
  partners: Option[];
};

const optionsProblem =
  "Não foi possível carregar as opções. Confira a conexão e abra a tela de novo.";

async function loadOptions(): Promise<Options | string> {
  const [current, balances, accounts] = await Promise.all([
    api.currentProject(),
    api.balances(),
    api.accounts(),
  ]);
  if (!current.ok && current.failure === "unusable") {
    return "Ainda não há um projeto aberto. Peça a um administrador para criar um.";
  }
  if (!current.ok || !balances.ok || !accounts.ok) {
    return optionsProblem;
  }
  if (current.value.project.id !== balances.value.project.id) {
    return "O projeto atual mudou. Abra a tela de novo antes de lançar.";
  }
  const partners = balances.value.partners
    .filter(({ weight }) => weight > 0)
    .map(({ memberId, name }) => ({ id: memberId, name }));
  if (accounts.value.length === 0) return "Não há contas ativas para lançar.";
  if (partners.length === 0) return "O projeto não tem participantes com peso.";
  return { project: current.value.project, accounts: accounts.value, partners };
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
  const [options, setOptions] = useState<Options | string | null>(null);
  useEffect(() => {
    let active = true;
    void loadOptions()
      .catch(() => optionsProblem)
      .then((result) => {
        if (active) setOptions(result);
      });
    return () => {
      active = false;
    };
  }, []);
  if (options === null) return <p className="muted">Carregando…</p>;
  if (typeof options === "string") return <Unavailable text={options} />;
  return <MovementForm kind={kind} options={options} />;
}

function MovementForm({
  kind,
  options,
}: {
  kind: MovementKind;
  options: Options;
}) {
  const today = localDate(new Date());
  const [draft, setDraft] = useState({
    amount: "",
    occurredOn: today,
    description: "",
    accountId: "",
    memberId: "",
  });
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
    const { amount, description, ...fields } = draft;
    const body = newAccountEntry.safeParse({
      ...fields,
      projectId: options.project.id,
      amountCents: parseReaisToCents(amount) ?? "",
      ...(description.trim() === "" ? {} : { description }),
    });
    if (!body.success) {
      setProblem("Confira o valor, a data e as escolhas de origem e destino.");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setProblem("");
    const result = await api.recordMovement(kind, body.data, saveKey);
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

  const contribution = kind === "contribution";
  const partner = (
    <OptionField
      label={contribution ? "De qual sócio sai" : "Para qual sócio vai"}
      options={options.partners}
      value={draft.memberId}
      onChange={(memberId) => change({ memberId })}
    />
  );
  const account = (
    <OptionField
      label={contribution ? "Em qual conta entra" : "De qual conta sai"}
      options={options.accounts}
      value={draft.accountId}
      onChange={(accountId) => change({ accountId })}
    />
  );

  return (
    <section>
      <h1>{movementChoices[kind].title}</h1>
      <p className="muted">
        Projeto: <strong>{options.project.name}</strong>.
      </p>
      <form noValidate onSubmit={(event) => void save(event)}>
        <fieldset className="field" disabled={saving}>
          <EntryFields draft={draft} today={today} onChange={change}>
            {contribution ? partner : account}
            {contribution ? account : partner}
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

function movementProblem(
  problem: Extract<Result<unknown>, { ok: false }>,
): string {
  switch (problem.reason) {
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

function OptionField({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Option[];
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
