import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tailored, VERSION } from "../test/fixtures";
import { mockApi, type Reply } from "../test/mockApi";
import type { Arrangement, GapsResponse, LeftOut, RewriteStatus } from "../api/types";
import { arrangeEntries, leftOutNow, NO_ARRANGEMENT } from "../components/arrange";
import { AiContext } from "../components/aiContext";
import { applyGuess, ARRANGE_DELAY_MS, parseLimit, postingTitle, TailorPage, typeInto } from "./TailorPage";
import { DRAFT_KEY } from "./tailorDraft";
import { pickOption } from "../test/dropdown";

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

    await user.click(screen.getByRole("button", { name: "Save application" }));
    expect(await screen.findByRole("button", { name: "Download Jane-Doe-Resume.pdf" })).toBeInTheDocument();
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

    await user.click(screen.getByRole("button", { name: "Edit posting" }));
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

  it("folds the posting and its options away after tailoring and shows them again on request", async () => {
    mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    expect(screen.queryByLabelText("Job posting")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Max projects")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Keep it to one page")).not.toBeInTheDocument();
    expect(screen.getByText(postingTitle(POSTING))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit posting" }));
    expect(screen.getByLabelText("Job posting")).toHaveValue(POSTING);
    expect(screen.getByLabelText("Keep it to one page")).toBeInTheDocument();
  });

  it("clears results when the posting changes", async () => {
    mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await user.click(screen.getByRole("button", { name: "Edit posting" }));
    await user.type(screen.getByLabelText("Job posting"), " and Go");
    expect(screen.queryByText("Fits on one page")).not.toBeInTheDocument();
    expect(screen.queryByText("Tailored content")).not.toBeInTheDocument();
  });

  it("picks bullets with their checks, rewords them together, and uses one", async () => {
    const original = tailored.entries[0]!.bullets[0]!;
    const three = [1, 2, 3].map((n) => ({ ...original, id: `b.acme.${n}`, text: `Bullet number ${n}.` }));
    const GOOD = "Cut report time with a FastAPI cache.";
    const calls = mockApi({
      "POST /api/tailor/preview": (body) => {
        const rewordings = (body as { rewordings?: Record<string, string> }).rewordings ?? {};
        const bullets = three.map((b) => ({ ...b, text: rewordings[b.id] ?? b.text }));
        return { body: { ...tailored, entries: [{ ...tailored.entries[0]!, bullets }] } };
      },
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/rewrite/suggest": (body) => {
        const id = (body as { bullet_id: string }).bullet_id;
        if (id === "b.acme.3") return { status: 502, body: { detail: "Claude Code failed: overloaded" } };
        return { body: { bullet_id: id, model: "m", suggestions: [{ text: GOOD, ok: true, violations: [], error: null }] } };
      },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={true} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.queryByRole("button", { name: "Reword this bullet" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Reword the selected bullets" })).not.toBeInTheDocument();

    const checks = screen.getAllByRole("checkbox", { name: "Select for rewording" });
    expect(checks).toHaveLength(3);
    // Clicking the bullet itself picks it, and again unpicks it.
    await user.click(screen.getByText("Bullet number 2."));
    expect(checks[1]).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByText("Bullet number 2."));
    expect(checks[1]).toHaveAttribute("aria-checked", "false");
    await user.click(checks[0]!);
    await user.keyboard("{Shift>}");
    await user.click(checks[2]!);
    await user.keyboard("{/Shift}");
    expect(checks.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "true", "true"]);
    await user.click(checks[1]!);
    expect(checks[1]).toHaveAttribute("aria-checked", "false");
    const bar = screen.getByRole("form", { name: "Reword the selected bullets" });
    expect(bar).toHaveTextContent("2 selected");

    await user.type(screen.getByRole("textbox", { name: "How to reword (optional)" }), "shorter");
    await user.click(screen.getByRole("button", { name: "Reword" }));

    expect(await screen.findByText(/overloaded/)).toBeInTheDocument();
    const asks = calls.filter((c) => c.path === "/api/rewrite/suggest").map((c) => c.body as { bullet_id: string; instruction: string });
    expect(asks.map((a) => a.bullet_id).sort()).toEqual(["b.acme.1", "b.acme.3"]);
    expect(asks.every((a) => a.instruction === "shorter")).toBe(true);
    expect(screen.queryByRole("form", { name: "Reword the selected bullets" })).not.toBeInTheDocument();

    const use = await screen.findAllByRole("button", { name: "Use on this resume" });
    expect(use).toHaveLength(1);
    await user.click(use[0]!);
    expect(await screen.findByText(GOOD)).toBeInTheDocument();
    const last = calls.filter((c) => c.path === "/api/tailor/preview").at(-1);
    expect(last?.body).toMatchObject({ rewordings: { "b.acme.1": GOOD } });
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

    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByRole("button", { name: "Download R.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject(edits);

    expect(screen.getByRole("heading", { name: "Application saved" })).toBeInTheDocument();
    expect(screen.getByLabelText("Job posting")).toHaveValue("");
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
    expect(screen.getByRole("button", { name: "Fill missing terms" })).toBeDisabled();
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
    // Nothing changed since the build, so there is nothing to rescore.
    expect(screen.getByRole("button", { name: "Rescore" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Edit posting" }));
    await user.type(screen.getByLabelText("Max bullets per entry"), "2");
    expect(screen.getByText(/changed since this score/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rescore" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Rescore" }));
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.queryByText(/changed since this score/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rescore" })).toBeDisabled();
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

describe("TailorPage saved wordings", () => {
  it("uses the saved wording the user picks for a bullet, and exports with it", async () => {
    const SECOND = "Built a **FastAPI** cache that cut report time by **35%**.";
    const wordings = [
      { id: "v1", text: tailored.entries[0]!.bullets[0]!.text, default: false },
      { id: "v2", text: SECOND, default: true },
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
    expect(screen.getByRole("combobox", { name: "Wording" })).toHaveAttribute("data-value", "v1");

    await pickOption(user, screen.getByRole("combobox", { name: "Wording" }), "Wording 2 (default)");
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.getByRole("combobox", { name: "Wording" })).toHaveAttribute("data-value", "v2");
    const choice = { wordings: { "b.acme.1": "v2" } };
    expect(calls.filter((c) => c.path === "/api/tailor/preview").at(-1)?.body).toMatchObject(choice);
    expect(calls.filter((c) => c.path === "/api/tailor/pdf").at(-1)?.body).toMatchObject(choice);

    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByRole("button", { name: "Download a.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject(choice);
  });

});

const ORIGINAL = tailored.entries[0]!.bullets[0]!.text;
const TWEAK = "Cut report time by **35%** with a test-first (TDD) FastAPI cache.";
const SKILL = "TDD (Test-Driven Development)";
const gaps: GapsResponse = {
  model: "claude-x",
  terms: [
    { term: "Kubernetes", required: false, supported: false, reason: "No container work on the resume.", evidence: [], skill: null, bullets: [] },
    {
      term: "TDD",
      required: true,
      supported: true,
      reason: "The FastAPI cache was built with tests first.",
      evidence: ["b.acme.1"],
      skill: { category_id: "skills.lang", category_label: "Languages", item: SKILL },
      bullets: [
        { bullet_id: "b.acme.1", original: ORIGINAL, text: TWEAK, ok: true, violations: [], error: null },
        {
          bullet_id: "b.acme.2",
          original: "Ran the build.",
          text: "Ran the TDD build on Kubernetes.",
          ok: false,
          violations: [{ kind: "tech", value: "Kubernetes", message: "mentions Kubernetes, which this bullet does not claim" }],
          error: null,
        },
      ],
    },
  ],
};

/** The tailored page with the request's rewording and skill edits applied, as the server would. */
const applied = (body: unknown) => {
  const { rewordings, skills } = body as { rewordings?: Record<string, string>; skills?: Record<string, string[]> };
  const bullet = { ...tailored.entries[0]!.bullets[0]!, text: rewordings?.["b.acme.1"] ?? ORIGINAL };
  return {
    body: {
      ...tailored,
      entries: [{ ...tailored.entries[0]!, bullets: [bullet] }],
      skills: [{ ...tailored.skills[0]!, items: skills?.["skills.lang"] ?? tailored.skills[0]!.items }],
      report: { ...tailored.report, reworded_bullets: rewordings ? ["b.acme.1"] : [] },
    },
  };
};

async function tailorThenFill(aiAvailable = true) {
  const user = userEvent.setup();
  render(<TailorPage aiAvailable={aiAvailable} />);
  await user.type(screen.getByLabelText("Job posting"), POSTING);
  await user.click(screen.getByRole("button", { name: "Tailor" }));
  await screen.findByText("Fits on one page");
  await screen.findByRole("button", { name: "Tailor" });
  return user;
}

const previews = (calls: { path: string; body?: unknown }[]) => calls.filter((c) => c.path === "/api/tailor/preview");

describe("TailorPage filling missing terms", () => {
  it("proposes changes, shows ticked ones as diffs on the page, and exports them", async () => {
    const calls = mockApi({
      "POST /api/rewrite/gaps": { body: gaps },
      "POST /api/tailor/preview": applied,
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/applications": { status: 201, body: { id: "x", pdf_filename: "R.pdf", pages: 1, tailored: true } },
    });
    const user = await tailorThenFill();
    const builds = previews(calls).length;

    await user.click(screen.getByRole("button", { name: "Fill missing terms" }));
    expect(await screen.findByText(/claude-x found related experience for 1 of 2 missing terms/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/api/rewrite/gaps")?.body).toEqual({
      posting: POSTING,
      options: { max_bullets_per_entry: null, max_projects: null },
    });
    expect(screen.getByText("No container work on the resume.")).toBeInTheDocument();
    expect(screen.getByText("Not added")).toBeInTheDocument();
    expect(screen.getByText(/1 bullet change was dropped by the fact-check/)).toBeInTheDocument();
    // Proposals change nothing until ticked; their diffs show in the panel only.
    expect(previews(calls)).toHaveLength(builds);
    expect(screen.getAllByText("test-first (TDD)", { selector: "ins" })).toHaveLength(1);

    await user.click(screen.getByRole("checkbox", { name: /Add TDD \(Test-Driven Development\) to Languages/ }));
    await screen.findByRole("button", { name: "Tailor" });
    await user.click(screen.getByRole("checkbox", { name: "Update Acme, bullet 1" }));
    await screen.findByRole("button", { name: "Tailor" });

    const edits = {
      rewordings: { "b.acme.1": TWEAK },
      skills: { "skills.lang": ["Python", "C#", SKILL] },
      terms: { "b.acme.1": ["TDD"] },
    };
    expect(previews(calls).at(-1)?.body).toMatchObject(edits);
    expect(calls.filter((c) => c.path === "/api/tailor/pdf").at(-1)?.body).toMatchObject(edits);
    // On the page: the bullet's tag and diff, and the added skill highlighted.
    expect(screen.getByText("+TDD", { selector: ".tag" })).toBeInTheDocument();
    expect(screen.getAllByText("test-first (TDD)", { selector: "ins" })).toHaveLength(2);
    expect(screen.getAllByText(SKILL, { selector: "ins" })).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByRole("button", { name: "Download R.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject(edits);

    expect(screen.getByRole("heading", { name: "Application saved" })).toBeInTheDocument();
    expect(screen.getByLabelText("Job posting")).toHaveValue("");
  });

  it("lets the user add a term the AI couldn't back up, under a category they pick", async () => {
    const calls = mockApi({
      "POST /api/rewrite/gaps": { body: gaps },
      "POST /api/tailor/preview": applied,
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = await tailorThenFill();
    await user.click(screen.getByRole("button", { name: "Fill missing terms" }));
    await screen.findByText(/found related experience/);

    await user.click(screen.getByRole("checkbox", { name: "I have this: add Kubernetes to" }));
    await screen.findByRole("button", { name: "Tailor" });
    expect(previews(calls).at(-1)?.body).toMatchObject({ skills: { "skills.lang": ["Python", "C#", "Kubernetes"] } });
    expect(screen.getByRole("checkbox", { name: "I have this: add Kubernetes to" })).toBeChecked();
  });

  it("lets a bullet change be ticked again after unticking it dropped its entry off the page", async () => {
    // Without the change the entry ranks too low to make the page; with it, it's back.
    let ranked = false;
    const page = (body: unknown) => {
      const reply = applied(body);
      const reworded = (body as { rewordings?: Record<string, string> }).rewordings?.["b.acme.1"];
      return ranked && !reworded ? { body: { ...reply.body, entries: [] } } : reply;
    };
    const calls = mockApi({
      "POST /api/rewrite/gaps": { body: gaps },
      "POST /api/tailor/preview": page,
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = await tailorThenFill();
    await user.click(screen.getByRole("button", { name: "Fill missing terms" }));
    await screen.findByText(/found related experience/);
    ranked = true;

    await user.click(screen.getByRole("checkbox", { name: "Update Acme, bullet 1" }));
    await screen.findByRole("button", { name: "Tailor" });
    await user.click(screen.getByRole("checkbox", { name: "Update Acme, bullet 1" }));
    await screen.findByRole("button", { name: "Tailor" });

    const offPage = screen.getByRole("checkbox", { name: "Update Acme, bullet 1 (not on the page now)" });
    expect(offPage).toBeEnabled();
    await user.click(offPage);
    await screen.findByRole("button", { name: "Tailor" });
    expect(previews(calls).at(-1)?.body).toMatchObject({ rewordings: { "b.acme.1": TWEAK }, terms: { "b.acme.1": ["TDD"] } });
    expect(screen.getByRole("checkbox", { name: "Update Acme, bullet 1" })).toBeChecked();
  });

  it("asks again with only the user's own edits, clearing earlier ticks", async () => {
    const calls = mockApi({
      "POST /api/rewrite/gaps": { body: gaps },
      "POST /api/tailor/preview": applied,
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = await tailorThenFill();
    await user.click(screen.getByRole("button", { name: "Fill missing terms" }));
    await screen.findByText(/found related experience/);
    await user.click(screen.getByRole("checkbox", { name: /Add TDD/ }));
    await screen.findByRole("button", { name: "Tailor" });

    await user.click(screen.getByRole("button", { name: "Look again" }));
    await screen.findByRole("button", { name: "Tailor" });
    const asks = calls.filter((c) => c.path === "/api/rewrite/gaps");
    expect(asks).toHaveLength(2);
    expect(asks[1]?.body).not.toHaveProperty("skills");
    expect(screen.getByRole("checkbox", { name: /Add TDD/ })).not.toBeChecked();
    expect(previews(calls).at(-1)?.body).not.toHaveProperty("skills");
  });

  it("keeps the current resume when the AI fails", async () => {
    const calls = mockApi({
      "POST /api/rewrite/gaps": { status: 502, body: { detail: "Claude Code failed: x" } },
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = await tailorThenFill();
    const builds = previews(calls).length;
    await user.click(screen.getByRole("button", { name: "Fill missing terms" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Claude couldn't look for the missing terms: Claude Code failed: x");
    expect(screen.getByRole("button", { name: "Tailor" })).toBeEnabled();
    expect(previews(calls)).toHaveLength(builds);
    expect(screen.queryByText("Missing key terms")).not.toBeInTheDocument();
  });

  it("names the local model when it is the chosen AI", async () => {
    mockApi({
      "POST /api/rewrite/gaps": { status: 502, body: { detail: "no local model answered" } },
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
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    await screen.findByRole("button", { name: "Tailor" });
    await user.click(screen.getByRole("button", { name: "Fill missing terms" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your local model couldn't look for the missing terms");
  });

  it("keeps the proposals and ticks across a reload without asking the AI again", async () => {
    const calls = mockApi({
      "POST /api/rewrite/gaps": { body: gaps },
      "POST /api/tailor/preview": applied,
      "POST /api/tailor/pdf": fittedPdf,
    });
    const user = await tailorThenFill();
    await user.click(screen.getByRole("button", { name: "Fill missing terms" }));
    await screen.findByText(/found related experience/);
    await user.click(screen.getByRole("checkbox", { name: "Update Acme, bullet 1" }));
    await screen.findByRole("button", { name: "Tailor" });
    cleanup(); // the tab is closed; localStorage stays

    render(<TailorPage aiAvailable />);
    expect(screen.queryByLabelText("Job posting")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Edit posting" }));
    expect(screen.getByLabelText("Job posting")).toHaveValue(POSTING);
    expect(await screen.findByText(/claude-x found related experience/)).toBeInTheDocument();
    await screen.findByText("Fits on one page");
    await screen.findByRole("button", { name: "Tailor" });
    expect(screen.getByRole("checkbox", { name: "Update Acme, bullet 1" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Look again" })).toBeEnabled();
    expect(calls.filter((c) => c.path === "/api/rewrite/gaps")).toHaveLength(1);
    expect(previews(calls).at(-1)?.body).toMatchObject({ rewordings: { "b.acme.1": TWEAK }, terms: { "b.acme.1": ["TDD"] } });
  });

  it("forgets the saved work when the posting is cleared", async () => {
    mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = await tailorThenFill();
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit posting" }));
    await user.clear(screen.getByLabelText("Job posting"));
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("is unavailable when AI is off", async () => {
    mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    await tailorThenFill(false);
    expect(screen.getByRole("button", { name: "Fill missing terms" })).toBeDisabled();
  });
});

describe("TailorPage arranging", () => {
  const b = (id: string) => ({ id, variant_id: "v1", text: `Did ${id}.` });
  const ENTRIES = [
    { id: "exp.acme", kind: "experience" as const, title: "Engineer", org: "Acme", bullets: [b("b.acme.1"), b("b.acme.2")] },
    { id: "proj.x", kind: "project" as const, title: "X", org: null, bullets: [b("b.x.1")] },
    { id: "proj.y", kind: "project" as const, title: "Y", org: null, bullets: [b("b.y.1")] },
  ];
  const Z: LeftOut = { id: "proj.z", kind: "project", entry_id: null, title: "Z", reason: "limit" };

  /** A server that follows the arrangement the way the real one does. */
  const preview = (body: unknown) => {
    const arrangement = (body as { arrangement?: Arrangement }).arrangement ?? NO_ARRANGEMENT;
    const kept = arrangement.kept.includes("proj.z");
    const entries = arrangeEntries(
      kept ? [...ENTRIES, { id: "proj.z", kind: "project" as const, title: "Z", org: null, bullets: [b("b.z.1")] }] : ENTRIES,
      arrangement,
    );
    return { body: { ...tailored, entries, left_out: [...leftOutNow([], arrangement, ENTRIES), ...(kept ? [] : [Z])] } };
  };

  it("moves bullets and projects, leaves out and puts back, and exports the arrangement", async () => {
    const calls = mockApi({
      "POST /api/tailor/preview": preview,
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/applications": { status: 201, body: { id: "x", pdf_filename: "R.pdf", pages: 1, tailored: true } },
    });
    const previews = () => calls.filter((c) => c.path === "/api/tailor/preview");
    const lastArrangement = () => (previews().at(-1)?.body as { arrangement?: Arrangement }).arrangement;
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), POSTING);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    const projectTitles = () => screen.getAllByRole("heading", { level: 5 }).map((h) => h.textContent);
    expect(projectTitles()).toEqual(["Engineer", "X", "Y"]);
    expect(screen.getByText("Over a limit", { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Move Engineer" })).not.toBeInTheDocument();

    // Two quick moves cost one rebuild, and show at once.
    const before = previews().length;
    screen.getAllByRole("button", { name: "Move bullet" })[0]!.focus();
    await user.keyboard("{ArrowDown}");
    screen.getByRole("button", { name: "Move Y" }).focus();
    await user.keyboard("{ArrowUp}");
    expect(projectTitles()).toEqual(["Engineer", "Y", "X"]);
    expect(screen.getByText("Did b.acme.2.").compareDocumentPosition(screen.getByText("Did b.acme.1."))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await waitFor(() => expect(previews().length).toBe(before + 1), { timeout: ARRANGE_DELAY_MS + 1000 });
    expect(lastArrangement()).toEqual({
      projects: ["proj.y", "proj.x"],
      bullets: { "exp.acme": ["b.acme.2", "b.acme.1"] },
      hidden: [],
      kept: [],
    });
    await screen.findByRole("button", { name: "Tailor" });

    await user.click(screen.getByRole("button", { name: "Leave out X" }));
    expect(screen.getByText("Left out by you", { exact: false })).toBeInTheDocument();
    await waitFor(() => expect(lastArrangement()?.hidden).toEqual(["proj.x"]), { timeout: ARRANGE_DELAY_MS + 1000 });
    await screen.findByRole("button", { name: "Tailor" });

    const zRow = screen.getByText("Z").closest("li")!;
    await user.click(within(zRow).getByRole("button", { name: "Put back" }));
    await waitFor(() => expect(lastArrangement()?.kept).toEqual(["proj.z"]), { timeout: ARRANGE_DELAY_MS + 1000 });
    await screen.findByRole("button", { name: "Tailor" });
    expect(projectTitles()).toEqual(["Engineer", "Y", "Z"]);

    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByRole("button", { name: "Download R.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject({ arrangement: { kept: ["proj.z"] } });

    expect(screen.getByRole("heading", { name: "Application saved" })).toBeInTheDocument();
    expect(screen.getByLabelText("Job posting")).toHaveValue("");
  });

  it("keeps the arrangement across a reload", async () => {
    const arrangement = { projects: ["proj.y"], bullets: {}, hidden: [], kept: [] };
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        posting: POSTING, maxBullets: "", maxProjects: "", fitOnePage: true,
        company: { value: "", typed: false }, role: { value: "", typed: false }, tailored: true,
        gaps: null, ticked: [], baseSkills: {}, bulletEdits: {}, skillEdits: {}, wordings: {}, skillLabels: {}, places: {},
        arrangement,
      }),
    );
    const calls = mockApi({ "POST /api/tailor/preview": preview, "POST /api/tailor/pdf": fittedPdf });
    render(<TailorPage aiAvailable={false} />);
    await screen.findByText("Fits on one page");
    expect(calls[0]?.body).toMatchObject({ arrangement });
    localStorage.removeItem(DRAFT_KEY);
  });
});
