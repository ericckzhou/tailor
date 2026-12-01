import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { bank, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { ProfilePage } from "./ProfilePage";

const TEX = "\\documentclass{article}";
const summary = {
  name: "Jane Doe",
  counts: { experience: 2, projects: 1, bullets: 6, skill_categories: 3 },
  experience_years: 4.9,
  experience_undated: 0,
};
const existing = { exists: true, summary, profile_version: VERSION, pdf_filename: "Jane-Doe-Resume.pdf" };
const texFile = () => new File([TEX], "resume.tex", { type: "text/plain" });

describe("ProfilePage", () => {
  it("previews an uploaded .tex file, then imports it", async () => {
    let exists = false;
    const calls = mockApi({
      "GET /api/profile": () => ({ body: exists ? existing : { exists: false } }),
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/import/preview": { body: { summary } },
      "POST /api/profile/import": () => {
        exists = true;
        return { status: 201, body: { summary, profile_version: VERSION } };
      },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    expect(await screen.findByRole("heading", { name: "Import your resume" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();

    await user.upload(screen.getByLabelText("Resume .tex file"), texFile());
    expect(await screen.findByText("resume.tex", { exact: false })).toHaveTextContent("Found Jane Doe in resume.tex");
    expect(calls.find((c) => c.path === "/api/profile/import/preview")?.body).toEqual({ tex: TEX });

    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("button", { name: "Download PDF" })).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/api/profile/import")?.body).toEqual({ tex: TEX, overwrite: false });
  });

  it("replaces an existing profile from a new .tex file, with no verify step, and reloads the bank", async () => {
    let replaced = false;
    const newBank = { ...bank, entries: [{ ...bank.entries[0]!, id: "exp.new", title: "Staff Engineer" }] };
    const calls = mockApi({
      "GET /api/profile": { body: existing },
      "GET /api/profile/bullets": () => ({ body: replaced ? newBank : bank }),
      "POST /api/profile/import/preview": { body: { summary } },
      "POST /api/profile/import": () => {
        replaced = true;
        return { status: 201, body: { summary, profile_version: VERSION } };
      },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    expect(await screen.findByText("Replace resume…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /verify/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Replace from LaTeX")).not.toBeInTheDocument();

    await user.upload(screen.getByLabelText("Resume .tex file"), texFile());
    expect(await screen.findByText(/Replacing discards wordings/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Replace profile" }));

    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/profile/import")?.body).toEqual({ tex: TEX, overwrite: true }),
    );
    expect(await screen.findByText("Staff Engineer")).toBeInTheDocument();
    expect(screen.queryByText("Engineer", { exact: true })).not.toBeInTheDocument();
  });

  it("drops the preview on cancel", async () => {
    const calls = mockApi({
      "GET /api/profile": { body: existing },
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/import/preview": { body: { summary } },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    await user.upload(await screen.findByLabelText("Resume .tex file"), texFile());
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Replace profile" })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === "/api/profile/import")).toBe(false);
  });

  it("shows why a file cannot be imported", async () => {
    mockApi({
      "GET /api/profile": { body: { exists: false } },
      "POST /api/profile/import/preview": { status: 422, body: { detail: "no document body found" } },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    await user.upload(await screen.findByLabelText("Resume .tex file"), texFile());
    expect(await screen.findByRole("alert")).toHaveTextContent("no document body found");
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
  });

  it("saves the profile PDF where the user picks", async () => {
    const calls = mockApi({
      "GET /api/profile": { body: existing },
      "GET /api/profile/bullets": { body: bank },
      "GET /api/profile/resume.pdf": { raw: "%PDF-1.5" },
    });
    const write = vi.fn(async () => undefined);
    const picker = vi.fn(async () => ({ createWritable: async () => ({ write, close: async () => undefined }) }));
    vi.stubGlobal("showSaveFilePicker", picker);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const user = userEvent.setup();
    render(<ProfilePage />);

    await user.click(await screen.findByRole("button", { name: "Download PDF" }));

    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: "Jane-Doe-Resume.pdf" }));
    expect(calls.map((c) => c.path)).toContain("/api/profile/resume.pdf");
  });

  it("shows the experience and project bank for an imported profile", async () => {
    mockApi({
      "GET /api/profile": { body: existing },
      "GET /api/profile/bullets": { body: bank },
    });
    render(<ProfilePage />);
    expect(await screen.findByRole("region", { name: "Experience, project and skills bank" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Edit Engineer" })).toBeInTheDocument();
  });

  it("shows the years of experience read from the resume", async () => {
    mockApi({
      "GET /api/profile": { body: existing },
      "GET /api/profile/bullets": { body: bank },
    });
    render(<ProfilePage />);
    expect(await screen.findByText("years of experience", { exact: false })).toHaveTextContent("4.9 years of experience");
  });
});
