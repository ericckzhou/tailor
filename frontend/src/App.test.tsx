import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App, tabFromHash } from "./App";
import { mockApi } from "./test/mockApi";

const claudeStatus = {
  available: true,
  model: "claude-x",
  provider: "claude",
  providers: [
    { id: "claude", label: "Claude", available: true, model: "claude-x" },
    { id: "local", label: "Local", available: false, model: null },
  ],
};

describe("App", () => {
  it("maps hashes to tabs", () => {
    expect(tabFromHash("#tailor")).toBe("tailor");
    expect(tabFromHash("#nope")).toBe("profile");
    expect(tabFromHash("#calendar")).toBe("calendar");
    expect(tabFromHash("#applications/2026-11-30_acme_dev")).toBe("applications");
    expect(tabFromHash("")).toBe("profile");
  });

  it("switches tabs on hash change and shows AI status", async () => {
    mockApi({
      "GET /api/rewrite/status": { body: claudeStatus },
      "GET /api/profile": { body: { exists: false } },
      "GET /api/applications": { body: { applications: [] } },
    });
    window.location.hash = "";
    render(<App />);
    expect(await screen.findByRole("button", { name: "AI for rewording: Claude, default" })).toHaveAttribute("title", "Claude: claude-x");
    expect(await screen.findByText("Import your resume")).toBeInTheDocument();

    await act(async () => {
      window.location.hash = "#applications";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(await screen.findByText(/No applications yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Applications" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps the Tailor page's posting when switching tabs", async () => {
    mockApi({
      "GET /api/profile": { body: { exists: false } },
      "GET /api/applications": { body: { applications: [] } },
    });
    const go = async (hash: string) =>
      act(async () => {
        window.location.hash = hash;
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      });
    window.location.hash = "#tailor";
    render(<App />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Job posting"), "Senior Go Developer");
    await go("#applications");
    expect(await screen.findByText(/No applications yet/)).toBeInTheDocument();
    expect(screen.getByLabelText("Job posting")).not.toBeVisible();
    await go("#tailor");
    expect(screen.getByLabelText("Job posting")).toBeVisible();
    expect(screen.getByLabelText("Job posting")).toHaveValue("Senior Go Developer");
  });

  it("shows Settings as an icon-only link", async () => {
    mockApi({ "GET /api/profile": { body: { exists: false } } });
    window.location.hash = "";
    render(<App />);
    const link = screen.getByRole("link", { name: "Settings" });
    expect(link).toHaveAttribute("href", "#settings");
    expect(link).toHaveTextContent(/^$/);
    expect(link.querySelector("svg")).not.toBeNull();
    expect(await screen.findByRole("button", { name: "AI for rewording: AI off" })).toBeInTheDocument();
  });

  it("treats an unreachable rewrite status as AI off", async () => {
    mockApi({ "GET /api/profile": { body: { exists: false } } });
    window.location.hash = "";
    render(<App />);
    expect(await screen.findByRole("button", { name: "AI for rewording: AI off" })).toBeInTheDocument();
  });
});
