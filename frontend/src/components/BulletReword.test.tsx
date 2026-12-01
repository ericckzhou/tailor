import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TailoredBullet } from "../api/types";
import { mockApi } from "../test/mockApi";
import { MAX_SELECTED, RewordBar, RewordResults, useRewords, type RewordResult } from "./BulletReword";

const BULLET: TailoredBullet = {
  id: "b.1",
  variant_id: "v2",
  text: "Built a cache for reports.",
  wordings: [
    { id: "v1", text: "Made a cache." },
    { id: "v2", text: "Built a cache for reports." },
  ],
};
const GOOD = "Cut report time with a **FastAPI** cache.";
const BAD = "Led a Kubernetes migration.";
const IDS = ["b.1", "b.2", "b.3", "b.4", "b.5", "b.6", "b.7"];

function reply(id = "b.1") {
  return {
    body: {
      bullet_id: id,
      model: "m",
      suggestions: [
        { text: GOOD, ok: true, violations: [], error: null },
        { text: BAD, ok: false, violations: [{ kind: "scope" as const, value: "led", message: "implies the work was led" }], error: null },
      ],
    },
  };
}

describe("useRewords", () => {
  it("toggles, picks ranges, and stops at the limit", () => {
    const { result } = renderHook(() => useRewords("Must: FastAPI", IDS));
    act(() => result.current.toggle("b.2"));
    act(() => result.current.toggle("b.4", true));
    expect(result.current.selected).toEqual(["b.2", "b.3", "b.4"]);
    act(() => result.current.toggle("b.3"));
    expect(result.current.selected).toEqual(["b.2", "b.4"]);
    act(() => result.current.toggle("b.7", true));
    expect(result.current.selected).toHaveLength(MAX_SELECTED);
    expect(result.current.limitHit).toBe(true);
    act(() => result.current.clear());
    expect(result.current.selected).toEqual([]);
    expect(result.current.limitHit).toBe(false);
  });

  it("asks once per picked bullet from the wording on the page, and leaves out an empty ask", async () => {
    const calls = mockApi({ "POST /api/rewrite/suggest": (body) => reply((body as { bullet_id: string }).bullet_id) });
    const edited = { ...BULLET, id: "b.2", variant_id: "ai", text: "My own edit." };
    const { result } = renderHook(() => useRewords("Must: FastAPI", ["b.1", "b.2"]));
    act(() => result.current.toggle("b.1"));
    act(() => result.current.toggle("b.2"));
    await act(() => result.current.run([BULLET, edited]));
    expect(calls.map((c) => c.body)).toEqual([
      { bullet_id: "b.1", posting: "Must: FastAPI", count: 3, variant_id: "v2" },
      { bullet_id: "b.2", posting: "Must: FastAPI", count: 3 },
    ]);
    expect(result.current.selected).toEqual([]);
    expect(result.current.results["b.1"]).toMatchObject({ status: "done" });
    expect(result.current.results["b.2"]).toMatchObject({ status: "done" });
  });

  it("drops picks and results for bullets no longer shown", async () => {
    mockApi({ "POST /api/rewrite/suggest": reply() });
    const { result, rerender } = renderHook(({ order }) => useRewords("", order), { initialProps: { order: ["b.1", "b.2"] } });
    act(() => result.current.toggle("b.1"));
    await act(() => result.current.run([BULLET]));
    act(() => result.current.toggle("b.2"));
    rerender({ order: ["b.3"] });
    expect(result.current.selected).toEqual([]);
    expect(result.current.results).toEqual({});
  });
});

describe("RewordBar", () => {
  it("counts the picks, takes an ask, and rewords or clears", async () => {
    const handlers = { onInstruction: vi.fn(), onReword: vi.fn(), onClear: vi.fn() };
    render(<RewordBar count={2} limitHit instruction="" busy={false} {...handlers} />);
    expect(screen.getByRole("status")).toHaveTextContent(`2 selected · max ${MAX_SELECTED} at a time`);
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "How to reword (optional)" }), "x");
    expect(handlers.onInstruction).toHaveBeenCalledWith("x");
    await user.click(screen.getByRole("button", { name: "Reword" }));
    expect(handlers.onReword).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(handlers.onClear).toHaveBeenCalled();
  });
});

describe("RewordResults", () => {
  function setup(result: RewordResult) {
    const handlers = { onUse: vi.fn(), onSave: vi.fn(async () => {}), onClose: vi.fn() };
    render(<RewordResults bullet={BULLET} result={result} busy={false} {...handlers} />);
    return handlers;
  }

  it("uses and saves only fact-checked rewordings", async () => {
    const { onUse, onSave, onClose } = setup({ status: "done", suggestions: reply().body.suggestions });
    expect(screen.getByText("implies the work was led")).toBeInTheDocument();
    const user = userEvent.setup();
    const use = screen.getAllByRole("button", { name: "Use on this resume" });
    expect(use).toHaveLength(1);
    await user.click(use[0]!);
    expect(onUse).toHaveBeenCalledWith(GOOD);
    await user.click(screen.getByRole("button", { name: "Save to my wordings" }));
    expect(onSave).toHaveBeenCalledWith(GOOD);
    expect(await screen.findByText("Saved to wordings")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close rewordings" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("shows progress while asking", () => {
    setup({ status: "loading" });
    expect(screen.getByText(/Asking/)).toBeInTheDocument();
  });

  it("shows the server's error", () => {
    setup({ status: "error", error: "Claude Code failed: overloaded" });
    expect(screen.getByText(/overloaded/)).toBeInTheDocument();
  });
});
