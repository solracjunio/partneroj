import { describe, expect, it } from "vitest";

import css from "./styles.css?raw";

// Plan section 5, "high contrast": every text colour must reach 4.5:1 on
// the page, on the strongest point of each background light and on a
// translucent card over them.

type Rgba = [number, number, number, number];

const [light = "", dark = ""] = css
  .split("@media (prefers-color-scheme: dark)")
  .map((part) => {
    const root = part.slice(part.indexOf(":root"));
    return root.slice(0, root.indexOf("}"));
  });

function tokens(block: string): Map<string, Rgba> {
  const found = new Map<string, Rgba>();
  for (const [, name, value] of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    const hex = /^#([0-9a-f]{6})$/i.exec(value!.trim());
    const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(value!.trim());
    if (hex) {
      const n = parseInt(hex[1]!, 16);
      found.set(name!, [n >> 16, (n >> 8) & 255, n & 255, 1]);
    } else if (rgba) {
      found.set(name!, rgba.slice(1).map(Number) as Rgba);
    }
  }
  return found;
}

function over([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba {
  const mix = (top: number, bottom: number) => top * a + bottom * (1 - a);
  return [mix(r, R), mix(g, G), mix(b, B), 1];
}

function luminance([r, g, b]: Rgba): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

const lightTokens = tokens(light);
// The dark block only overrides what changes.
const darkTokens = new Map([...lightTokens, ...tokens(dark)]);

describe.each([
  ["light", lightTokens],
  ["dark", darkTokens],
])("%s theme", (_, theme) => {
  const colour = (name: string) => {
    const value = theme.get(name);
    if (!value) throw new Error(`missing --${name}`);
    return value;
  };
  const backdrops = () => {
    const page = colour("background");
    const lit = [1, 2, 3, 4].map((n) => over(colour(`glow-${n}`), page));
    return [page, ...lit].flatMap((behind) => [
      behind,
      over(colour("surface"), behind),
      over(colour("hover"), behind),
    ]);
  };

  it.each(["text", "muted", "accent", "problem", "ok"])(
    "keeps --%s readable everywhere",
    (name) => {
      for (const behind of backdrops()) {
        expect(contrast(colour(name), behind)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each([
    ["primary-text", "primary"],
    ["accent-text", "accent"],
    ["text", "surface-solid"],
    ["text", "notice"],
  ])("keeps --%s readable on --%s", (text, fill) => {
    expect(contrast(colour(text), colour(fill))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the field borders visible", () => {
    const page = colour("background");
    expect(contrast(colour("field-border"), page)).toBeGreaterThanOrEqual(3);
  });
});
