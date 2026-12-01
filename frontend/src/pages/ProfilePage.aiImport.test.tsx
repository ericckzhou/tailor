import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_KEY } from "../components/aiImport/state";
import { bank, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { ProfilePage } from "./ProfilePage";

const TEX = "\\name{Jane Doe}\nChess\n";
const summary = {
  name: "Jane Doe",
  counts: { experience: 0, projects: 0, bullets: 0, skill_categories: 0 },
  experience_years: 0,
  experience_undated: 0,
};
const draft = { header: { name: { tex: "Jane Doe", src: ["p0"] }, email: null, phone: null, location: null, links: [] }, sections: [] };
const pieces = [
  { id: "p0", start: 0, end: 15, kind: "content", visible: "Jane Doe" },
  { id: "p1", start: 16, end: 21, kind: "content", visible: "Chess" },
];
const seg = (start: number, end: number, status: string, extra: object = {}) => ({
  start,
  end,
  status,
  piece: null,
  path: null,
  id: null,
  text: "",
  ...extra,
});
const segments = (leftover: "leftover" | "excluded") => [
  seg(0, 6, "formatting", { piece: "p0" }),
  seg(6, 14, "mapped", { piece: "p0", path: "header.name" }),
  seg(14, 16, "formatting"),
  seg(16, 21, leftover, { piece: "p1", id: "left:16-21", text: "Chess" }),
  seg(21, 22, "formatting"),
];
const notReady = {
  pieces,
  segments: segments("leftover"),
  flags: [],
  ready: false,
  errors: ["source text not mapped or excluded: 'Chess'"],
};
const ready = { pieces, segments: segments("excluded"), flags: [], ready: true, errors: [] };
const TOKEN = "a".repeat(64);
const texFile = () => new File([TEX], "cv.tex", { type: "text/plain" });

describe("ProfilePage AI import", () => {
  afterEach(() => sessionStorage.clear());

  it("offers AI import for a file it can't read, asks first, then approves once the server says ready", async () => {
    let exists = false;
    const calls = mockApi({
      "GET /api/profile": () => ({
        body: exists
          ? { exists: true, summary, profile_version: VERSION, pdf_filename: "x.pdf", ai_import_available: true }
          : { exists: false, ai_import_available: true },
      }),
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/import/preview": { status: 422, body: { detail: "no \\resumeSubheading entries found" } },
      "POST /api/profile/import/extract": { body: { draft, token: TOKEN, ...notReady } },
      "POST /api/profile/import/check": (body) => ({
        body: (body as { excluded: string[] }).excluded.includes("left:16-21") ? ready : notReady,
      }),
      "POST /api/profile/import/approve": () => {
        exists = true;
        return { status: 201, body: { profile_version: VERSION } };
      },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    await user.upload(await screen.findByLabelText("Resume .tex file"), texFile());

    expect(await screen.findByText(/sent to Anthropic/)).toBeInTheDocument();
    // The strict parser's complaint is a detail of the offer, not an error.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Import with AI" })).toHaveTextContent("no \\resumeSubheading entries found");
    expect(calls.some((c) => c.path === "/api/profile/import/extract")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Send to Anthropic and extract" }));

    expect(await screen.findByRole("heading", { name: "Review the import of cv.tex" })).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/api/profile/import/extract")?.body).toEqual({ tex: TEX, send_to_anthropic: true });
    const approve = screen.getByRole("button", { name: "Approve and import" });
    expect(approve).toBeDisabled();
    expect(screen.getByLabelText("Name")).toHaveValue("Jane Doe");
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null")?.token).toBe(TOKEN);

    await user.click(screen.getByRole("button", { name: "Exclude" }));
    await waitFor(() => expect(approve).toBeEnabled());
    await user.click(approve);

    expect(await screen.findByRole("button", { name: "Download PDF" })).toBeInTheDocument();
    const sent = calls.find((c) => c.path === "/api/profile/import/approve")?.body;
    expect(sent).toEqual({
      tex: TEX,
      original_draft: draft,
      draft,
      excluded: ["left:16-21"],
      accepted: [],
      token: TOKEN,
      expected_version: null,
      replacing: false,
    });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("does not offer AI import when the Claude CLI is unavailable", async () => {
    mockApi({
      "GET /api/profile": { body: { exists: false, ai_import_available: false } },
      "POST /api/profile/import/preview": { status: 422, body: { detail: "no \\resumeSubheading entries found" } },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    await user.upload(await screen.findByLabelText("Resume .tex file"), texFile());
    expect(await screen.findByRole("alert")).toHaveTextContent("resumeSubheading");
    expect(screen.queryByText(/sent to Anthropic/)).not.toBeInTheDocument();
  });

  it("resumes a review from this tab's session, re-checks it, and discards it on request", async () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        tex: TEX,
        fileName: "cv.tex",
        replacing: false,
        original: draft,
        draft,
        token: TOKEN,
        excluded: [],
        accepted: [],
      }),
    );
    const calls = mockApi({
      "GET /api/profile": { body: { exists: false, ai_import_available: true } },
      "POST /api/profile/import/check": { body: notReady },
    });
    const user = userEvent.setup();
    render(<ProfilePage />);
    expect(await screen.findByText("Chess", { selector: "q" })).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/profile/import/check")).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: "Import your resume" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Discard draft…" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("heading", { name: "Import your resume" })).toBeInTheDocument();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });
});
