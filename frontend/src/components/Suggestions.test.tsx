import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import { Suggestions } from "./Suggestions";

const GOOD = "Built a **FastAPI** cache, cutting time by 35%.";
const BAD = "Led a Kubernetes migration.";

function reply(suggestions: unknown[]) {
  return { body: { bullet_id: "b.1", model: "m", suggestions } };
}

describe("Suggestions", () => {
  it("only lets fact-checked suggestions be added", async () => {
    const calls = mockApi({
      "POST /api/rewrite/suggest": reply([
        { text: GOOD, ok: true, violations: [], error: null },
        {
          text: BAD,
          ok: false,
          violations: [{ kind: "scope", value: "led", message: "implies the work was led" }],
          error: null,
        },
      ]),
    });
    const onAdd = vi.fn(async () => {});
    const user = userEvent.setup();
    render(<Suggestions bulletId="b.1" posting="Must: FastAPI" aiAvailable onAdd={onAdd} />);
    await user.click(screen.getByRole("button", { name: "Suggest wordings" }));

    expect(await screen.findByText("implies the work was led")).toBeInTheDocument();
    const addButtons = screen.getAllByRole("button", { name: "Add" });
    expect(addButtons).toHaveLength(1);
    await user.click(addButtons[0]!);
    expect(onAdd).toHaveBeenCalledWith(GOOD);
    expect(await screen.findByText("Added")).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({ bullet_id: "b.1", posting: "Must: FastAPI", count: 3 });
  });

  it("shows service errors and empty results", async () => {
    mockApi({ "POST /api/rewrite/suggest": { status: 502, body: { detail: "the AI service request failed" } } });
    const user = userEvent.setup();
    render(<Suggestions bulletId="b.1" posting={null} aiAvailable onAdd={async () => {}} />);
    await user.click(screen.getByRole("button", { name: "Suggest wordings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("the AI service request failed");

    mockApi({ "POST /api/rewrite/suggest": reply([]) });
    await user.click(screen.getByRole("button", { name: "Suggest wordings" }));
    expect(await screen.findByText("No new wordings were suggested.")).toBeInTheDocument();
  });

  it("shows why adding failed", async () => {
    mockApi({ "POST /api/rewrite/suggest": reply([{ text: GOOD, ok: true, violations: [], error: null }]) });
    const user = userEvent.setup();
    render(
      <Suggestions bulletId="b.1" posting={null} aiAvailable onAdd={async () => Promise.reject(new Error("refused"))} />,
    );
    await user.click(screen.getByRole("button", { name: "Suggest wordings" }));
    await user.click(await screen.findByRole("button", { name: "Add" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("refused");
  });
});
