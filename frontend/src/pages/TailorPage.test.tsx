import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tailored, VERSION } from "../test/fixtures";
import { mockApi, type Reply } from "../test/mockApi";
import type { Reworded } from "../api/types";
import { activeRewordings, applyGuess, parseLimit, TailorPage, typeInto } from "./TailorPage";

const POSTING = "Requirements: FastAPI";

const fittedPdf: Reply = {
  raw: "%PDF",
  headers: {
    "content-type": "application/pdf",
    "x-tailor-pages": "1",
    "x-tailor-fits": "true",
    "x-tailor-options": '{"max_bullets_per_entry":3,"max_projects":1}',
  },
};

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

describe("parseLimit", () => {
  it("accepts blank or whole numbers only", () => {
    expect(parseLimit("")).toBeNull();
    expect(parseLimit(" 3 ")).toBe(3);
    expect(parseLimit("-1")).toBeNull();
    expect(parseLimit("2.5")).toBeNull();
  });
});

describe("guessed fields", () => {
  it("follow the posting until typed in, and again once cleared", () => {
    expect(applyGuess({ value: "", typed: false }, "Acme")).toEqual({ value: "Acme", typed: false });
    expect(applyGuess({ value: "Acme", typed: false }, null)).toEqual({ value: "", typed: false });
    expect(applyGuess(typeInto("Mine"), "Acme")).toEqual({ value: "Mine", typed: true });
    expect(applyGuess(typeInto("  "), "Acme")).toEqual({ value: "Acme", typed: false });
  });
});

describe("TailorPage", () => {
  it("tailors, shows the fitted PDF, fills in company and role, and exports", async () => {
    const calls = mockApi({
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/applications": {
        status: 201,
        body: { id: "2026-11-30_acme_dev", pdf_filename: "Jane-Doe-Resume.pdf", pages: 1, tailored: true },
      },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    expect(screen.getByText(/click Tailor to see it here/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.type(screen.getByLabelText("Max projects"), "2");
    await user.click(screen.getByRole("button", { name: "Tailor" }));

    expect(await screen.findByText("Fits on one page")).toBeInTheDocument();
    expect(screen.getByTitle("Tailored resume preview")).toHaveAttribute("src", "blob:preview#view=FitH");
    expect(screen.getByText("67%")).toBeInTheDocument();
    expect(screen.getByText("Kubernetes (optional)")).toBeInTheDocument();
    expect(screen.getByText(/Left out as least relevant: proj.old/)).toBeInTheDocument();
    const options = { max_bullets_per_entry: null, max_projects: 2 };
    expect(calls[0]?.body).toEqual({ posting: POSTING, options });
    expect(calls[1]?.body).toEqual({ posting: POSTING, options, fit_one_page: true });

    expect(screen.getByLabelText("Company")).toHaveValue("Acme");
    expect(screen.getByLabelText("Role")).toHaveValue("Backend Developer");
    expect(screen.getByText(/filled in from the posting/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save and export" }));
    expect(await screen.findByRole("link", { name: "Download Jane-Doe-Resume.pdf" })).toHaveAttribute(
      "href",
      "/api/applications/2026-11-30_acme_dev/resume.pdf",
    );
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject({
      company: "Acme",
      role: "Backend Developer",
      posting: POSTING,
      fit_one_page: true,
      job_url: null,
    });
  });

  it("keeps what the user typed when tailoring again", async () => {
    mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");

    await user.clear(screen.getByLabelText("Role"));
    await user.type(screen.getByLabelText("Role"), "Platform Dev");
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.getByLabelText("Role")).toHaveValue("Platform Dev");
    expect(screen.getByLabelText("Company")).toHaveValue("Acme");
  });

  it("compiles without fitting when one page is not required, and warns when it cannot fit", async () => {
    const calls = mockApi({
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": { raw: "%PDF", headers: { "x-tailor-pages": "2", "x-tailor-fits": "false", "x-tailor-options": "{}" } },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    expect(await screen.findByText("2 pages, even after trimming")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Keep it to one page"));
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    expect(await screen.findByText("2 pages")).toBeInTheDocument();
    expect(calls.at(-1)?.body).toMatchObject({ fit_one_page: false });
  });

  it("still shows the tailored content when the PDF cannot be built", async () => {
    mockApi({
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": { status: 503, body: { detail: "pdflatex is not installed or not on PATH" } },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("pdflatex is not installed");
    expect(screen.getByText("Tailored content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tailor" })).toBeEnabled();
  });

  it("clears results when the posting changes", async () => {
    mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await user.type(screen.getByLabelText("Job posting"), " and Go");
    expect(screen.queryByText("Fits on one page")).not.toBeInTheDocument();
    expect(screen.queryByText("Tailored content")).not.toBeInTheDocument();
  });

  it("adds an AI wording for this job and re-tailors", async () => {
    let previews = 0;
    const calls = mockApi({
      "POST /api/tailor/preview": () => {
        previews += 1;
        return { body: tailored };
      },
      "POST /api/tailor/pdf": fittedPdf,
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

const AI_TEXT = "Built a **FastAPI** cache, cutting report time by 35%.";
const reworded: Reworded[] = [
  { bullet_id: "b.acme.1", original: tailored.entries[0]!.bullets[0]!.text, text: AI_TEXT, ok: true, violations: [], error: null },
  {
    bullet_id: "b.acme.2",
    original: "Ran the build.",
    text: "Led a Kubernetes rollout.",
    ok: false,
    violations: [{ kind: "tech", value: "Kubernetes", message: "mentions Kubernetes, which this bullet does not claim" }],
    error: null,
  },
];
const withAi = (rewordings: Record<string, string> | undefined) =>
  rewordings
    ? {
        ...tailored,
        entries: [{ ...tailored.entries[0]!, bullets: [{ ...tailored.entries[0]!.bullets[0]!, text: AI_TEXT }] }],
        report: { ...tailored.report, reworded_bullets: ["b.acme.1"] },
      }
    : tailored;

describe("activeRewordings", () => {
  it("keeps fact-checked wordings the user has not switched back", () => {
    const ai = { model: "m", rewordings: reworded };
    expect(activeRewordings(null, new Set())).toEqual({});
    expect(activeRewordings(ai, new Set())).toEqual({ "b.acme.1": AI_TEXT });
    expect(activeRewordings(ai, new Set(["b.acme.1"]))).toEqual({});
  });
});

describe("TailorPage with Claude rewording the whole resume", () => {
  it("rewords, tailors with the passing wordings, lets a bullet go back, and exports them", async () => {
    const calls = mockApi({
      "POST /api/rewrite/resume": { body: { model: "claude-x", rewordings: reworded } },
      "POST /api/tailor/preview": (body) => ({ body: withAi((body as { rewordings?: Record<string, string> }).rewordings) }),
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/applications": { status: 201, body: { id: "x", pdf_filename: "R.pdf", pages: 1, tailored: true } },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByLabelText("Let Claude reword the whole resume for this job"));
    await user.click(screen.getByRole("button", { name: "Tailor" }));

    expect(await screen.findByText(/Claude \(claude-x\) reworded 1 of 2 bullets/)).toBeInTheDocument();
    await screen.findByText("Fits on one page");
    expect(calls[0]).toMatchObject({ path: "/api/rewrite/resume", body: { posting: POSTING } });
    const rewordings = { "b.acme.1": AI_TEXT };
    expect(calls[1]?.body).toMatchObject({ rewordings });
    expect(calls[2]?.body).toMatchObject({ rewordings, fit_one_page: true });
    expect(screen.getByText("Claude", { selector: ".tag" })).toBeInTheDocument();
    expect(screen.getByText(/Your wording:/)).toBeInTheDocument();
    expect(screen.getByText(/1 kept your wording because/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save and export" }));
    await screen.findByRole("link", { name: "Download R.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject({ rewordings });

    await user.click(screen.getByRole("button", { name: "Use my wording" }));
    expect(await screen.findByRole("button", { name: "Use Claude's wording" })).toBeInTheDocument();
    const previews = calls.filter((c) => c.path === "/api/tailor/preview");
    expect(previews.at(-1)?.body).toEqual({ posting: POSTING, options: { max_bullets_per_entry: null, max_projects: null } });
    expect(calls.filter((c) => c.path === "/api/rewrite/resume")).toHaveLength(1);
  });

  it("falls back to the user's wordings when Claude fails", async () => {
    const calls = mockApi({
      "POST /api/rewrite/resume": { status: 502, body: { detail: "Claude Code failed: x" } },
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByLabelText("Let Claude reword the whole resume for this job"));
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.getByRole("alert")).toHaveTextContent("so your own wordings are used: Claude Code failed: x");
    expect(calls.find((c) => c.path === "/api/tailor/preview")?.body).not.toHaveProperty("rewordings");
  });

  it("is unavailable when AI is off", () => {
    mockApi({});
    render(<TailorPage aiAvailable={false} />);
    expect(screen.getByLabelText("Let Claude reword the whole resume for this job")).toBeDisabled();
    expect(screen.getByText(/AI is off/)).toBeInTheDocument();
  });
});
