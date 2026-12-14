// Calls to the API, on the same origin under /api (Caddy in production,
// the Vite proxy in development). The session cookie is HttpOnly: this
// code never sees it, the browser sends it on its own.

/**
 * What a call can end in, besides success. "unusable" is the API's 404
 * for an invite (used, expired, replaced or unknown alike); "signed-out"
 * is its 401; "refused" is its 403 (a reader, or a member without a
 * weight) and 422 (a project or category that is gone); "unsupported"
 * is its 413 and 415 (a file too big, or one it can't read, like HEIC);
 * "conflict" is its 409 (an entry already undone, or itself an undo;
 * revoking one's own access; a role change that leaves fewer than 2
 * admins);
 * "busy" is its 429 (over the limit of the routes of getting in, which
 * passes in a minute); "offline" is no answer at all.
 */
export type Failure =
  | "unusable"
  | "signed-out"
  | "refused"
  | "unsupported"
  | "conflict"
  | "busy"
  | "offline"
  | "error";

export type Result<T> =
  { ok: true; value: T } | { ok: false; failure: Failure; reason?: string };

export async function call<T>(
  path: string,
  init: RequestInit = {},
  read: (response: Response) => Promise<T>,
): Promise<Result<T>> {
  return request(path, init, async (response) =>
    response.ok
      ? { ok: true, value: await read(response) }
      : failureOf(response.status),
  );
}

export async function request<T>(
  path: string,
  init: RequestInit,
  read: (response: Response) => Promise<Result<T>>,
): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    return { ok: false, failure: "offline" };
  }
  return read(response);
}

function failureOf(status: number): Extract<Result<never>, { ok: false }> {
  if (status === 404) return { ok: false, failure: "unusable" };
  if (status === 401) return { ok: false, failure: "signed-out" };
  if (status === 403 || status === 422) {
    return { ok: false, failure: "refused" };
  }
  if (status === 413 || status === 415) {
    return { ok: false, failure: "unsupported" };
  }
  if (status === 409) return { ok: false, failure: "conflict" };
  if (status === 429) return { ok: false, failure: "busy" };
  return { ok: false, failure: "error" };
}

export const json = <T>(response: Response) => response.json() as Promise<T>;

export async function readRefusal(
  response: Response,
): Promise<Extract<Result<never>, { ok: false }>> {
  const failure = failureOf(response.status);
  if (![403, 409, 422].includes(response.status)) return failure;
  const body = await json<{ message?: unknown } | null>(response).catch(
    () => null,
  );
  return typeof body?.message === "string"
    ? { ...failure, reason: body.message }
    : failure;
}
