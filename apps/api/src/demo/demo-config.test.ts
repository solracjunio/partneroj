import { describe, expect, it } from "vitest";

import { isDemo } from "./demo-config.js";

describe("isDemo", () => {
  it("is off without DEMO_MODE, whatever the address", () => {
    expect(isDemo({ PUBLIC_URL: "https://partneroj.com.br" })).toBe(false);
    expect(isDemo({ DEMO_MODE: "" })).toBe(false);
  });

  it.each(["https://demo.partneroj.com.br", "http://localhost:5173"])(
    "is on at %s",
    (PUBLIC_URL) => {
      expect(isDemo({ DEMO_MODE: "true", PUBLIC_URL })).toBe(true);
    },
  );

  it.each([
    "https://partneroj.com.br",
    "https://www.partneroj.com.br",
    "https://demonstration.example",
    undefined,
  ])("refuses to start at %s", (PUBLIC_URL) => {
    expect(() => isDemo({ DEMO_MODE: "true", PUBLIC_URL })).toThrow(
      "DEMO_MODE",
    );
  });

  it("refuses a value that is not true, so a typo never passes", () => {
    expect(() =>
      isDemo({ DEMO_MODE: "1", PUBLIC_URL: "http://localhost" }),
    ).toThrow("DEMO_MODE");
  });
});
