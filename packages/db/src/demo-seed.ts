// The fictitious "Obra Exemplo" each demo visitor gets (docs/bloco-6.md).
// Everything goes through the functions the app itself uses, so the seed
// can't hold anything the rules would refuse.
import { createHash } from "node:crypto";
import type { PgBoss } from "pg-boss";
import { recordAccountEntry } from "./account-entries.js";
import { createChoice } from "./accounts-categories.js";
import { castVote } from "./ballot-votes.js";
import type { Database } from "./client.js";
import {
  DEMO_ELECTRICAL_RECEIPT,
  DEMO_MATERIALS_RECEIPT,
} from "./demo-receipts.js";
import { openEntryBallot } from "./entry-ballots.js";
import { recordExpense } from "./expenses.js";
import { createPartnership } from "./partnerships.js";
import { createProject } from "./projects.js";
import { addReceipt } from "./receipts.js";

export interface DemoSeedOptions {
  /** YYYY-MM-DD; every date of the seed is counted back from it. */
  today: string;
  /** The receipt files live where the API keeps them, not in the database. */
  saveReceipt: (storageKey: string, bytes: Uint8Array) => Promise<void>;
}

export interface DemoSeed {
  partnershipId: string;
  visitorMemberId: string;
  /** Open, with both admins' yes: the visitor's vote decides it. */
  ballotId: string;
}

export const DEMO_PARTNERSHIP_NAME = "Obra Exemplo";

const DAY_MS = 24 * 60 * 60 * 1000;

function daysBefore(today: string, days: number): string {
  const date = new Date(Date.parse(`${today}T00:00:00Z`) - days * DAY_MS);
  return date.toISOString().slice(0, 10);
}

/**
 * Creates one demo partnership. Each call makes a new one, so a visitor
 * sees nothing of another's. It is not one transaction: a failure midway
 * leaves a partial partnership that nobody enters and the daily reset
 * erases.
 */
export async function seedDemoPartnership(
  db: Database,
  boss: PgBoss,
  { today, saveReceipt }: DemoSeedOptions,
): Promise<DemoSeed> {
  const partnership = await createPartnership(db, {
    name: DEMO_PARTNERSHIP_NAME,
    members: [
      { name: "Ana (exemplo)", role: "admin" },
      { name: "Bruno (exemplo)", role: "admin" },
      { name: "Visitante", role: "partner" },
    ],
    // With a majority, the two seeded votes would already close the ballot.
    entryBallotRule: "unanimity",
    actorId: null,
  });
  const partnershipId = partnership.id;
  const [ana, bruno, visitor] = partnership.members.map((m) => ({
    memberId: m.id,
    partnershipId,
  }));

  const { id: projectId } = await createProject(db, {
    partnershipId,
    name: "Casa Exemplo",
    kind: "construction",
    startsOn: daysBefore(today, 120),
    weights: partnership.members.map((m) => ({ memberId: m.id, weight: 1 })),
    actorId: null,
  });

  const choice = async (kind: "account" | "category", name: string) =>
    (await createChoice(db, ana!, kind, name)).id;
  const bank = await choice("account", "Conta da obra");
  const cash = await choice("account", "Caixa em dinheiro");
  const material = await choice("category", "Material");
  const labor = await choice("category", "Mão de obra");
  const electrical = await choice("category", "Elétrica");
  const fees = await choice("category", "Taxas");

  // Money put in first: an account can't pay out more than it holds.
  for (const [actor, daysAgo] of [
    [ana!, 115],
    [bruno!, 114],
    [visitor!, 113],
  ] as const) {
    await recordAccountEntry(db, boss, actor, {
      type: "contribution",
      projectId,
      amount: 1_500_000n,
      occurredOn: daysBefore(today, daysAgo),
      memberId: actor.memberId,
      accountId: bank,
    });
  }

  const spend = (
    actor: { memberId: string; partnershipId: string },
    amount: bigint,
    categoryId: string,
    daysAgo: number,
    description: string,
  ) =>
    recordExpense(db, boss, actor, {
      projectId,
      amount,
      categoryId,
      occurredOn: daysBefore(today, daysAgo),
      description,
    });

  await spend(ana!, 186_000n, fees, 108, "Alvará e taxas da prefeitura");
  const cement = await spend(
    bruno!,
    218_000n,
    material,
    87,
    "Cimento, areia e brita",
  );
  await spend(visitor!, 320_000n, labor, 61, "Pedreiro, primeira etapa");
  const wiring = await spend(
    ana!,
    76_490n,
    electrical,
    33,
    "Cabos e disjuntores",
  );
  await spend(bruno!, 340_000n, labor, 20, "Pedreiro, segunda etapa");
  const contested = await spend(
    bruno!,
    42_000n,
    material,
    6,
    "Tinta comprada em duplicidade",
  );

  await recordAccountEntry(db, boss, ana!, {
    type: "in-kind",
    projectId,
    amount: 250_000n,
    occurredOn: daysBefore(today, 45),
    memberId: ana!.memberId,
    description: "Tijolos que já eram de Ana",
  });
  await recordAccountEntry(db, boss, ana!, {
    type: "transfer",
    projectId,
    amount: 200_000n,
    occurredOn: daysBefore(today, 30),
    fromAccountId: bank,
    toAccountId: cash,
  });
  await recordAccountEntry(db, boss, ana!, {
    type: "reimbursement",
    projectId,
    amount: 186_000n,
    occurredOn: daysBefore(today, 12),
    memberId: ana!.memberId,
    accountId: bank,
    description: "Reembolso das taxas",
  });

  for (const [entry, content] of [
    [cement, DEMO_MATERIALS_RECEIPT],
    [wiring, DEMO_ELECTRICAL_RECEIPT],
  ] as const) {
    const bytes = Buffer.from(content, "base64");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    // The same key the upload route builds (receipts.controller.ts).
    const storageKey = `receipts/${entry.id}/${sha256}.jpg`;
    await saveReceipt(storageKey, bytes);
    await addReceipt(db, {
      entryId: entry.id,
      partnershipId,
      uploadedBy: entry.authorId,
      storageKey,
      contentType: "image/jpeg",
      sizeBytes: bytes.length,
      sha256,
    });
  }

  const { ballotId } = await openEntryBallot(db, boss, ana!, {
    entryId: contested.id,
    reason: "Essa tinta já estava lançada. Vamos arquivar?",
    proposal: { kind: "archive" },
  });
  for (const admin of [ana!, bruno!]) {
    await castVote(db, boss, admin, { ballotId, vote: "yes" });
  }

  return { partnershipId, visitorMemberId: visitor!.memberId, ballotId };
}
