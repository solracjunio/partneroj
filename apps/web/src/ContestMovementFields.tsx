import type { EntryDetails } from "@partneroj/contracts";

import { api } from "./api";
import {
  type ContestDraft,
  type ContestProblem,
  contestProblemText,
} from "./contest";
import { EntryFields } from "./EntryFields";
import { formatDate, localDate } from "./expenseDraft";
import { formatCents } from "./money";
import { emptyMovementDraft, type MovementDraft } from "./movementDraft";
import type { MovementOption } from "./movementOptions";
import { MovementSides } from "./MovementPage";
import type { MovementKind } from "./routes";

export type CorrectionDraft = ContestDraft & MovementDraft;
export type CorrectionOptions = {
  accounts: MovementOption[];
  categories: MovementOption[];
};

export function hasCategory(type: string) {
  return type === "expense" || type === "income" || type === "in-kind";
}

export async function loadCorrectionOptions(
  type: string,
): Promise<CorrectionOptions | null> {
  const [accounts, categories] = await Promise.all([
    type === "expense" || type === "in-kind" ? null : api.accounts(),
    hasCategory(type) ? api.categories() : null,
  ]);
  if (accounts?.ok === false || categories?.ok === false) return null;
  return {
    accounts:
      accounts?.value.filter(({ archivedAt }) => archivedAt === null) ?? [],
    categories:
      categories?.value.filter(({ archivedAt }) => archivedAt === null) ?? [],
  };
}

export function correctionDraftOf(entry: EntryDetails): CorrectionDraft {
  return {
    ...emptyMovementDraft(entry.occurredOn),
    amount: formatCents(entry.amountCents.replace(/^-/, "")),
    description: entry.description ?? "",
    categoryId: entry.categoryId,
    accountId: (entry.fromAccount ?? entry.toAccount)?.id ?? "",
    toAccountId: entry.toAccount?.id ?? "",
    memberId: (entry.fromMember ?? entry.toMember)?.id ?? "",
    destination: incomeDestination(entry),
  };
}

function incomeDestination({ toAccount, toMember }: EntryDetails) {
  if (toAccount) return "account";
  return toMember ? "pocket" : "";
}

export function retainAvailableChoices(
  draft: CorrectionDraft,
  entry: EntryDetails,
  options: CorrectionOptions,
): CorrectionDraft {
  const keep = (choices: MovementOption[], id: string) =>
    choices.some((choice) => choice.id === id) ? id : "";
  return {
    ...draft,
    accountId: keep(options.accounts, draft.accountId),
    toAccountId: keep(options.accounts, draft.toAccountId),
    memberId: keep(entry.contestParticipants, draft.memberId),
    categoryId:
      entry.type === "expense"
        ? keep(options.categories, draft.categoryId ?? "") || null
        : draft.categoryId,
  };
}

export function CorrectionContext({ entry }: { entry: EntryDetails }) {
  return (
    <p className="muted">
      Projeto: {entry.project.name}.{" "}
      {entry.accrualOn === entry.occurredOn
        ? "A competência acompanha a data do lançamento."
        : `Competência mantida: ${formatDate(entry.accrualOn)}.`}
    </p>
  );
}

export function ContestMovementFields({
  entry,
  kind,
  draft,
  options,
  has,
  onChange,
}: {
  entry: EntryDetails;
  kind: MovementKind;
  draft: CorrectionDraft;
  options: CorrectionOptions;
  has: (problem: ContestProblem) => boolean;
  onChange: (change: Partial<CorrectionDraft>) => void;
}) {
  const categoryUnavailable = Boolean(
    entry.categoryId &&
    !options.categories.some(({ id }) => id === entry.categoryId),
  );
  const selectedCategoryUnavailable =
    draft.categoryId !== null &&
    !options.categories.some(({ id }) => id === draft.categoryId);
  return (
    <fieldset>
      <legend>Como deveria ser</legend>
      <CorrectionContext entry={entry} />
      <EntryFields
        draft={draft}
        today={localDate(new Date())}
        onChange={onChange}
        problems={{
          amount: has("amount") ? contestProblemText.amount : undefined,
          occurredOn: has("date") ? contestProblemText.date : undefined,
          description: has("description")
            ? contestProblemText.description
            : undefined,
        }}
      >
        <MovementSides
          kind={kind}
          draft={draft}
          onChange={onChange}
          options={{
            project: entry.project,
            accounts: options.accounts,
            partners: entry.contestParticipants,
          }}
        />
        {has("sides") && (
          <p className="problem" role="alert">
            {contestProblemText.sides}
          </p>
        )}
        {hasCategory(kind) && (
          <div className="field">
            <label htmlFor="contest-movement-category">Categoria</label>
            {categoryUnavailable && (
              <p className="muted">
                A categoria original ({entry.category}) não está mais
                disponível. Escolha outra ou selecione Sem categoria.
              </p>
            )}
            <select
              id="contest-movement-category"
              value={draft.categoryId ?? ""}
              aria-invalid={has("category")}
              onChange={(event) =>
                onChange({ categoryId: event.target.value || null })
              }
            >
              {selectedCategoryUnavailable && (
                <option value={draft.categoryId ?? ""} disabled>
                  Categoria indisponível — escolha novamente
                </option>
              )}
              <option value="">Sem categoria</option>
              {options.categories.map(({ id, name }) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
            {has("category") && (
              <p className="problem">{contestProblemText.category}</p>
            )}
          </div>
        )}
      </EntryFields>
    </fieldset>
  );
}
