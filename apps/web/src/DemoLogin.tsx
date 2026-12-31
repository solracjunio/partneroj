import { useState } from "react";

import { api, type Failure } from "./api";

const problemText: Partial<Record<Failure, string>> = {
  busy: "A demonstração está com muitos acessos. Espere um pouco e tente de novo.",
  offline: "Sem conexão. Confira a internet e tente de novo.",
};

/** The demo's way in: one tap, no invite and no passkey (ADR 0010). */
export function DemoLogin({ onSignedIn }: { onSignedIn: () => void }) {
  const [entering, setEntering] = useState(false);
  const [problem, setProblem] = useState<Failure | null>(null);

  async function enter() {
    setEntering(true);
    setProblem(null);
    const result = await api.enterDemo();
    setEntering(false);
    if (result.ok) return onSignedIn();
    setProblem(result.failure);
  }

  return (
    <div className="actions">
      <p>
        Esta é uma demonstração, com dados fictícios. Você entra numa obra só
        sua, apagada no dia seguinte.
      </p>
      {problem !== null && (
        <p role="alert" className="problem">
          {problemText[problem] ?? "Não deu para entrar. Tente de novo."}
        </p>
      )}
      <button
        type="button"
        className="primary"
        disabled={entering}
        onClick={() => void enter()}
      >
        {entering ? "Preparando a obra…" : "Entrar como visitante"}
      </button>
    </div>
  );
}
