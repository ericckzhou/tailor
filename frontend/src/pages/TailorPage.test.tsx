import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { tailored, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { parseLimit, TailorPage } from "./TailorPage";

const POSTING = "Requirements: FastAPI";

describe("parseLimit", () => {
  it("accepts blank or whole numbers only", () => {
    expect(parseLimit("")).toBeNull();
    expect(parseLimit(" 3 ")).toBe(3);
    expect(parseLimit("-1")).toBeNull();
    expect(parseLimit("2.5")).toBeNull();
  });
});

describe("TailorPage", () => {
  it("tailors, previews the fitted PDF and exports an application", async () => {
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
    const calls = mockApi({
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": {
        raw: "%PDF",
        headers: {
          "content-type": "application/pdf",
          "x-tailor-pages": "1",
          "x-tailor-fits": "true",
          "x-tailor-options": '{"max_bullets_per_entry":3,"max_projects":1}',
        },
      },
      "POST /api/applications": {
        status: 201,
        body: { id: "2026-11-30_acme_dev", pdf_filename: "Jane-Doe-Resume.pdf", pages: 1, tailored: true },
      },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);

    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.type(screen.getByLabelText("Max projects"), "2");
    await user.click(screen.getByRole("button", { name: "Tailor" }));

    expect(await screen.findByText("67%")).toBeInTheDocument();
    expect(screen.getByText("Kubernetes (optional)")).toBeInTheDocument();
    expect(screen.getByText(/Left out as least relevant: proj.old/)).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({ posting: POSTING, options: { max_bullets_per_entry: null, max_projects: 2 } });

    await user.click(screen.getByRole("button", { name: "Preview PDF (fit to one page)" }));
    expect(await screen.findByText("Fits on one page")).toBeInTheDocument();
    expect(screen.getByTitle("Tailored resume preview")).toHaveAttribute("src", "blob:preview");

    await user.type(screen.getByLabelText("Company"), "Acme");
    await user.type(screen.getByLabelText("Role"), "Dev");
    await user.click(screen.getByRole("button", { name: "Save and export" }));
    expect(await screen.findByRole("link", { name: "Download Jane-Doe-Resume.pdf" })).toHaveAttribute(
      "href",
      "/api/applications/2026-11-30_acme_dev/resume.pdf",
    );
    const created = calls.find((c) => c.path === "/api/applications");
    expect(created?.body).toMatchObject({
      company: "Acme",
      role: "Dev",
      posting: POSTING,
      fit_one_page: true,
      job_url: null,
    });
  });

  it("warns when the PDF cannot fit", async () => {
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
    mockApi({
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": {
        raw: "%PDF",
        headers: { "x-tailor-pages": "2", "x-tailor-fits": "false", "x-tailor-options": "{}" },
      },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await user.click(await screen.findByRole("button", { name: "Preview PDF (fit to one page)" }));
    expect(await screen.findByText("2 pages, even after trimming")).toBeInTheDocument();
  });

  it("adds an AI wording for this job and re-tailors", async () => {
    let previews = 0;
    const calls = mockApi({
      "POST /api/tailor/preview": () => {
        previews += 1;
        return { body: tailored };
      },
      "POST /api/rewrite/suggest": {
        body: {
          bullet_id: "b.acme.1",
          model: "m",
          suggestions: [{ text: "Built a FastAPI cache.", ok: true, violations: [], error: null }],
        },
      },
      "GET /api/profile": { body: { exists: true, profile_version: VERSION, summary: {} } },
      "POST /api/profile/bullets/b.acme.1/variants": { status: 201, body: {} },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await user.click(await screen.findByRole("button", { name: "Reword for this job" }));
    await user.click(screen.getByRole("button", { name: "Suggest wordings" }));
    await user.click(await screen.findByRole("button", { name: "Add" }));
    await vi.waitFor(() => expect(previews).toBe(2));
    expect(calls.find((c) => c.path.endsWith("/variants"))?.body).toEqual({
      text: "Built a FastAPI cache.",
      profile_version: VERSION,
    });
  });

  it("reports errors", async () => {
    mockApi({ "POST /api/tailor/preview": { status: 404, body: { detail: "no profile has been imported" } } });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no profile has been imported");
  });
});
