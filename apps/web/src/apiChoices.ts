import type { Choice, ChoiceChange } from "@partneroj/contracts";
import { json, readRefusal, request } from "./apiClient";

export type ChoiceKind = "account" | "category";

const choicePaths = {
  account: "/accounts",
  category: "/categories",
} as const;

/** A change to one list: a refusal comes back with the API's reason. */
const send = (path: string, method: "POST" | "PATCH", body: object) =>
  request<Choice>(
    path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    async (response) =>
      response.ok
        ? { ok: true, value: await json<Choice>(response) }
        : readRefusal(response),
  );

/** The "Contas e categorias" screen: the admin's lists and their changes. */
export const choicesApi = {
  /** Archived ones included, unlike accounts() and categories(). */
  allChoices: (kind: ChoiceKind) =>
    request<Choice[]>(
      `${choicePaths[kind]}?archived=include`,
      {},
      async (response) =>
        response.ok
          ? { ok: true, value: await json<Choice[]>(response) }
          : readRefusal(response),
    ),

  createChoice: (kind: ChoiceKind, name: string) =>
    send(choicePaths[kind], "POST", { name }),

  changeChoice: (kind: ChoiceKind, id: string, change: ChoiceChange) =>
    send(`${choicePaths[kind]}/${encodeURIComponent(id)}`, "PATCH", change),
};
