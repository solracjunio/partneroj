import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import {
  type CurrentProject,
  type EntryDetails,
  idempotencyKey,
  newExpense,
  type NewAccountEntry,
  newAccountEntry,
  type NewExpense,
  newIncome,
  type NewIncome,
  newInKindContribution,
  type NewInKindContribution,
  newReimbursement,
  newTransfer,
  type NewTransfer,
  type RecordedExpense,
  type RecordedReversal,
  reverseEntryBody,
  type ReverseEntryBody,
} from "@partneroj/contracts";
import {
  AccountEntryRefused,
  type AccountMovement,
  closeDueBallotForEntry,
  currentProject,
  type Database,
  findEntryDetails,
  ExpenseRefused,
  type PgBoss,
  recordAccountEntry,
  recordExpense,
  ReversalRefused,
  reverseEntry,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { mayAddReceipt } from "../receipts/rules.js";
import { isUuid } from "../validation/uuid.js";
import { ZodBody } from "../validation/zod-body.pipe.js";

type MovementBody = AccountMovement &
  Omit<NewAccountEntry, "accountId" | "memberId">;

@Controller()
@UseGuards(SessionGuard)
export class EntriesController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
  ) {}

  /** The project to record into and the "O que foi" buttons. */
  @Get("projects/current")
  @Header("Cache-Control", "no-store")
  async current(
    @CurrentMember() member: SessionMember,
  ): Promise<CurrentProject> {
    const current = await currentProject(this.db, member.partnershipId);
    if (current === null) throw new NotFoundException("no_project");
    return current;
  }

  /**
   * The "Lançamento" screen: one entry of the member's partnership, for
   * everyone, readers included (plan section 2).
   */
  @Get("entries/:entryId")
  @Header("Cache-Control", "no-store")
  async details(
    @CurrentMember() member: SessionMember,
    @Param("entryId") entryId: string,
  ): Promise<EntryDetails> {
    // A ballot past its deadline is closed first, so the screen never offers
    // "Discordo" or a link to a vote that already ended.
    if (isUuid(entryId)) {
      await closeDueBallotForEntry(this.db, this.boss, {
        entryId,
        partnershipId: member.partnershipId,
      });
    }
    const row = isUuid(entryId)
      ? await findEntryDetails(this.db, {
          entryId,
          partnershipId: member.partnershipId,
          memberId: member.memberId,
        })
      : null;
    if (row === null) throw new NotFoundException("entry-not-found");
    return {
      id: row.id,
      project: row.project,
      type: row.type,
      amountCents: row.amount.toString(),
      occurredOn: row.occurredOn,
      accrualOn: row.accrualOn,
      category: row.category,
      categoryId: row.categoryId,
      description: row.description,
      fromMember: row.fromMember,
      fromAccount: row.fromAccount,
      toMember: row.toMember,
      toAccount: row.toAccount,
      paidBy: row.paidBy,
      author: row.author,
      recordedAt: row.createdAt.toISOString(),
      receipts: row.receipts,
      status: row.reversal === null ? "confirmed" : "reversed",
      reversal:
        row.reversal === null
          ? null
          : {
              id: row.reversal.id,
              reason: row.reversal.reason,
              at: row.reversal.createdAt.toISOString(),
              by: row.reversal.by,
            },
      reversalOf: row.reversalOf,
      canReverse: row.canReverse,
      canAddReceipt: mayAddReceipt(member, { authorId: row.author.id }),
      canContest: row.canContest,
      contestParticipants: row.contestParticipants,
      ballotRule: row.ballotRule,
      openBallotId: row.openBallotId,
    };
  }

  /**
   * "Fiz um gasto": an expense paid from the signed-in member's own
   * pocket. Who paid is the session, not a field of the body.
   *
   * With an Idempotency-Key, a save sent again returns the expense already
   * recorded (same answer, nothing written twice); the same key with a
   * different expense is 409.
   */
  @Post("entries/expenses")
  async recordExpense(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newExpense)) body: NewExpense,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    // Plan section 2: a reader only follows.
    if (member.role === "reader") throw new ForbiddenException();
    if (key !== undefined && !idempotencyKey.safeParse(key).success) {
      throw new BadRequestException("invalid_idempotency_key");
    }
    try {
      const row = await recordExpense(
        this.db,
        this.boss,
        { memberId: member.memberId, partnershipId: member.partnershipId },
        {
          projectId: body.projectId,
          amount: BigInt(body.amountCents),
          categoryId: body.categoryId,
          occurredOn: body.occurredOn,
          description: body.description,
          idempotencyKey: key,
        },
      );
      return {
        id: row.id,
        amountCents: row.amount.toString(),
        occurredOn: row.occurredOn,
      };
    } catch (error) {
      if (!(error instanceof ExpenseRefused)) throw error;
      // A project or category of another partnership looks the same as
      // one that doesn't exist: 422, the body points at nothing usable.
      if (error.reason === "payer-without-weight") {
        throw new ForbiddenException(error.reason);
      }
      if (
        error.reason === "key-reused" ||
        error.reason === "period-closed" ||
        error.reason === "settlement-announced"
      ) {
        throw new ConflictException(error.reason);
      }
      throw new UnprocessableEntityException(error.reason);
    }
  }

  /**
   * "Aporte": a partner puts money into a partnership account. The author
   * is the session; the partner is in the body and may be someone else.
   */
  @Post("entries/contributions")
  contribute(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newAccountEntry)) body: NewAccountEntry,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "contribution", ...body }, key);
  }

  /** "Retirada": a partner takes money out of an account, if it is covered. */
  @Post("entries/withdrawals")
  withdraw(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newAccountEntry)) body: NewAccountEntry,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "withdrawal", ...body }, key);
  }

  @Post("entries/incomes")
  income(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newIncome)) body: NewIncome,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "income", ...body }, key);
  }

  @Post("entries/in-kind-contributions")
  contributeInKind(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newInKindContribution)) body: NewInKindContribution,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "in-kind", ...body }, key);
  }

  @Post("entries/transfers")
  transfer(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newTransfer)) body: NewTransfer,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "transfer", ...body }, key);
  }

  @Post("entries/reimbursements")
  reimburse(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newReimbursement)) body: NewAccountEntry,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "reimbursement", ...body }, key);
  }

  private async recordMovement(
    member: SessionMember,
    body: MovementBody,
    key: string | undefined,
  ): Promise<RecordedExpense> {
    // Plan section 2: a reader only follows.
    if (member.role === "reader") throw new ForbiddenException();
    if (key !== undefined && !idempotencyKey.safeParse(key).success) {
      throw new BadRequestException("invalid_idempotency_key");
    }
    try {
      const { amountCents, ...movement } = body;
      const row = await recordAccountEntry(
        this.db,
        this.boss,
        { memberId: member.memberId, partnershipId: member.partnershipId },
        {
          ...movement,
          amount: BigInt(amountCents),
          idempotencyKey: key,
        },
      );
      return {
        id: row.id,
        amountCents: row.amount.toString(),
        occurredOn: row.occurredOn,
      };
    } catch (error) {
      if (!(error instanceof AccountEntryRefused)) throw error;
      if (
        error.reason === "key-reused" ||
        error.reason === "period-closed" ||
        error.reason === "settlement-announced"
      ) {
        throw new ConflictException(error.reason);
      }
      // Another partnership's project, account or member looks the same as
      // one that doesn't exist; so does a partner with no weight.
      throw new UnprocessableEntityException(error.reason);
    }
  }

  /**
   * "Desfazer" (ADR 0006): only the author undoes their own entry, with a
   * reason. The entry stays; a reversal with the sign inverted cancels it.
   */
  @Post("entries/:entryId/reverse")
  async reverse(
    @CurrentMember() member: SessionMember,
    @Param("entryId") entryId: string,
    @Body(new ZodBody(reverseEntryBody)) body: ReverseEntryBody,
  ): Promise<RecordedReversal> {
    if (!isUuid(entryId)) throw new NotFoundException("entry-not-found");
    try {
      const row = await reverseEntry(
        this.db,
        this.boss,
        { memberId: member.memberId, partnershipId: member.partnershipId },
        { entryId, reason: body.reason },
      );
      return {
        id: row.id,
        reversalOf: row.reversalOf!,
        amountCents: row.amount.toString(),
      };
    } catch (error) {
      if (!(error instanceof ReversalRefused)) throw error;
      switch (error.reason) {
        // Another partnership's entry looks the same as a missing one.
        case "entry-not-found":
          throw new NotFoundException(error.reason);
        case "not-author":
          throw new ForbiddenException(error.reason);
        // The entry's state forbids it: already undone, itself an undo, or
        // the correction a ballot made; or one of its accounts is archived,
        // and an admin restores it first.
        case "already-reversed":
        case "reversal-of-reversal":
        case "corrected-by-ballot":
        case "account-archived":
        case "period-closed":
        case "settlement-announced":
          throw new ConflictException(error.reason);
        case "reason-required":
        case "account-overdrawn":
          throw new UnprocessableEntityException(error.reason);
      }
    }
  }
}
