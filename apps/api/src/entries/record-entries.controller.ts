import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  Inject,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import {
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
} from "@partneroj/contracts";
import {
  AccountEntryRefused,
  type AccountMovement,
  type Database,
  ExpenseRefused,
  type PgBoss,
  recordAccountEntry,
  recordExpense,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { ZodBody } from "../validation/zod-body.pipe.js";

type MovementBody = AccountMovement &
  Omit<NewAccountEntry, "accountId" | "memberId">;

/** The routes that record money: the pocket expense and the movements. */
@Controller("entries")
@UseGuards(SessionGuard)
export class RecordEntriesController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
  ) {}

  /**
   * "Fiz um gasto": an expense paid from the signed-in member's own
   * pocket. Who paid is the session, not a field of the body.
   *
   * With an Idempotency-Key, a save sent again returns the expense already
   * recorded (same answer, nothing written twice); the same key with a
   * different expense is 409.
   */
  @Post("expenses")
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
  @Post("contributions")
  contribute(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newAccountEntry)) body: NewAccountEntry,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "contribution", ...body }, key);
  }

  /** "Retirada": a partner takes money out of an account, if it is covered. */
  @Post("withdrawals")
  withdraw(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newAccountEntry)) body: NewAccountEntry,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "withdrawal", ...body }, key);
  }

  @Post("incomes")
  income(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newIncome)) body: NewIncome,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "income", ...body }, key);
  }

  @Post("in-kind-contributions")
  contributeInKind(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newInKindContribution)) body: NewInKindContribution,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "in-kind", ...body }, key);
  }

  @Post("transfers")
  transfer(
    @CurrentMember() member: SessionMember,
    @Body(new ZodBody(newTransfer)) body: NewTransfer,
    @Headers("idempotency-key") key: string | undefined,
  ): Promise<RecordedExpense> {
    return this.recordMovement(member, { type: "transfer", ...body }, key);
  }

  @Post("reimbursements")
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
}
