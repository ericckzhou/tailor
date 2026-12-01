import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/mockApi";
import { SettingsPage } from "./SettingsPage";

describe("SettingsPage", () => {
  it("starts with auto-reject off and turns it on with a number of days", async () => {
    const calls = mockApi({
      "GET /api/preferences": { body: { auto_reject_days: null } },
      "PUT /api/preferences": { body: { auto_reject_days: 21 } },
    });
    const user = userEvent.setup();
    render(<SettingsPage />);

    const toggle = await screen.findByRole("checkbox", { name: /mark applications rejected/i });
    expect(toggle).not.toBeChecked();
    expect(screen.getByRole("spinbutton", { name: "Days after applying" })).toBeDisabled();

    await user.click(toggle);
    const days = screen.getByRole("spinbutton", { name: "Days after applying" });
    await user.clear(days);
    await user.type(days, "21");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ auto_reject_days: 21 }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("shows the saved number of days", async () => {
    mockApi({ "GET /api/preferences": { body: { auto_reject_days: 45 } } });
    render(<SettingsPage />);
    expect(await screen.findByRole("checkbox", { name: /mark applications rejected/i })).toBeChecked();
    expect(screen.getByRole("spinbutton", { name: "Days after applying" })).toHaveValue(45);
  });

  it("turns it off", async () => {
    const calls = mockApi({
      "GET /api/preferences": { body: { auto_reject_days: 45 } },
      "PUT /api/preferences": { body: { auto_reject_days: null } },
    });
    const user = userEvent.setup();
    render(<SettingsPage />);
    await user.click(await screen.findByRole("checkbox", { name: /mark applications rejected/i }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ auto_reject_days: null }));
  });

  it("won't save a number of days out of range", async () => {
    const calls = mockApi({ "GET /api/preferences": { body: { auto_reject_days: 30 } } });
    const user = userEvent.setup();
    render(<SettingsPage />);
    const days = await screen.findByRole("spinbutton", { name: "Days after applying" });
    await user.clear(days);
    await user.type(days, "0");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText("Enter a whole number of days from 1 to 365.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });
});
