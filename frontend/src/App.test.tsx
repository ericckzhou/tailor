import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App, tabFromHash } from "./App";
import { mockApi } from "./test/mockApi";

describe("App", () => {
  it("maps hashes to tabs", () => {
    expect(tabFromHash("#tailor")).toBe("tailor");
    expect(tabFromHash("#nope")).toBe("profile");
    expect(tabFromHash("")).toBe("profile");
  });

  it("switches tabs on hash change and shows AI status", async () => {
    mockApi({
      "GET /api/rewrite/status": { body: { available: true, model: "claude-x" } },
      "GET /api/profile": { body: { exists: false } },
      "GET /api/applications": { body: { applications: [] } },
    });
    window.location.hash = "";
    render(<App />);
    expect(await screen.findByText("AI: claude-x")).toBeInTheDocument();
    expect(await screen.findByText("Import your resume")).toBeInTheDocument();

    await act(async () => {
      window.location.hash = "#applications";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(await screen.findByText(/No applications yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Applications" })).toHaveAttribute("aria-current", "page");
  });

  it("treats an unreachable rewrite status as AI off", async () => {
    mockApi({ "GET /api/profile": { body: { exists: false } } });
    window.location.hash = "";
    render(<App />);
    expect(await screen.findByText("AI off")).toBeInTheDocument();
  });
});
