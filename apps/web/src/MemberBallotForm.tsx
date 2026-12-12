import type { MemberBallotCandidate } from "@partneroj/contracts";
import { useState, type FormEvent } from "react";

import { api, type Failure } from "./api";
import { loadProblemText } from "./ballots";
import { ballotLink, navigate } from "./routes";

const problemText: Record<Failure, string> = {
  ...loadProblemText,
  refused: "Você não pode abrir votações sobre membros.",
  unusable: "Não encontramos esse membro da sociedade.",
  conflict: "Já existe uma votação em andamento sobre esse membro.",
};

const roleLabel = {
  admin: "Administrador",
  partner: "Sócio",
  reader: "Leitor",
};

export function MemberBallotForm() {
  const [candidates, setCandidates] = useState<MemberBallotCandidate[] | null>(
    null,
  );
  const [memberId, setMemberId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Failure | null>(null);

  async function start() {
    setProblem(null);
    setBusy(true);
    const result = await api.memberBallotCandidates();
    setBusy(false);
    if (result.ok) setCandidates(result.value);
    else setProblem(result.failure);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || memberId === "" || reason.trim() === "") return;
    setProblem(null);
    setBusy(true);
    const result = await api.openMemberBallot(memberId, {
      reason: reason.trim(),
    });
    setBusy(false);
    if (result.ok) navigate(ballotLink(result.value.id));
    else setProblem(result.failure);
  }

  return (
    <>
      {problem !== null && (
        <p role="alert" className="problem">
          {problemText[problem]}
        </p>
      )}
      {candidates === null ? (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void start()}
        >
          Votar sobre membro
        </button>
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          <p>
            Se aprovada, a proposta torna um leitor sócio ou torna um sócio ou
            administrador leitor, conforme o papel na abertura.
          </p>
          <label>
            Membro
            <select
              required
              value={memberId}
              onChange={(event) => setMemberId(event.target.value)}
            >
              <option value="">Escolha um membro</option>
              {candidates.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name} ({roleLabel[member.role]})
                </option>
              ))}
            </select>
          </label>
          <label>
            Motivo
            <textarea
              required
              maxLength={200}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <button
            type="submit"
            disabled={busy || memberId === "" || reason.trim() === ""}
          >
            Abrir votação
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              setCandidates(null);
              setMemberId("");
              setReason("");
              setProblem(null);
            }}
          >
            Cancelar
          </button>
        </form>
      )}
    </>
  );
}
