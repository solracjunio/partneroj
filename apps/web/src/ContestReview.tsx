import type {
  EntryDetails,
  OpenEntryBallotBody,
  ProposedEntry,
} from "@partneroj/contracts";

import { CorrectionComparison } from "./CorrectionComparison";
import type { MovementOption } from "./movementOptions";

type Options = {
  accounts: MovementOption[];
  categories: MovementOption[];
};

type Side = { accountId: string } | { memberId: string };

function sides(entry: ProposedEntry): { from?: Side; to?: Side } {
  switch (entry.type) {
    case "expense":
      return { from: entry.from };
    case "income":
      return { to: entry.to };
    case "in-kind":
      return { from: { memberId: entry.memberId } };
    case "contribution":
      return {
        from: { memberId: entry.memberId },
        to: { accountId: entry.accountId },
      };
    case "transfer":
      return {
        from: { accountId: entry.fromAccountId },
        to: { accountId: entry.toAccountId },
      };
    default:
      return {
        from: { accountId: entry.accountId },
        to: { memberId: entry.memberId },
      };
  }
}

export function ContestReview({
  original,
  body,
  options,
  sending,
  onConfirm,
  onEdit,
}: {
  original: EntryDetails;
  body: OpenEntryBallotBody;
  options: Options | null;
  sending: boolean;
  onConfirm: () => void;
  onEdit: () => void;
}) {
  if (body.proposal.kind !== "correct" || options === null) return null;
  return (
    <div className="undo">
      <h2>Revisar correção</h2>
      <p>
        Projeto: {original.project.name}. Motivo: {body.reason}
      </p>
      <CorrectionComparison
        original={original}
        proposal={describeProposal(original, body.proposal.entry, options)}
      />
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={sending}
          onClick={onConfirm}
        >
          {sending ? "Abrindo…" : "Confirmar: abrir votação"}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={sending}
          onClick={onEdit}
        >
          Voltar e editar
        </button>
      </div>
    </div>
  );
}

function describeProposal(
  original: EntryDetails,
  proposal: ProposedEntry,
  options: Options,
) {
  const { from, to } = sides(proposal);
  const members =
    proposal.type === "expense"
      ? [original.paidBy]
      : original.contestParticipants;
  const named = (choices: (MovementOption | null)[], id?: string) =>
    choices.find((choice) => choice !== null && choice.id === id) ?? null;
  const account = (side?: Side) =>
    side && "accountId" in side
      ? named(options.accounts, side.accountId)
      : null;
  const member = (side?: Side) =>
    side && "memberId" in side ? named(members, side.memberId) : null;
  return {
    amountCents: proposal.amountCents,
    occurredOn: proposal.occurredOn,
    accrualOn: proposal.accrualOn ?? proposal.occurredOn,
    description: proposal.description ?? null,
    category:
      "categoryId" in proposal
        ? named(options.categories, proposal.categoryId)
        : null,
    fromAccount: account(from),
    toAccount: account(to),
    fromMember: member(from),
    toMember: member(to),
  };
}
