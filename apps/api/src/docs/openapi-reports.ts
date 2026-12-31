import {
  noStore,
  type OpenApiDocument,
  unauthorized,
} from "./openapi-parts.js";

const report = (summary: string, description: string, body: string) => ({
  get: {
    summary,
    description: `${description} Every member reads it, readers included. ${noStore}`,
    tags: ["Reports"],
    responses: {
      "200": { description: body },
      ...unauthorized,
      "404": { description: "`no_project`." },
    },
  },
});

export function reportRoutes(): OpenApiDocument["paths"] {
  return {
    "/projects/current/reports/categories": report(
      "Expenses by category",
      "The current project's expenses by category; a reversal cancels in its own line.",
      "`categories` (the one without a category has null `categoryId` and `name`), `totalCents` and, apart from it, `inKindCents`.",
    ),
    "/projects/current/reports/monthly": report(
      "Monthly flow",
      "The current project's expenses, income and in-kind contributions by accrual month.",
      "`months`, newest first, each with `month` (YYYY-MM), `expenseCents`, `incomeCents` and `inKindCents`.",
    ),
    "/reports/usage": {
      get: {
        summary: "Usage of the app",
        description: `The whole partnership, over every project: what was reversed, and its reversal, are left out. Admins only. ${noStore}`,
        tags: ["Reports"],
        responses: {
          "200": {
            description:
              "`entryCount`, `expenseCents` (expenses only, without in-kind contributions) and `monthCount` (distinct accrual months).",
          },
          ...unauthorized,
          "403": { description: "Not an admin." },
        },
      },
    },
  };
}
