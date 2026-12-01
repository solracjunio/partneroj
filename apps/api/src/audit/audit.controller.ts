import {
  Controller,
  Get,
  Header,
  Inject,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  AUDIT_PAGE_SIZE,
  type AuditChange,
  type AuditItem,
  type AuditQuery,
  auditQuery,
  type AuditResponse,
} from "@partneroj/contracts";
import {
  type AuditRow,
  type AuditValues,
  type Database,
  listAudit,
  type SessionMember,
} from "@partneroj/db";

import { CurrentMember, SessionGuard } from "../auth/session.guard.js";
import { DATABASE } from "../database/database.module.js";
import { ZodBody } from "../validation/zod-body.pipe.js";

/** Keep the HTTP fields explicit even if the DB projection grows. */
function change(values: AuditValues): AuditChange {
  const { amount, description, name, role, reversalReason, entryBallotRule } =
    values;
  return {
    ...(amount === undefined ? {} : { amountCents: amount.toString() }),
    ...(description === undefined ? {} : { description }),
    ...(name === undefined ? {} : { name }),
    ...(role === undefined ? {} : { role }),
    ...(reversalReason === undefined ? {} : { reversalReason }),
    ...(entryBallotRule === undefined ? {} : { entryBallotRule }),
  };
}

function item(row: AuditRow): AuditItem {
  return {
    id: row.id,
    action: row.action,
    at: row.createdAt.toISOString(),
    actor: row.actor === null ? null : { name: row.actor.name },
    target:
      row.target === null
        ? null
        : { kind: row.target.kind, name: row.target.name },
    ...(row.before === undefined ? {} : { before: change(row.before) }),
    ...(row.after === undefined ? {} : { after: change(row.after) }),
  };
}

@Controller()
@UseGuards(SessionGuard)
export class AuditController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get("audit")
  @Header("Cache-Control", "no-store")
  async list(
    @CurrentMember() member: SessionMember,
    @Query(new ZodBody(auditQuery)) query: AuditQuery,
  ): Promise<AuditResponse> {
    const { rows, next } = await listAudit(this.db, {
      partnershipId: member.partnershipId,
      before: query.before,
      limit: AUDIT_PAGE_SIZE,
    });
    return { items: rows.map(item), next };
  }
}
