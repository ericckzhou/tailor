import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { bank, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { ProfilePage } from "./ProfilePage";

const TEX = "\\documentclass{article}";
const summary = { name: "Jane Doe", counts: { experience: 2, projects: 1, bullets: 6, skill_categories: 3 } };
const reproduction = {
  overall: "fail",
  checks: { source: { status: "pass", detail: "" }, visual: { status: "fail", detail: "page 1 differs" } },
};

describe("ProfilePage", () => {
  it("checks then imports a resume", async () => {
    let exists = false;
    const calls = mockApi({
      "GET /api/profile": () => ({
        body: exists ? { exists: true, summary, profile_version: VERSION } : { exists: false },
      }),
      "POST /api/profile/import/preview": { body: { summary, reproduction } },
      "POST /api/profile/import": () => {
        exists = true;
        return { status: 201, body: { summary, reproduction, profile_version: VERSION } };
      },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    expect(await screen.findByRole("button", { name: "Import" })).toBeDisabled();

    await user.upload(screen.getByLabelText("LaTeX file"), new File([TEX], "resume.tex", { type: "text/plain" }));
    expect(await screen.findByDisplayValue(TEX)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText("page 1 differs")).toBeInTheDocument();
    expect(screen.getByText("PDF looks the same")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("link", { name: "Download PDF" })).toHaveAttribute(
      "href",
      "/api/profile/resume.pdf",
    );
    expect(calls.find((c) => c.path === "/api/profile/import")?.body).toEqual({ tex: TEX, overwrite: false });
  });

  it("verifies an existing profile and offers replacement", async () => {
    mockApi({
      "GET /api/profile": { body: { exists: true, summary, profile_version: VERSION } },
      "GET /api/profile/verify": { body: { overall: "pass", checks: { source: { status: "pass", detail: "" } } } },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    await user.click(await screen.findByRole("button", { name: "Verify against original" }));
    expect(await screen.findByText("LaTeX matches the original")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace profile" })).toBeDisabled();
  });

  it("shows errors", async () => {
    mockApi({
      "GET /api/profile": { body: { exists: true, summary, profile_version: VERSION } },
      "GET /api/profile/verify": { status: 404, body: { detail: "the original LaTeX source is missing" } },
      "GET /api/profile/bullets": { body: bank },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    await user.click(await screen.findByRole("button", { name: "Verify against original" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("the original LaTeX source is missing");
  });

  it("shows the experience and project bank for an imported profile", async () => {
    mockApi({
      "GET /api/profile": { body: { exists: true, summary, profile_version: VERSION } },
      "GET /api/profile/bullets": { body: bank },
    });
    render(<ProfilePage />);
    expect(await screen.findByRole("region", { name: "Experience, project and skills bank" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Edit Engineer" })).toBeInTheDocument();
  });
});
