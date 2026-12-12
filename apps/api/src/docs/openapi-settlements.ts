import {
  id,
  noStore,
  type OpenApiDocument,
  unauthorized,
} from "./openapi-parts.js";

export function settlementRoutes(): OpenApiDocument["paths"] {
  return {
    "/projects/{projectId}/settlement/announce": {
      post: {
        summary: "Announce the construction's final settlement",
        description:
          "An admin starts the seven-day notice. No new entry ballots or manual money changes are allowed afterwards; existing votes and their effects are not blocked. Repeating the announcement does not restart the notice.",
        tags: ["Settlements"],
        parameters: [id("projectId", "A construction of the partnership.")],
        responses: {
          "204": { description: "Settlement announced." },
          ...unauthorized,
          "403": { description: "Not an admin." },
          "404": { description: "`project-not-found`." },
        },
      },
    },
    "/projects/{projectId}/settlement": {
      get: {
        summary: "Read the final settlement",
        description: `Any member can see the notice. Suggested payments are derived from the ledger once seven days have passed and all entry ballots are resolved. Due ballots are resolved if the worker has not done so. No payments are made. ${noStore}`,
        tags: ["Settlements"],
        parameters: [id("projectId", "A construction of the partnership.")],
        responses: {
          "200": {
            description:
              '`state` is `"not-announced"`, `"pending"` or `"ready"`. After announcement, `announcedAt` and `availableAt` are ISO timestamps. When ready, `transfers` lists `pix` or `withdrawal` suggestions with `from`, `to` and string `amountCents`.',
          },
          ...unauthorized,
          "404": { description: "`project-not-found`." },
        },
      },
    },
  };
}
