import {
  ConflictException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import {
  type EntryDetails,
  type RecordedReversal,
  reverseEntryBody,
  type ReverseEntryBody,
} from "@partneroj/contracts";
import {
  closeDueBallotForEntry,
  type Database,
  findEntryDetails,
  type PgBoss,
  ReversalRefused,
  reverseEntry,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { isDemo } from "../demo/demo-config.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { mayAddReceipt } from "../receipts/rules.js";
import { isUuid } from "../validation/uuid.js";
import { ZodBody } from "../validation/zod-body.pipe.js";

/** One entry that exists: reading it and undoing it. */
@Controller("entries/:entryId")
@UseGuards(SessionGuard)
export class EntriesController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
  ) {}

  /**
   * The "Lançamento" screen: one entry of the member's partnership, for
   * everyone, readers included (plan section 2).
   */
  @Get()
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
      canAddReceipt:
        !isDemo(process.env) &&
        mayAddReceipt(member, { authorId: row.author.id }),
      canContest: row.canContest,
      contestParticipants: row.contestParticipants,
      ballotRule: row.ballotRule,
      openBallotId: row.openBallotId,
    };
  }

  /**
   * "Desfazer" (ADR 0006): only the author undoes their own entry, with a
   * reason. The entry stays; a reversal with the sign inverted cancels it.
   */
  @Post("reverse")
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
