import { describe, expect, it } from "vitest";
import { inRange, isoDay, presetRange, rangeFor } from "./dateFilter";

const today = new Date(2026, 10, 30); // 30 Nov 2026, local time

describe("isoDay", () => {
  it("formats a local date as YYYY-MM-DD", () => {
    expect(isoDay(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("presetRange", () => {
  it("covers everything for all", () => {
    expect(presetRange("all", today)).toEqual({ from: null, to: null });
  });

  it("is a single day for today", () => {
    expect(presetRange("today", today)).toEqual({ from: "2026-11-30", to: "2026-11-30" });
  });

  it("reaches back a week, a month and a year", () => {
    expect(presetRange("week", today).from).toBe("2026-11-23");
    expect(presetRange("month", today).from).toBe("2026-10-30");
    expect(presetRange("year", today).from).toBe("2025-11-30");
  });

  it("clamps a month back to the end of a shorter month", () => {
    expect(presetRange("month", new Date(2026, 2, 31)).from).toBe("2026-02-28");
    expect(presetRange("year", new Date(2028, 1, 29)).from).toBe("2027-02-28");
  });
});

describe("rangeFor", () => {
  it("uses the typed bounds for custom, ignoring blanks", () => {
    expect(rangeFor("custom", { from: "2026-01-01", to: "" }, today)).toEqual({ from: "2026-01-01", to: null });
  });

  it("swaps custom bounds entered backwards", () => {
    expect(rangeFor("custom", { from: "2026-12-01", to: "2026-01-01" }, today)).toEqual({
      from: "2026-01-01",
      to: "2026-12-01",
    });
  });

  it("ignores custom bounds for presets", () => {
    expect(rangeFor("today", { from: "2020-01-01", to: "2020-01-02" }, today).from).toBe("2026-11-30");
  });
});

describe("inRange", () => {
  it("includes both bounds", () => {
    const range = { from: "2026-11-01", to: "2026-11-30" };
    expect(inRange("2026-11-01", range)).toBe(true);
    expect(inRange("2026-11-30", range)).toBe(true);
    expect(inRange("2026-10-31", range)).toBe(false);
    expect(inRange("2026-12-01", range)).toBe(false);
  });

  it("treats a missing bound as open", () => {
    expect(inRange("1999-01-01", { from: null, to: "2026-01-01" })).toBe(true);
    expect(inRange("2099-01-01", { from: "2026-01-01", to: null })).toBe(true);
  });
});
