import type { ServerResponse } from "node:http";

import {
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import {
  acceptInvite,
  activeCredentials,
  type Database,
  type InvitePreview,
  inviteMember,
  listMemberAccess,
  type MemberAccess,
  previewInvite,
  revokeAccess,
  type RevokedAccess,
  type SessionMember,
} from "@partneroj/db";

import { DATABASE } from "../database/database.module.js";
import { isDemo } from "../demo/demo-config.js";
import { isUuid } from "../validation/uuid.js";
import { isToken, sessionCookie } from "./cookies.js";
import { describeDevice } from "./device.js";
import { CurrentMember, SessionGuard } from "./session.guard.js";

/** Who is signed in, for the app's first screen. */
export interface Me {
  memberId: string;
  partnershipId: string;
  name: string;
  role: SessionMember["role"];
  /** Whether "Proteja sua conta com a digital" is done (plan section 6). */
  hasPasskey: boolean;
  /** Only in the demo: the app hides what the demo turns off. */
  demo?: true;
}

/**
 * The invite (plan section 6). An invite that can't be used answers 404
 * whatever the reason (unknown, used, revoked or expired): the page shows
 * the same "ask for a new invite" for all of them. No session, so each
 * route has a limit per address (throttle.ts).
 */
@Controller()
@UseGuards(ThrottlerGuard)
export class InvitesController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The invite page's "Olá, Maria". Opening the link uses nothing. */
  @Get("invites/:token")
  @Header("Cache-Control", "no-store")
  async preview(@Param("token") token: string): Promise<InvitePreview> {
    const preview = isToken(token) ? await previewInvite(this.db, token) : null;
    if (preview === null) throw new NotFoundException("invite_not_usable");
    return preview;
  }

  /** The tap on the button: uses the invite and sets the session cookie. */
  @Post("auth/invites/:token/accept")
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  async accept(
    @Param("token") token: string,
    @Headers("user-agent") userAgent: string | undefined,
    @Res({ passthrough: true }) response: ServerResponse,
  ): Promise<void> {
    const accepted = isToken(token)
      ? await acceptInvite(this.db, token, describeDevice(userAgent))
      : null;
    if (accepted === null) throw new NotFoundException("invite_not_usable");
    response.setHeader("Set-Cookie", sessionCookie(accepted.sessionToken));
  }
}

@Controller()
@UseGuards(SessionGuard)
export class SessionsController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get("me")
  @Header("Cache-Control", "no-store")
  async me(@CurrentMember() member: SessionMember): Promise<Me> {
    const passkeys = await activeCredentials(this.db, member.memberId);
    return {
      memberId: member.memberId,
      partnershipId: member.partnershipId,
      name: member.name,
      role: member.role,
      hasPasskey: passkeys.length > 0,
      ...(isDemo(process.env) && { demo: true as const }),
    };
  }

  /** The "Membros" screen (plan section 5, "Administração"): admins only. */
  @Get("members")
  @Header("Cache-Control", "no-store")
  async members(
    @CurrentMember() actor: SessionMember,
  ): Promise<MemberAccess[]> {
    if (actor.role !== "admin") throw new ForbiddenException();
    return listMemberAccess(this.db, actor.partnershipId);
  }

  /**
   * A new invite link for a member (plan section 6): admins only. The
   * token is shown once; the app builds the link from it. Any pending
   * invite of the member stops working.
   */
  @Post("members/:memberId/invites")
  @Header("Cache-Control", "no-store")
  async invite(
    @CurrentMember() actor: SessionMember,
    @Param("memberId") memberId: string,
  ): Promise<{ token: string; expiresAt: Date }> {
    if (actor.role !== "admin") throw new ForbiddenException();
    const invite = isUuid(memberId)
      ? await inviteMember(this.db, {
          actorId: actor.memberId,
          partnershipId: actor.partnershipId,
          memberId,
        })
      : null;
    if (invite === null) throw new NotFoundException();
    return invite;
  }

  /**
   * After a lost phone (plan section 2): admins only. Ends the member's
   * sessions, passkeys and pending invite together; coming back takes a
   * new invite. An admin's own access is revoked by another admin.
   */
  @Post("members/:memberId/access/revoke")
  @HttpCode(200)
  async revoke(
    @CurrentMember() actor: SessionMember,
    @Param("memberId") memberId: string,
  ): Promise<RevokedAccess> {
    if (actor.role !== "admin") throw new ForbiddenException();
    const revoked = isUuid(memberId)
      ? await revokeAccess(this.db, {
          actorId: actor.memberId,
          partnershipId: actor.partnershipId,
          memberId,
        })
      : null;
    if (revoked === null) throw new NotFoundException();
    if (revoked === "own-access") {
      throw new ConflictException("cannot_revoke_self");
    }
    return revoked;
  }
}
