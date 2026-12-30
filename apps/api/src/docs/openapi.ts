// The API's documentation (plan section 8), as OpenAPI 3.1, shown by
// Scalar at /api/docs. Each request body and query comes from the same
// @partneroj/contracts schema the route validates with, converted by Zod,
// so it can't drift from what the API accepts. The routes, their answers
// and their words are written here; docs.controller.test.ts fails when a
// route is served without being listed, or listed without being served.
// Responses are described in words: they are TypeScript types, which
// leave nothing at run time to convert.
import {
  AUDIT_PAGE_SIZE,
  auditQuery,
  feedQuery,
  markRead,
  pushSubscription,
} from "@partneroj/contracts";

import { SESSION_COOKIE } from "../auth/cookies.js";
import { accessRoutes } from "./openapi-access.js";
import { ballotRoutes } from "./openapi-ballots.js";
import { entryRoutes } from "./openapi-entries.js";
import {
  badBody,
  choiceRoutes,
  id,
  json,
  noStore,
  open,
  type OpenApiDocument,
  query,
  unauthorized,
  withOperationIds,
} from "./openapi-parts.js";
import { reportRoutes } from "./openapi-reports.js";
import { settlementRoutes } from "./openapi-settlements.js";

export type { OpenApiDocument } from "./openapi-parts.js";

/**
 * Scalar, from a CDN at an exact version, checked by its hash: the
 * browser refuses the script if the CDN ever serves another file.
 */
export const SCALAR_URL =
  "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.76.4/dist/browser/standalone.js";
export const SCALAR_INTEGRITY =
  "sha384-hwB9WroDTpZaI38gr+u9CXA6ksz5gUYgD2GxXazKl/agT1L2GWUiRFWGJYNiFu4Q";

export function openApiDocument(): OpenApiDocument {
  return {
    openapi: "3.1.0",
    info: {
      title: "Partneroj API",
      version: "1",
      // The repository's LICENSE.
      license: { name: "MIT", identifier: "MIT" },
      description:
        "The API of the Partneroj web app. Every route but a few needs the session cookie, which only the app sets: signing in is accepting an invite link. Amounts are cents as strings of digits (ADR 0005); entries are never changed, only reversed (ADR 0006).",
    },
    servers: [{ url: "/api" }],
    components: {
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: SESSION_COOKIE },
      },
    },
    security: [{ session: [] }],
    paths: withOperationIds({
      "/health": {
        get: {
          summary: "Is the API up",
          tags: ["Health"],
          ...open,
          responses: { "200": { description: '`{ "status": "ok" }`.' } },
        },
      },
      ...accessRoutes(),
      ...ballotRoutes(),
      ...settlementRoutes(),
      ...reportRoutes(),
      "/periods/{periodId}/close": {
        post: {
          summary: "Close an accrual period",
          description:
            "An admin closes an existing period of an ongoing project. Due ballots affecting the period are resolved first, even if another ballot still blocks closing. A correction affects the period if either the original or proposed accrual date falls within it.",
          tags: ["Periods"],
          parameters: [id("periodId", "An accrual period of the partnership.")],
          responses: {
            "204": { description: "Period closed." },
            ...unauthorized,
            "403": { description: "Not an admin." },
            "404": { description: "`period-not-found`." },
            "409": { description: "`ballot-open` or `period-closed`." },
          },
        },
      },
      "/projects/current": {
        get: {
          summary: "The project to record into",
          description: `The partnership's newest project and its category buttons (archived ones left out). ${noStore}`,
          tags: ["Entries"],
          responses: {
            "200": { description: "`project` (with its `kind`) and `categories`." },
            ...unauthorized,
            "404": { description: "`no_project`." },
          },
        },
      },
      "/projects/current/balances": {
        get: {
          summary: "Balances",
          description: `The current project's balances, for every member, readers included. ${noStore}`,
          tags: ["Balances"],
          responses: {
            "200": {
              description:
                "The result, each partner's balance and fair share, and each account's balance, in cents.",
            },
            ...unauthorized,
            "404": { description: "`no_project`." },
          },
        },
      },
      ...choiceRoutes("accounts", "accounts"),
      ...choiceRoutes("categories", "categories"),
      ...entryRoutes(),
      "/audit": {
        get: {
          summary: "The partnership's audit log",
          description: `For every member, readers included. Up to ${String(AUDIT_PAGE_SIZE)} records, newest first. ${noStore}`,
          tags: ["Audit"],
          parameters: query(auditQuery),
          responses: {
            "200": {
              description:
                "`items` and `next`, the `before` of the next page or null. Each item has an `id`, `action`, ISO `at`, `actor` (name or null), and `target` (kind and name or null). `before` and `after` contain only the details the action releases; `amountCents` is signed cents as text.",
            },
            "400": { description: "`before` is not a UUID." },
            ...unauthorized,
          },
        },
      },
      "/activities": {
        get: {
          summary: "The feed",
          description: `The partnership's activities, newest first, a page at a time. ${noStore}`,
          tags: ["Feed"],
          parameters: query(feedQuery),
          responses: {
            "200": {
              description:
                "`items` (each with `unread`) and `next`, the `before` of the next page or null.",
            },
            "400": { description: "`before` is not an id." },
            ...unauthorized,
          },
        },
      },
      "/activities/unread": {
        get: {
          summary: "How many are unread",
          description: noStore,
          tags: ["Feed"],
          responses: {
            "200": { description: "`count`." },
            ...unauthorized,
          },
        },
      },
      "/activities/read": {
        post: {
          summary: "Mark activities read",
          tags: ["Feed"],
          requestBody: json(markRead),
          responses: {
            "204": { description: "Marked." },
            ...badBody,
            ...unauthorized,
          },
        },
      },
      "/notifications/vapid-key": {
        get: {
          summary: "The push key",
          description: "The public key a phone subscribes to push with.",
          tags: ["Notifications"],
          responses: {
            "200": { description: "`publicKey`." },
            ...unauthorized,
            "503": { description: "`push_not_configured`." },
          },
        },
      },
      "/notifications/subscription": {
        put: {
          summary: "Turn notices on for this device",
          tags: ["Notifications"],
          requestBody: json(pushSubscription),
          responses: {
            "204": { description: "Saved." },
            ...badBody,
            ...unauthorized,
          },
        },
        delete: {
          summary: "Turn notices off for this device",
          tags: ["Notifications"],
          responses: {
            "204": { description: "Removed (or there was none)." },
            ...unauthorized,
          },
        },
      },
      "/openapi.json": {
        get: {
          summary: "This document",
          tags: ["Documentation"],
          ...open,
          responses: { "200": { description: "OpenAPI 3.1." } },
        },
      },
      "/docs": {
        get: {
          summary: "This page",
          tags: ["Documentation"],
          ...open,
          responses: { "200": { description: "HTML, shown by Scalar." } },
        },
      },
    }),
  };
}
