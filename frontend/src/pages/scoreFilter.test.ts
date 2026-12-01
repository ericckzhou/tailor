import { describe, expect, it } from "vitest";
import { inScoreBand } from "./scoreFilter";

describe("inScoreBand", () => {
  it("matches everything for any", () => {
    expect(inScoreBand(null, "any")).toBe(true);
    expect(inScoreBand(0.1, "any")).toBe(true);
  });

  it("buckets by the rounded percent shown in the table", () => {
    expect(inScoreBand(0.695, "high")).toBe(true);
    expect(inScoreBand(0.694, "mid")).toBe(true);
    expect(inScoreBand(0.5, "mid")).toBe(true);
    expect(inScoreBand(0.49, "low")).toBe(true);
    expect(inScoreBand(0.3, "low")).toBe(true);
    expect(inScoreBand(0.29, "poor")).toBe(true);
    expect(inScoreBand(0.29, "low")).toBe(false);
  });

  it("separates unscored applications", () => {
    expect(inScoreBand(null, "none")).toBe(true);
    expect(inScoreBand(null, "high")).toBe(false);
    expect(inScoreBand(0.8, "none")).toBe(false);
  });
});
