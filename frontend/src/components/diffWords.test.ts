import { describe, expect, it } from "vitest";
import { changedShare, diffWords } from "./diffWords";

const kinds = (before: string, after: string) => diffWords(before, after).map((p) => `${p.kind}:${p.text}`);

describe("diffWords", () => {
  it("marks nothing when the words are the same, ignoring extra spaces", () => {
    expect(kinds("Built a  tool.", " Built a tool. ")).toEqual(["same:Built a tool."]);
  });

  it("puts removed words before the words that replace them", () => {
    expect(kinds("Built a data pipeline fast", "Built a Kafka pipeline fast")).toEqual([
      "same:Built a",
      "removed:data",
      "added:Kafka",
      "same:pipeline fast",
    ]);
  });

  it("finds additions and removals at either end", () => {
    expect(kinds("tests for the dashboard", "Added tests (TDD) for the dashboard")).toEqual([
      "added:Added",
      "same:tests",
      "added:(TDD)",
      "same:for the dashboard",
    ]);
    expect(kinds("Cut time by caching queries", "Cut time")).toEqual(["same:Cut time", "removed:by caching queries"]);
  });

  it("keeps bold and splits runs where it changes", () => {
    const parts = diffWords("Cut time by **35%** with a cache", "Cut time by **35%** with **Redis**");
    expect(parts).toEqual([
      { kind: "same", text: "Cut time by", bold: false },
      { kind: "same", text: "35%", bold: true },
      { kind: "same", text: "with", bold: false },
      { kind: "removed", text: "a cache", bold: false },
      { kind: "added", text: "Redis", bold: true },
    ]);
  });

  it("handles empty text", () => {
    expect(diffWords("", "")).toEqual([]);
    expect(kinds("", "New")).toEqual(["added:New"]);
  });
});

describe("changedShare", () => {
  it("is the share of words added or removed", () => {
    expect(changedShare(diffWords("a b c d", "a b c d"))).toBe(0);
    expect(changedShare(diffWords("a b c d", "a b c e"))).toBeCloseTo(2 / 8);
    expect(changedShare(diffWords("a b", "c d"))).toBe(1);
    expect(changedShare([])).toBe(0);
  });
});
