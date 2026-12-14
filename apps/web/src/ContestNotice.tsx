import type { ContestProblem } from "./contest";

export type ContestStep =
  | { step: "closed" }
  | {
      step: "asking";
      problems: ContestProblem[];
      message?: string;
      refreshOptions?: boolean;
    }
  | { step: "sending" }
  | { step: "uncertain"; checking: boolean }
  | { step: "done"; ballotId: string }
  | { step: "blocked" };

export function ContestNotice({
  state,
  onVerify,
  optionsReady,
  onRefreshOptions,
}: {
  state: ContestStep;
  onVerify: () => void;
  optionsReady: boolean;
  onRefreshOptions: () => void;
}) {
  if (state.step === "asking" && state.message)
    return (
      <div className="actions">
        <p role="alert" className="problem">
          {state.message}
        </p>
        {state.refreshOptions && optionsReady && (
          <button
            type="button"
            className="secondary"
            onClick={onRefreshOptions}
          >
            Atualizar opções
          </button>
        )}
      </div>
    );
  if (state.step === "blocked")
    return (
      <p role="alert" className="problem">
        Este lançamento não pode mais ser contestado. Recarregue a página para
        conferir.
      </p>
    );
  if (state.step !== "uncertain") return null;
  return (
    <div className="actions">
      <p role="alert" className="problem">
        Não foi possível confirmar se a votação abriu. Verifique antes de tentar
        de novo.
      </p>
      <button
        type="button"
        className="secondary"
        disabled={state.checking}
        onClick={onVerify}
      >
        {state.checking ? "Verificando…" : "Verificar se a votação abriu"}
      </button>
    </div>
  );
}
