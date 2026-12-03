import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/mockApi";
import { PalCard } from "./PalCard";

const PREFS = { auto_reject_days: 30, prep_letters: false, pal_suggestions: false };

describe("PalCard", () => {
  it("is off by default and saves the switch with the other preferences unchanged", async () => {
    const calls = mockApi({
      "GET /api/preferences": { body: PREFS },
      "PUT /api/preferences": (body) => ({ body }),
    });
    render(<PalCard />);
    const box = await screen.findByRole("checkbox", { name: "Let pal suggest statuses" });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ ...PREFS, pal_suggestions: true });
  });

  it("treats preferences saved before the switch existed as off", async () => {
    mockApi({ "GET /api/preferences": { body: { auto_reject_days: null, prep_letters: true } } });
    render(<PalCard />);
    expect(await screen.findByRole("checkbox", { name: "Let pal suggest statuses" })).not.toBeChecked();
  });

  it("puts the switch back when saving fails", async () => {
    mockApi({
      "GET /api/preferences": { body: PREFS },
      "PUT /api/preferences": { status: 500, body: { detail: "disk full" } },
    });
    render(<PalCard />);
    const box = await screen.findByRole("checkbox", { name: "Let pal suggest statuses" });
    await userEvent.click(box);
    expect(await screen.findByText(/disk full/)).toBeInTheDocument();
    expect(box).not.toBeChecked();
  });
});
