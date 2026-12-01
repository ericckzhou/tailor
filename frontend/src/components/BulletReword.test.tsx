import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TailoredBullet } from "../api/types";
import { mockApi } from "../test/mockApi";
import { BulletReword } from "./BulletReword";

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

function reply() {
  return {
    body: {
      bullet_id: "b.1",
      model: "m",
      suggestions: [
        { text: GOOD, ok: true, violations: [], error: null },
        { text: BAD, ok: false, violations: [{ kind: "scope", value: "led", message: "implies the work was led" }], error: null },
      ],
    },
  };
}

function setup(bullet = BULLET) {
  const handlers = { onUse: vi.fn(), onSave: vi.fn(async () => {}), onClose: vi.fn() };
  render(<BulletReword bullet={bullet} posting="Must: FastAPI" busy={false} {...handlers} />);
  return handlers;
}

describe("BulletReword", () => {
  it("rewords from the wording on the page with the user's ask, and uses only checked results", async () => {
    const calls = mockApi({ "POST /api/rewrite/suggest": reply() });
    const { onUse, onSave } = setup();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "How to reword (optional)" }), "shorter");
    await user.click(screen.getByRole("button", { name: "Reword" }));

    expect(await screen.findByText("implies the work was led")).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({
      bullet_id: "b.1",
      posting: "Must: FastAPI",
      count: 3,
      variant_id: "v2",
      instruction: "shorter",
    });
    const use = screen.getAllByRole("button", { name: "Use on this resume" });
    expect(use).toHaveLength(1);
    await user.click(use[0]!);
    expect(onUse).toHaveBeenCalledWith(GOOD);

    await user.click(screen.getByRole("button", { name: "Save to my wordings" }));
    expect(onSave).toHaveBeenCalledWith(GOOD);
    expect(await screen.findByText("Saved to wordings")).toBeInTheDocument();
  });

  it("starts from the first wording when the page shows a one-off edit, and leaves out an empty ask", async () => {
    const calls = mockApi({ "POST /api/rewrite/suggest": reply() });
    setup({ ...BULLET, variant_id: "ai", text: "My own edit." });
    await userEvent.setup().click(screen.getByRole("button", { name: "Reword" }));
    await screen.findByText("implies the work was led");
    expect(calls[0]?.body).toEqual({ bullet_id: "b.1", posting: "Must: FastAPI", count: 3 });
  });

  it("shows the server's error", async () => {
    mockApi({ "POST /api/rewrite/suggest": { status: 502, body: { detail: "Claude Code failed: overloaded" } } });
    setup();
    await userEvent.setup().click(screen.getByRole("button", { name: "Reword" }));
    expect(await screen.findByText(/overloaded/)).toBeInTheDocument();
  });
});
