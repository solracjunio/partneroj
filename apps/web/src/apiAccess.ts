import type { RoleChangeBody } from "@partneroj/contracts";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { call, json } from "./apiClient";

export interface InvitePreview {
  memberName: string;
  partnershipName: string;
}

export interface Me {
  memberId: string;
  partnershipId: string;
  name: string;
  role: "admin" | "partner" | "reader";
  /** Whether the member has a passkey: without one, the card asks. */
  hasPasskey: boolean;
  /** Only in the demo: passkey, install and notices are not offered. */
  demo?: true;
}

/** A member on the admin's "Membros" screen (GET /members). */
export interface MemberAccess {
  id: string;
  name: string;
  role: Me["role"];
  /** Phones that still get in. */
  sessions: number;
  /** Passkeys not revoked. */
  passkeys: number;
  /** The latest use among those phones; null without any. */
  lastUsedAt: string | null;
  /** When the pending invite stops working; null without one. */
  inviteExpiresAt: string | null;
}

/** How many of each "Revogar acesso" ended. */
export interface RevokedAccess {
  sessions: number;
  passkeys: number;
  invites: number;
}

export interface NewInvite {
  token: string;
  expiresAt: string;
}

/** Getting in (invites, passkeys) and who is a member. */
export const accessApi = {
  /** Only reads: opening the invite page uses nothing. */
  previewInvite: (token: string) =>
    call(`/invites/${encodeURIComponent(token)}`, {}, json<InvitePreview>),

  /** The tap on the button: uses the invite, the API sets the cookie. */
  acceptInvite: (token: string) =>
    call(
      `/auth/invites/${encodeURIComponent(token)}/accept`,
      { method: "POST" },
      () => Promise.resolve(undefined),
    ),

  me: () => call("/me", {}, json<Me>),

  /** Answers only in the demo; anywhere else it is a 404. */
  demo: () => call("/demo", {}, json<{ demo: true }>),

  /** "Entrar como visitante": the API sets the session cookie. */
  enterDemo: () =>
    call("/auth/demo/enter", { method: "POST" }, () =>
      Promise.resolve(undefined),
    ),

  /**
   * "Revogar acesso": the member's phones, passkeys and pending invite
   * stop working. 409 for one's own access.
   */
  revokeAccess: (memberId: string) =>
    call(
      `/members/${encodeURIComponent(memberId)}/access/revoke`,
      { method: "POST" },
      json<RevokedAccess>,
    ),

  /**
   * "Tornar administrador" and back: admins only. 409 when fewer than 2
   * admins would be left.
   */
  changeRole: (memberId: string, role: RoleChangeBody["role"]) =>
    call(
      `/members/${encodeURIComponent(memberId)}/role`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role } satisfies RoleChangeBody),
      },
      () => Promise.resolve(undefined),
    ),

  /** "Membros": admins only, 403 otherwise. */
  members: () => call("/members", {}, json<MemberAccess[]>),

  /**
   * "Gerar convite": a new link for the member, shown once; the member's
   * pending invite stops working.
   */
  inviteMember: (memberId: string) =>
    call(
      `/members/${encodeURIComponent(memberId)}/invites`,
      { method: "POST" },
      json<NewInvite>,
    ),

  /** What the phone needs to make a passkey, with a new challenge. */
  passkeyOptions: () =>
    call(
      "/auth/passkeys/register/options",
      { method: "POST" },
      json<PublicKeyCredentialCreationOptionsJSON>,
    ),

  /** The phone's answer; 409 when the API already has that passkey. */
  registerPasskey: (answer: RegistrationResponseJSON) =>
    call(
      "/auth/passkeys/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(answer),
      },
      () => Promise.resolve(undefined),
    ),

  /** What the phone needs to sign in with its passkey; no session. */
  passkeyLoginOptions: () =>
    call(
      "/auth/passkeys/login/options",
      { method: "POST" },
      json<PublicKeyCredentialRequestOptionsJSON>,
    ),

  /**
   * The phone's signed answer: the API sets the session cookie, as when
   * accepting an invite. 401 when it doesn't know the passkey.
   */
  passkeyLogin: (answer: AuthenticationResponseJSON) =>
    call(
      "/auth/passkeys/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(answer),
      },
      () => Promise.resolve(undefined),
    ),
};
