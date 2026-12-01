import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tailored, VERSION } from "../test/fixtures";
import { mockApi, type Reply } from "../test/mockApi";
import type { Reworded, RewriteStatus } from "../api/types";
import { AiContext } from "../components/aiContext";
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
    expect(screen.getByTitle("Tailored resume preview")).toHaveAttribute("src", "blob:preview#zoom=80");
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

  it("edits every bullet and skill in one go, uses the edits everywhere, and exports them", async () => {
    const EDIT = "Built a FastAPI cache that cut report time by 35%.";
    const calls = mockApi({
      "POST /api/tailor/preview": (body) => {
        const { rewordings, skills } = body as { rewordings?: Record<string, string>; skills?: Record<string, string[]> };
        const original = tailored.entries[0]!.bullets[0]!;
        const bullet = { ...original, text: rewordings?.["b.acme.1"] ?? original.text };
        return {
          body: {
            ...tailored,
            entries: [{ ...tailored.entries[0]!, bullets: [bullet] }],
            skills: skills ? [{ ...tailored.skills[0]!, items: skills["skills.lang"]! }] : tailored.skills,
            report: {
              ...tailored.report,
              reworded_bullets: rewordings ? ["b.acme.1"] : [],
              edited_skills: skills ? ["skills.lang"] : [],
            },
          },
        };
      },
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/applications": { status: 201, body: { id: "x", pdf_filename: "R.pdf", pages: 1, tailored: true } },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.queryByRole("button", { name: "Suggest wordings" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const bullet = screen.getByLabelText("Engineer, bullet 1");
    await user.clear(bullet);
    await user.type(bullet, EDIT);
    const skills = screen.getByLabelText("Languages");
    expect(skills).toHaveValue("Python, C#");
    await user.clear(skills);
    await user.type(skills, "Go,  Python ,");
    await user.click(screen.getByRole("button", { name: "Apply edits" }));

    await screen.findByText("Fits on one page");
    await screen.findByRole("button", { name: "Tailor" });
    const edits = { rewordings: { "b.acme.1": EDIT }, skills: { "skills.lang": ["Go", "Python"] } };
    expect(calls.filter((c) => c.path === "/api/tailor/preview").at(-2)?.body).toMatchObject(edits);
    expect(calls.filter((c) => c.path === "/api/tailor/pdf").at(-1)?.body).toMatchObject(edits);
    expect(screen.getByText(EDIT)).toBeInTheDocument();
    expect(screen.getByText(/Go, Python/)).toBeInTheDocument();
    expect(screen.getAllByText("Edited", { selector: ".tag" })).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Save and export" }));
    await screen.findByRole("link", { name: "Download R.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject(edits);

    await user.click(screen.getByRole("button", { name: "Discard my edits" }));
    await screen.findByRole("button", { name: "Tailor" });
    const last = calls.filter((c) => c.path === "/api/tailor/preview").at(-2)?.body;
    expect(last).not.toHaveProperty("rewordings");
    expect(last).not.toHaveProperty("skills");
  });

  it("does nothing when edits are cancelled or unchanged, and refuses an empty bullet", async () => {
    const calls = mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await screen.findByRole("button", { name: "Tailor" });
    const before = calls.length;

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.clear(screen.getByLabelText("Engineer, bullet 1"));
    await user.click(screen.getByRole("button", { name: "Apply edits" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Engineer, bullet 1 is empty");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Engineer, bullet 1")).toHaveValue(tailored.entries[0]!.bullets[0]!.text);
    await user.click(screen.getByRole("button", { name: "Apply edits" }));
    expect(calls).toHaveLength(before);
    expect(screen.getByRole("button", { name: "Reword for this job" })).toBeDisabled();
  });

  it("shows why an edit was refused by the fact-check, and undoes it", async () => {
    const violation = { kind: "tech", value: "Kubernetes", message: "mentions Kubernetes, which this bullet does not claim" };
    const calls = mockApi({
      "POST /api/tailor/preview": (body) => {
        const rewordings = (body as { rewordings?: Record<string, string> }).rewordings;
        const rejected = rewordings ? [{ bullet_id: "b.acme.1", variant_id: "ai", violations: [violation] }] : [];
        return { body: { ...tailored, report: { ...tailored.report, rejected_variants: rejected } } };
      },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.clear(screen.getByLabelText("Engineer, bullet 1"));
    await user.type(screen.getByLabelText("Engineer, bullet 1"), "Ran Kubernetes.");
    await user.click(screen.getByRole("button", { name: "Apply edits" }));

    expect(await screen.findByText(/Your edit wasn't used/)).toBeInTheDocument();
    expect(screen.getAllByText(/mentions Kubernetes/).length).toBeGreaterThan(0);
    await screen.findByRole("button", { name: "Tailor" });
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Engineer, bullet 1")).toHaveValue("Ran Kubernetes.");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Undo edit" }));
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.queryByText(/Your edit wasn't used/)).not.toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/tailor/preview").at(-2)?.body).not.toHaveProperty("rewordings");
  });

  it("saves an edited bullet to the user's wordings and re-tailors", async () => {
    const EDIT = "Built a FastAPI cache.";
    const calls = mockApi({
      "POST /api/tailor/preview": (body) => {
        const rewordings = (body as { rewordings?: Record<string, string> }).rewordings;
        return { body: { ...tailored, report: { ...tailored.report, reworded_bullets: rewordings ? ["b.acme.1"] : [] } } };
      },
      "POST /api/tailor/pdf": fittedPdf,
      "GET /api/profile": { body: { exists: true, profile_version: VERSION, summary: {} } },
      "POST /api/profile/bullets/b.acme.1/variants": { status: 201, body: {} },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.clear(screen.getByLabelText("Engineer, bullet 1"));
    await user.type(screen.getByLabelText("Engineer, bullet 1"), EDIT);
    await user.click(screen.getByRole("button", { name: "Apply edits" }));
    await screen.findByRole("button", { name: "Tailor" });

    const builds = calls.filter((c) => c.path === "/api/tailor/pdf").length;
    await user.click(screen.getByRole("button", { name: "Save to my wordings" }));
    expect(await screen.findByText("Saved to wordings")).toBeInTheDocument();
    await vi.waitFor(() => expect(calls.filter((c) => c.path === "/api/tailor/pdf").length).toBe(builds + 1));
    expect(calls.find((c) => c.path.endsWith("/variants"))?.body).toEqual({ text: EDIT, profile_version: VERSION });
  });

  it("scores what the one-page PDF actually holds", async () => {
    const calls = mockApi({
      "POST /api/tailor/preview": (body) => {
        const fitted = (body as { options: { max_projects: number | null } }).options.max_projects === 1;
        return { body: { ...tailored, report: { ...tailored.report, coverage: fitted ? 0.5 : 0.6667 } } };
      },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));

    expect(await screen.findByText("50%")).toBeInTheDocument();
    expect(calls.at(-1)).toMatchObject({
      path: "/api/tailor/preview",
      body: { posting: POSTING, options: { max_bullets_per_entry: 3, max_projects: 1 } },
    });
  });

  it("flags a stale score when the limits change, and rescores", async () => {
    const calls = mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.queryByText(/changed since this score/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Max bullets per entry"), "2");
    expect(screen.getByText(/changed since this score/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rescore" }));
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.queryByText(/changed since this score/)).not.toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/tailor/preview").at(-2)?.body).toEqual({
      posting: POSTING,
      options: { max_bullets_per_entry: 2, max_projects: null },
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

    expect(await screen.findByText(/claude-x reworded 1 of 2 bullets/)).toBeInTheDocument();
    await screen.findByText("Fits on one page");
    expect(calls[0]).toMatchObject({ path: "/api/rewrite/resume", body: { posting: POSTING } });
    const rewordings = { "b.acme.1": AI_TEXT };
    expect(calls[1]?.body).toMatchObject({ rewordings });
    expect(calls[2]?.body).toMatchObject({ rewordings, fit_one_page: true });
    expect(screen.getByText("AI", { selector: ".tag" })).toBeInTheDocument();
    expect(screen.getByText(/Your wording:/)).toBeInTheDocument();
    expect(screen.getByText(/1 kept your wording because/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save and export" }));
    await screen.findByRole("link", { name: "Download R.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject({ rewordings });

    await user.click(screen.getByRole("button", { name: "Use my wording" }));
    expect(await screen.findByRole("button", { name: "Use the AI wording" })).toBeInTheDocument();
    await screen.findByRole("button", { name: "Tailor" });
    const previews = calls.filter((c) => c.path === "/api/tailor/preview");
    expect(previews.at(-2)?.body).toEqual({ posting: POSTING, options: { max_bullets_per_entry: null, max_projects: null } });
    expect(previews.at(-1)?.body).not.toHaveProperty("rewordings");
    expect(calls.filter((c) => c.path === "/api/rewrite/resume")).toHaveLength(1);
  });

  it("compares with the user's own wordings and rescores without asking Claude again", async () => {
    const calls = mockApi({
      "POST /api/rewrite/resume": { body: { model: "claude-x", rewordings: reworded } },
      "POST /api/tailor/preview": (body) => {
        const rewordings = (body as { rewordings?: Record<string, string> }).rewordings;
        const preview = withAi(rewordings);
        return { body: { ...preview, report: { ...preview.report, coverage: 0.8 }, baseline_coverage: rewordings ? 0.6 : null } };
      },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByLabelText("Let Claude reword the whole resume for this job"));
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.getByText("80%")).toBeInTheDocument();
    expect(screen.getByText(/With your saved wordings: 60% \(the new wordings add 20 points\)/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rescore" }));
    await screen.findByRole("button", { name: "Tailor" });
    expect(calls.filter((c) => c.path === "/api/rewrite/resume")).toHaveLength(1);
    expect(calls.filter((c) => c.path === "/api/tailor/preview").at(-1)?.body).toMatchObject({
      rewordings: { "b.acme.1": AI_TEXT },
    });
  });

  it("rewords every bullet with one button after tailoring, keeping the user's own edits", async () => {
    const twoBullets = {
      ...tailored,
      entries: [
        {
          ...tailored.entries[0]!,
          bullets: [tailored.entries[0]!.bullets[0]!, { id: "b.acme.2", variant_id: "v1", text: "Ran the build." }],
        },
      ],
    };
    const calls = mockApi({
      "POST /api/rewrite/resume": { body: { model: "claude-x", rewordings: reworded } },
      "POST /api/tailor/preview": { body: twoBullets },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.getAllByRole("button", { name: "Reword for this job" })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.clear(screen.getByLabelText("Engineer, bullet 1"));
    await user.type(screen.getByLabelText("Engineer, bullet 1"), "My own wording.");
    await user.click(screen.getByRole("button", { name: "Apply edits" }));
    await screen.findByRole("button", { name: "Tailor" });

    await user.click(screen.getByRole("button", { name: "Reword for this job" }));
    expect(await screen.findByText(/claude-x reworded 1 of 2 bullets/)).toBeInTheDocument();
    await screen.findByRole("button", { name: "Tailor" });
    expect(calls.filter((c) => c.path === "/api/rewrite/resume")).toHaveLength(1);
    expect(calls.filter((c) => c.path === "/api/tailor/preview").at(-2)?.body).toMatchObject({
      rewordings: { "b.acme.1": "My own wording." },
    });
  });

  it("uses the saved wording the user picks for a bullet, and exports with it", async () => {
    const SECOND = "Built a **FastAPI** cache that cut report time by **35%**.";
    const wordings = [
      { id: "v1", text: tailored.entries[0]!.bullets[0]!.text },
      { id: "v2", text: SECOND },
    ];
    const withWordings = (variant: "v1" | "v2") => ({
      ...tailored,
      entries: [
        {
          ...tailored.entries[0]!,
          bullets: [{ id: "b.acme.1", variant_id: variant, text: variant === "v1" ? wordings[0]!.text : SECOND, wordings }],
        },
      ],
    });
    const calls = mockApi({
      "POST /api/tailor/preview": (body) =>
        ({ body: withWordings((body as { wordings?: Record<string, string> }).wordings?.["b.acme.1"] === "v2" ? "v2" : "v1") }),
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/applications": { status: 201, body: { id: "x", pdf_filename: "a.pdf", pages: 1, tailored: true } },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.getByRole("combobox", { name: "Wording" })).toHaveValue("v1");

    await user.selectOptions(screen.getByRole("combobox", { name: "Wording" }), "Wording 2");
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.getByRole("combobox", { name: "Wording" })).toHaveValue("v2");
    const choice = { wordings: { "b.acme.1": "v2" } };
    expect(calls.filter((c) => c.path === "/api/tailor/preview").at(-1)?.body).toMatchObject(choice);
    expect(calls.filter((c) => c.path === "/api/tailor/pdf").at(-1)?.body).toMatchObject(choice);

    await user.click(screen.getByRole("button", { name: "Save and export" }));
    await screen.findByRole("link", { name: "Download a.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject(choice);
  });

  it("keeps the current resume when the one-button rewording fails", async () => {
    const calls = mockApi({
      "POST /api/rewrite/resume": { status: 502, body: { detail: "Claude Code failed: x" } },
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await screen.findByRole("button", { name: "Tailor" });
    const builds = calls.filter((c) => c.path === "/api/tailor/preview").length;

    await user.click(screen.getByRole("button", { name: "Reword for this job" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("nothing was changed: Claude Code failed: x");
    expect(screen.getByRole("button", { name: "Tailor" })).toBeEnabled();
    expect(calls.filter((c) => c.path === "/api/tailor/preview")).toHaveLength(builds);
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

  it("names the local model when it is the chosen AI", async () => {
    mockApi({
      "POST /api/rewrite/resume": { status: 502, body: { detail: "no local model answered" } },
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const local: RewriteStatus = { available: true, model: "llama3.1:8b", provider: "local", providers: [] };
    const user = userEvent.setup();
    render(
      <AiContext.Provider value={local}>
        <TailorPage aiAvailable />
      </AiContext.Provider>,
    );
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByLabelText("Let your local model reword the whole resume for this job"));
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.getByRole("alert")).toHaveTextContent("Your local model couldn't reword the resume");
  });

  it("is unavailable when AI is off", () => {
    mockApi({});
    render(<TailorPage aiAvailable={false} />);
    expect(screen.getByLabelText("Let Claude reword the whole resume for this job")).toBeDisabled();
    expect(screen.getByText(/AI is off/)).toBeInTheDocument();
  });
});
