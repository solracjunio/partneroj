import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import {
  BALLOTS_PAGE_SIZE,
  type BallotDetails,
  type BallotsQuery,
  ballotsQuery,
  type BallotsResponse,
  type BallotSummary,
  type CastVoteBody,
  castVoteBody,
  type OpenEntryBallotBody,
  openEntryBallotBody,
  type OpenedBallot,
  type ProposedEntry,
} from "@partneroj/contracts";
import {
  type BallotDetailsRow,
  type BallotSummaryRow,
  castVote,
  closeDueBallotForEntry,
  type Database,
  type EntryBallotProposal,
  type EntryBallotRefusal,
  EntryBallotRefused,
  findBallotDetails,
  listBallots,
  type NewProposedEntry,
  openEntryBallot,
  type PgBoss,
  type SessionMember,
  VoteRefused,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { JOB_QUEUE } from "../jobs/jobs.module.js";
import { isUuid } from "../validation/uuid.js";
import { ZodBody } from "../validation/zod-body.pipe.js";

function sideIds(side: { memberId: string } | { accountId: string }): {
  memberId: string | null;
  accountId: string | null;
} {
  return "memberId" in side
    ? { memberId: side.memberId, accountId: null }
    : { memberId: null, accountId: side.accountId };
}

function toProposedEntry(entry: ProposedEntry): NewProposedEntry {
  const trimmedDescription = entry.description?.trim() ?? "";
  const base = {
    type: entry.type,
    amount: BigInt(entry.amountCents),
    occurredOn: entry.occurredOn,
    accrualOn: entry.accrualOn ?? entry.occurredOn,
    description: trimmedDescription === "" ? null : trimmedDescription,
    fromMemberId: null as string | null,
    fromAccountId: null as string | null,
    toMemberId: null as string | null,
    toAccountId: null as string | null,
    categoryId: null as string | null,
  };
  switch (entry.type) {
    case "expense": {
      const from = sideIds(entry.from);
      return {
        ...base,
        fromMemberId: from.memberId,
        fromAccountId: from.accountId,
        categoryId: entry.categoryId,
      };
    }
    case "income": {
      const to = sideIds(entry.to);
      return {
        ...base,
        toMemberId: to.memberId,
        toAccountId: to.accountId,
        categoryId: entry.categoryId ?? null,
      };
    }
    case "in-kind":
      return {
        ...base,
        fromMemberId: entry.memberId,
        categoryId: entry.categoryId ?? null,
      };
    case "contribution":
      return {
        ...base,
        fromMemberId: entry.memberId,
        toAccountId: entry.accountId,
      };
    case "withdrawal":
    case "reimbursement":
      return {
        ...base,
        fromAccountId: entry.accountId,
        toMemberId: entry.memberId,
      };
    case "transfer":
      return {
        ...base,
        fromAccountId: entry.fromAccountId,
        toAccountId: entry.toAccountId,
      };
  }
}

function toProposal(
  body: OpenEntryBallotBody["proposal"],
): EntryBallotProposal {
  if (body.kind === "archive") return { kind: "archive" };
  return { kind: "correct", entry: toProposedEntry(body.entry) };
}

function toSummary(row: BallotSummaryRow): BallotSummary {
  return {
    id: row.id,
    kind: row.kind,
    entryId: row.entryId,
    entry:
      row.entry === null
        ? null
        : {
            id: row.entry.id,
            type: row.entry.type,
            amountCents: row.entry.amount.toString(),
            occurredOn: row.entry.occurredOn,
            category: row.entry.category,
            description: row.entry.description,
          },
    targetMember: row.targetMember,
    proposedRole: row.proposedRole,
    proposal: row.proposal,
    rule: row.rule,
    reason: row.reason,
    openedBy: row.openedBy,
    openedAt: row.openedAt.toISOString(),
    closesAt: row.closesAt.toISOString(),
    status: row.status,
    outcome: row.outcome,
    outcomeReason: row.outcomeReason,
    closedAt: row.closedAt === null ? null : row.closedAt.toISOString(),
    tally: row.tally,
    myVote: row.myVote,
    canVote: row.canVote,
  };
}

function toDetails(row: BallotDetailsRow): BallotDetails {
  return {
    ...toSummary(row),
    electorate: row.electorate.map((v) => ({
      member: v.member,
      vote: v.vote,
      at: v.at === null ? null : v.at.toISOString(),
    })),
    proposedEntry:
      row.proposedEntry === null
        ? null
        : {
            type: row.proposedEntry.type,
            amountCents: row.proposedEntry.amount.toString(),
            occurredOn: row.proposedEntry.occurredOn,
            accrualOn: row.proposedEntry.accrualOn,
            fromMember: row.proposedEntry.fromMember,
            fromAccount: row.proposedEntry.fromAccount,
            toMember: row.proposedEntry.toMember,
            toAccount: row.proposedEntry.toAccount,
            category: row.proposedEntry.category,
            description: row.proposedEntry.description,
          },
  };
}

const notFound = (r: string) => new NotFoundException(r);
const forbidden = (r: string) => new ForbiddenException(r);
const conflict = (r: string) => new ConflictException(r);
const unprocessable = (r: string) => new UnprocessableEntityException(r);

const OPEN_REFUSAL: Record<EntryBallotRefusal, (reason: string) => Error> = {
  "entry-not-found": notFound,
  "not-voter": forbidden,
  "ballot-open": conflict,
  "already-contested": conflict,
  "already-reversed": conflict,
  "reversal-of-reversal": conflict,
  "corrected-by-ballot": conflict,
  "account-archived": conflict,
  "period-closed": conflict,
  "settlement-announced": conflict,
  "reason-required": unprocessable,
  "account-overdrawn": unprocessable,
  "member-without-weight": unprocessable,
  "account-not-found": unprocessable,
  "category-not-found": unprocessable,
};

function mapOpenRefusal(error: EntryBallotRefused): Error {
  return OPEN_REFUSAL[error.reason](error.reason);
}

function mapVoteRefusal(error: VoteRefused): Error {
  switch (error.reason) {
    case "ballot-not-found":
      return new NotFoundException(error.reason);
    case "not-voter":
      return new ForbiddenException(error.reason);
    case "ballot-closed":
    case "already-voted":
      return new ConflictException(error.reason);
  }
}

@Controller()
@UseGuards(SessionGuard)
export class BallotsController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly boss: PgBoss,
  ) {}

  @Post("entries/:entryId/ballots")
  async openOnEntry(
    @CurrentMember() member: SessionMember,
    @Param("entryId") entryId: string,
    @Body(new ZodBody(openEntryBallotBody)) body: OpenEntryBallotBody,
  ): Promise<OpenedBallot> {
    if (!isUuid(entryId)) throw new NotFoundException("entry-not-found");
    // Close any expired ballot on this entry outside openEntryBallot's
    // transaction so a refused re-opening never rolls back its closing.
    await closeDueBallotForEntry(this.db, this.boss, {
      entryId,
      partnershipId: member.partnershipId,
    });
    try {
      const opened = await openEntryBallot(
        this.db,
        this.boss,
        { memberId: member.memberId, partnershipId: member.partnershipId },
        { entryId, reason: body.reason, proposal: toProposal(body.proposal) },
      );
      return { id: opened.ballotId, closesAt: opened.closesAt.toISOString() };
    } catch (error) {
      if (error instanceof EntryBallotRefused) throw mapOpenRefusal(error);
      throw error;
    }
  }

  @Get("ballots")
  @Header("Cache-Control", "no-store")
  async list(
    @CurrentMember() member: SessionMember,
    @Query(new ZodBody(ballotsQuery)) query: BallotsQuery,
  ): Promise<BallotsResponse> {
    const page = await listBallots(this.db, this.boss, {
      partnershipId: member.partnershipId,
      memberId: member.memberId,
      status: query.status,
      before: query.before,
      limit: BALLOTS_PAGE_SIZE,
    });
    return {
      items: page.rows.map(toSummary),
      next: page.next,
      canOpenMemberBallot: member.role !== "reader",
    };
  }

  @Get("ballots/:ballotId")
  @Header("Cache-Control", "no-store")
  async details(
    @CurrentMember() member: SessionMember,
    @Param("ballotId") ballotId: string,
  ): Promise<BallotDetails> {
    const row = isUuid(ballotId)
      ? await findBallotDetails(this.db, this.boss, {
          ballotId,
          partnershipId: member.partnershipId,
          memberId: member.memberId,
        })
      : null;
    if (row === null) throw new NotFoundException("ballot-not-found");
    return toDetails(row);
  }

  @Post("ballots/:ballotId/votes")
  @HttpCode(204)
  async vote(
    @CurrentMember() member: SessionMember,
    @Param("ballotId") ballotId: string,
    @Body(new ZodBody(castVoteBody)) body: CastVoteBody,
  ): Promise<void> {
    if (!isUuid(ballotId)) throw new NotFoundException("ballot-not-found");
    try {
      await castVote(
        this.db,
        this.boss,
        { memberId: member.memberId, partnershipId: member.partnershipId },
        { ballotId, vote: body.vote },
      );
    } catch (error) {
      if (error instanceof VoteRefused) throw mapVoteRefusal(error);
      throw error;
    }
  }
}
