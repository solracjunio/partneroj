// Whether this API is the portfolio demo (ADR 0010), where anyone gets in
// with one tap. So it is on only where the address says it is a demo.

type Environment = Record<string, string | undefined>;

/**
 * True with DEMO_MODE=true on demo.* or localhost, false without it.
 * Anything else throws and stops the API from starting: an open login
 * must never be turned on by mistake.
 */
export function isDemo(env: Environment): boolean {
  const mode = env["DEMO_MODE"];
  if (mode === undefined || mode === "") return false;
  const url = env["PUBLIC_URL"];
  const host = url === undefined ? "" : new URL(url).hostname;
  if (mode !== "true" || !(host.startsWith("demo.") || host === "localhost")) {
    throw new Error("DEMO_MODE is only 'true', on demo.* or localhost");
  }
  return true;
}
