import type {
  BallotProposedEntryDetails,
  EntryDetails,
} from "@partneroj/contracts";

import { formatDate } from "./expenseDraft";
import { formatCents } from "./money";

export type ComparisonProposal = Pick<
  BallotProposedEntryDetails,
  | "amountCents"
  | "occurredOn"
  | "accrualOn"
  | "description"
  | "fromAccount"
  | "fromMember"
  | "toAccount"
  | "toMember"
  | "category"
>;

function side(
  account: { name: string } | null,
  member: { name: string } | null,
) {
  if (account) return `Conta: ${account.name}`;
  return member ? `Sócio: ${member.name}` : null;
}

export function CorrectionComparison({
  original,
  proposal,
}: {
  original: EntryDetails | null;
  proposal: ComparisonProposal;
}) {
  const rows = [
    [
      "Valor",
      original && `R$ ${formatCents(original.amountCents)}`,
      `R$ ${formatCents(proposal.amountCents)}`,
    ],
    [
      "Data do lançamento",
      original && formatDate(original.occurredOn),
      formatDate(proposal.occurredOn),
    ],
    [
      "Competência",
      original && formatDate(original.accrualOn),
      formatDate(proposal.accrualOn),
    ],
    [
      "Origem",
      original && side(original.fromAccount, original.fromMember),
      side(proposal.fromAccount, proposal.fromMember),
    ],
    [
      "Destino",
      original && side(original.toAccount, original.toMember),
      side(proposal.toAccount, proposal.toMember),
    ],
    ["Categoria", original?.category, proposal.category?.name],
    ["Descrição", original?.description, proposal.description],
  ];
  return (
    <table className="correction-comparison">
      <caption>Comparação da correção</caption>
      <thead>
        <tr>
          <th scope="col">Campo</th>
          <th scope="col">{original ? "Original" : "Original indisponível"}</th>
          <th scope="col">Proposta</th>
        </tr>
      </thead>
      <tbody>
        {rows
          .filter(([, before, after]) => before != null || after != null)
          .map(([label, before, after]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{before ?? "—"}</td>
              <td>{after ?? "—"}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}
