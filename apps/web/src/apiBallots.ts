import type {
  BallotDetails,
  BallotsResponse,
  CastVoteBody,
  MemberBallotCandidate,
  OpenedBallot,
  OpenEntryBallotBody,
  OpenMemberBallotBody,
} from "@partneroj/contracts";
import { call, json, readRefusal, request, type Result } from "./apiClient";

async function readOpenedBallot(
  response: Response,
): Promise<Result<OpenedBallot>> {
  if (!response.ok) return readRefusal(response);
  const ballot = await json<OpenedBallot | null>(response).catch(() => null);
  return typeof ballot?.id === "string"
    ? { ok: true, value: ballot }
    : { ok: false, failure: "error" };
}

/** Opening, listing and voting ballots. */
export const ballotsApi = {
  /** "Discordo deste lançamento": opens the ballot; 409 when it can't be. */
  openBallot: (entryId: string, body: OpenEntryBallotBody) =>
    request(
      `/entries/${encodeURIComponent(entryId)}/ballots`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      readOpenedBallot,
    ),

  memberBallotCandidates: () =>
    call("/members/ballot-candidates", {}, json<MemberBallotCandidate[]>),

  openMemberBallot: (memberId: string, body: OpenMemberBallotBody) =>
    call(
      `/members/${encodeURIComponent(memberId)}/ballots`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      json<OpenedBallot>,
    ),

  /** "Votações": a page of ballots, newest first; `before` is the cursor. */
  ballots: (query: { status?: "open" | "closed"; before?: string } = {}) => {
    const params = new URLSearchParams();
    if (query.status !== undefined) params.set("status", query.status);
    if (query.before !== undefined) params.set("before", query.before);
    const text = params.toString();
    return call(
      `/ballots${text === "" ? "" : `?${text}`}`,
      {},
      json<BallotsResponse>,
    );
  },

  /** One ballot with its electorate; reading it closes it if it is due. */
  ballot: (ballotId: string) =>
    call(`/ballots/${encodeURIComponent(ballotId)}`, {}, json<BallotDetails>),

  /** "Concordo" or "Não concordo": 204; 409 when closed or already voted. */
  castVote: (ballotId: string, body: CastVoteBody) =>
    call(
      `/ballots/${encodeURIComponent(ballotId)}/votes`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      () => Promise.resolve(undefined),
    ),
};
