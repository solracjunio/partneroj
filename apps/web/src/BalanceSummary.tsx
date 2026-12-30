import type { ProjectBalances } from "@partneroj/contracts";

import {
  balanceHint,
  comparisonFor,
  nothingPutIn,
  partnerOf,
  signedReais,
} from "./balances";
import { formatCents } from "./money";

/**
 * "Você já colocou" (plan section 5), compared with the average or one's
 * part by weight, and the balance in plain words. A reader has no weight:
 * only the way to everyone's balances.
 */
export function BalanceSummary({
  balances,
  memberId,
}: {
  balances: ProjectBalances;
  memberId: string;
}) {
  const mine = partnerOf(balances, memberId);
  const link = (
    <p>
      <a className="entry-link" href="/saldos">
        {mine === undefined ? "Ver os saldos ▸" : "Ver os saldos de todos ▸"}
      </a>
    </p>
  );
  if (mine === undefined) return <div className="summary">{link}</div>;
  if (nothingPutIn(balances)) {
    return (
      <div className="summary">
        <p>Ninguém colocou nada ainda.</p>
        {link}
      </div>
    );
  }
  const comparison = comparisonFor(balances, mine);
  return (
    <div className="summary">
      <p className="summary-label">Você já colocou</p>
      <p className="summary-amount">R$ {formatCents(mine.contributedCents)}</p>
      <p className="summary-label">
        {comparison.label}: R$ {formatCents(comparison.cents)}
      </p>
      <p
        className={BigInt(mine.balanceCents) > 0n ? "balance ahead" : "balance"}
      >
        Seu saldo: {signedReais(mine.balanceCents)}
      </p>
      <p>{balanceHint(mine.balanceCents)}</p>
      {link}
    </div>
  );
}
