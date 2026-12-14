import type { ReactNode } from "react";

type BasicDraft = { amount: string; occurredOn: string; description: string };
type Problems = Partial<Record<keyof BasicDraft, string>>;

export function EntryFields({
  draft,
  today,
  onChange,
  problems = {},
  descriptionHint,
  dateLabel = "Data",
  descriptionOptional = "(se quiser)",
  children,
}: {
  draft: BasicDraft;
  today?: string;
  onChange: (fields: Partial<BasicDraft>) => void;
  problems?: Problems;
  descriptionHint?: string;
  dateLabel?: string;
  descriptionOptional?: string;
  children: ReactNode;
}) {
  return (
    <>
      <div className="field">
        <label htmlFor="amount">Valor (R$)</label>
        <input
          id="amount"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
          value={draft.amount}
          onChange={(event) => onChange({ amount: event.target.value })}
          aria-invalid={Boolean(problems.amount)}
          aria-describedby={problems.amount ? "amount-problem" : undefined}
        />
        {problems.amount && (
          <p id="amount-problem" className="problem">
            {problems.amount}
          </p>
        )}
      </div>
      {children}
      <div className="field">
        <label htmlFor="occurred-on">{dateLabel}</label>
        <input
          id="occurred-on"
          type="date"
          max={today}
          value={draft.occurredOn}
          onChange={(event) => onChange({ occurredOn: event.target.value })}
          aria-invalid={Boolean(problems.occurredOn)}
          aria-describedby={problems.occurredOn ? "date-problem" : undefined}
        />
        {problems.occurredOn && (
          <p id="date-problem" className="problem">
            {problems.occurredOn}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor="description">
          Descrição <span className="muted">{descriptionOptional}</span>
        </label>
        <input
          id="description"
          type="text"
          maxLength={200}
          placeholder={descriptionHint}
          value={draft.description}
          onChange={(event) => onChange({ description: event.target.value })}
          aria-invalid={Boolean(problems.description)}
          aria-describedby={
            problems.description ? "description-problem" : undefined
          }
        />
        {problems.description && (
          <p id="description-problem" className="problem">
            {problems.description}
          </p>
        )}
      </div>
    </>
  );
}
