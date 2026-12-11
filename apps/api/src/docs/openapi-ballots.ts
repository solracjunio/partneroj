// The ballot routes (ADR 0004, docs/bloco-4.md) for the API documentation:
// opening a contestation on an entry, listing, inspecting, and voting.
import {
  BALLOTS_PAGE_SIZE,
  ballotsQuery,
  castVoteBody,
  openEntryBallotBody,
} from "@partneroj/contracts";

import {
  badBody,
  id,
  json,
  noStore,
  type OpenApiDocument,
  query,
  unauthorized,
} from "./openapi-parts.js";

export function ballotRoutes(): OpenApiDocument["paths"] {
  return {
    "/entries/{entryId}/ballots": {
      post: {
        summary: "Open a ballot on an entry",
        description:
          "Contest an entry by proposing to archive it or replace it with a corrected entry (ADR 0004). Only voting members (admins and partners) can open one.",
        tags: ["Ballots"],
        parameters: [id("entryId", "An entry of the partnership.")],
        requestBody: json(openEntryBallotBody),
        responses: {
          "201": { description: "`id` and `closesAt` (ISO timestamp)." },
          ...badBody,
          ...unauthorized,
          "403": { description: "`not-voter`." },
          "404": { description: "`entry-not-found`." },
          "409": {
            description:
              "`ballot-open`, `already-contested`, `already-reversed`, `reversal-of-reversal`, `corrected-by-ballot`, `account-archived`, `period-closed`, or `settlement-announced`.",
          },
          "422": {
            description:
              "`reason-required`, `account-overdrawn`, `member-without-weight`, `account-not-found`, or `category-not-found`.",
          },
        },
      },
    },
    "/ballots": {
      get: {
        summary: "List ballots",
        description: `The partnership's ballots, newest first, up to ${String(BALLOTS_PAGE_SIZE)} per page, for every member including readers. Any open ballot past its deadline is closed before responding. ${noStore}`,
        tags: ["Ballots"],
        parameters: query(ballotsQuery),
        responses: {
          "200": {
            description:
              "`items` (each with `status`, `outcome`, `tally`, `myVote`, `canVote`, and entry summary) and `next`, the `before` cursor of the next page or null.",
          },
          "400": { description: "Invalid `status` or `before` query parameter." },
          ...unauthorized,
        },
      },
    },
    "/ballots/{ballotId}": {
      get: {
        summary: "One ballot",
        description: `Full details of a ballot, including its frozen electorate with each vote and the proposed entry when correcting. If open and past its deadline, it is closed before responding. ${noStore}`,
        tags: ["Ballots"],
        parameters: [id("ballotId", "A ballot of the partnership.")],
        responses: {
          "200": {
            description:
              "The ballot, its tally, frozen `electorate`, `proposedEntry` (if correcting), `myVote`, and `canVote`.",
          },
          ...unauthorized,
          "404": { description: "`ballot-not-found`." },
        },
      },
    },
    "/ballots/{ballotId}/votes": {
      post: {
        summary: "Cast a vote",
        description:
          "Record a `yes` or `no` vote on an open ballot as a member of its frozen electorate. If the vote decides the outcome, the ballot closes and applies in the same transaction.",
        tags: ["Ballots"],
        parameters: [id("ballotId", "A ballot of the partnership.")],
        requestBody: json(castVoteBody),
        responses: {
          "204": { description: "Vote recorded." },
          ...badBody,
          ...unauthorized,
          "403": { description: "`not-voter`." },
          "404": { description: "`ballot-not-found`." },
          "409": { description: "`ballot-closed` or `already-voted`." },
        },
      },
    },
  };
}
