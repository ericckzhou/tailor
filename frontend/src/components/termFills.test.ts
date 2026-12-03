import { describe, expect, it } from "vitest";
import type { TermFill } from "../api/types";
import { bulletKey, canOwn, combineEdits, fillItems, ownCategory, ownKey, skillKey, tickFill, tweakOn } from "./termFills";

const tweak = (bullet_id: string, text: string, ok = true) => ({
  bullet_id,
  original: `old ${bullet_id}`,
  text,
  ok,
  violations: [],
  error: null,
});

const TDD: TermFill = {
  term: "TDD",
  required: true,
  supported: true,
  reason: "Jest tests",
  evidence: ["b.w1"],
  skill: { category_id: "skill.tools", category_label: "Tools", item: "TDD (Test-Driven Development)" },
  bullets: [tweak("b.w1", "Wrote Jest tests (TDD)."), tweak("b.w2", "bad", false)],
};
const EVALS: TermFill = {
  term: "LLM Evaluation",
  required: false,
  supported: true,
  reason: "eval harness",
  evidence: ["b.w1", "b.n2"],
  skill: { category_id: "skill.tools", category_label: "Tools", item: "LLM Evaluation" },
  bullets: [tweak("b.w1", "Wrote Jest tests and LLM evaluation."), tweak("b.n2", "Measured LLM evaluation.")],
};
const FILLS = [TDD, EVALS];
const BASE = { "skill.tools": ["Docker", "Git"] };

describe("tickFill", () => {
  it("ticks and unticks one proposal", () => {
    const on = tickFill(FILLS, new Set(), skillKey("TDD"), true);
    expect([...on]).toEqual([skillKey("TDD")]);
    expect([...tickFill(FILLS, on, skillKey("TDD"), false)]).toEqual([]);
  });

  it("keeps one tweak per bullet", () => {
    let ticked = tickFill(FILLS, new Set(), bulletKey("TDD", "b.w1"), true);
    ticked = tickFill(FILLS, ticked, bulletKey("LLM Evaluation", "b.n2"), true);
    ticked = tickFill(FILLS, ticked, bulletKey("LLM Evaluation", "b.w1"), true);
    expect([...ticked].sort()).toEqual([bulletKey("LLM Evaluation", "b.n2"), bulletKey("LLM Evaluation", "b.w1")].sort());
  });
});

describe("combineEdits", () => {
  it("is just the user's edits when nothing is ticked", () => {
    const edits = combineEdits(null, new Set(), BASE, { "b.x": "Mine." }, { "skill.lang": ["Go"] }, { "b.y": "v2" });
    expect(edits).toEqual({ rewordings: { "b.x": "Mine." }, skills: { "skill.lang": ["Go"] }, wordings: { "b.y": "v2" }, terms: {} });
  });

  it("adds ticked skill lines after the category's items and ticked tweaks as rewordings with their term", () => {
    const ticked = new Set([skillKey("TDD"), skillKey("LLM Evaluation"), bulletKey("TDD", "b.w1"), bulletKey("TDD", "b.w2")]);
    const edits = combineEdits(FILLS, ticked, BASE, {}, {});
    expect(edits.skills).toEqual({ "skill.tools": ["Docker", "Git", "TDD (Test-Driven Development)", "LLM Evaluation"] });
    // A tweak that failed the fact-check is never used.
    expect(edits.rewordings).toEqual({ "b.w1": "Wrote Jest tests (TDD)." });
    expect(edits.terms).toEqual({ "b.w1": ["TDD"] });
  });

  it("lets the user's own edits win over a ticked tweak, and adds skills to their edited list", () => {
    const ticked = new Set([skillKey("TDD"), bulletKey("TDD", "b.w1")]);
    const edits = combineEdits(FILLS, ticked, BASE, { "b.w1": "My words (TDD)." }, { "skill.tools": ["Git", "TDD (Test-Driven Development)"] });
    expect(edits.rewordings).toEqual({ "b.w1": "My words (TDD)." });
    expect(edits.terms).toEqual({ "b.w1": ["TDD"] });
    expect(edits.skills).toEqual({ "skill.tools": ["Git", "TDD (Test-Driven Development)"] });
  });
});

describe("fillItems and tweakOn", () => {
  it("lists the ticked skill lines per category and the ticked tweak per bullet", () => {
    const ticked = new Set([skillKey("LLM Evaluation"), bulletKey("LLM Evaluation", "b.n2")]);
    expect(fillItems(FILLS, ticked)).toEqual(new Map([["skill.tools", new Set(["LLM Evaluation"])]]));
    expect(tweakOn(FILLS, ticked, "b.n2")).toEqual({ term: "LLM Evaluation", tweak: EVALS.bullets[1] });
    expect(tweakOn(FILLS, ticked, "b.w1")).toBeNull();
    expect(tweakOn(null, ticked, "b.n2")).toBeNull();
  });
});

describe("terms the user adds on their own word", () => {
  const DSA: TermFill = {
    term: "Data Structures",
    required: true,
    supported: false,
    reason: "The AI gave no answer for this term.",
    evidence: [],
    skill: null,
    bullets: [],
  };
  const K8S: TermFill = { ...DSA, term: "Kubernetes", skill: { category_id: "skill.tools", category_label: "Tools", item: "Kubernetes (K8s)" } };

  it("is offered only where the AI proposed no skill line", () => {
    expect(canOwn(DSA)).toBe(true);
    expect(canOwn(K8S)).toBe(true);
    expect(canOwn(TDD)).toBe(false);
    expect(canOwn({ ...TDD, skill: null })).toBe(true);
  });

  it("lists the term under one category at a time", () => {
    const fills = [...FILLS, DSA];
    const first = tickFill(fills, new Set(), ownKey("Data Structures", "skill.lang"), true);
    const moved = tickFill(fills, first, ownKey("Data Structures", "skill.tools"), true);
    expect([...moved]).toEqual([ownKey("Data Structures", "skill.tools")]);
    expect(ownCategory(moved, "Data Structures")).toBe("skill.tools");
    expect(ownCategory(moved, "TDD")).toBeNull();
    expect(fillItems(fills, moved)).toEqual(new Map([["skill.tools", new Set(["Data Structures"])]]));
  });

  it("uses the suggested item and adds it after the category's skills", () => {
    const ticked = new Set([ownKey("Kubernetes", "skill.tools")]);
    expect(combineEdits([K8S], ticked, BASE, {}, {}).skills).toEqual({ "skill.tools": ["Docker", "Git", "Kubernetes (K8s)"] });
    // An unsupported term's suggested skill line is never added without the user's own tick.
    expect(combineEdits([K8S], new Set([skillKey("Kubernetes")]), BASE, {}, {}).skills).toEqual({});
  });
});
