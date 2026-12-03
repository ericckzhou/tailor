import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { LetterDraft, ParagraphCheck } from "../api/types";
import { mockApi } from "../test/mockApi";
import { CoverLetterCard, letterProblem, type LetterState } from "./CoverLetterCard";

const OK: ParagraphCheck = { ok: true, violations: [], unknown_evidence: [] };
const BAD: ParagraphCheck = {
  ok: false,
  violations: [{ kind: "metric", value: "90%", message: "states '90%', which is not a recorded number for the experience this paragraph cites" }],
  unknown_evidence: [],
};
const DRAFT: LetterDraft = {
  model: "claude-opus-5-5",
  letter: {
    greeting: "Dear Hiring Manager,",
    paragraphs: [
      { text: "I'd like to join Initech.", evidence: [] },
      { text: "At Acme I cut report time by 35%.", evidence: ["b.acme.1"] },
    ],
    closing: "Sincerely,",
  },
  checks: [OK, OK],
  filename: "Alex-Example-Cover-Letter.pdf",
};
const EDITS = { rewordings: {}, skills: {}, terms: { "b.acme.1": ["FastAPI"] } };

function Harness({ initial = null, aiAvailable = true }: { initial?: LetterState | null; aiAvailable?: boolean }) {
  const [state, setState] = useState<LetterState | null>(initial);
  return (
    <>
      <CoverLetterCard
        posting="Backend Developer at Initech"
        options={{ max_bullets_per_entry: null, max_projects: null }}
        edits={EDITS}
        company="Initech"
        role="Backend Developer"
        aiAvailable={aiAvailable}
        busy={false}
        where={new Map([["b.acme.1", "Acme, bullet 1"]])}
        state={state}
        onChange={setState}
      />
      <output data-testid="problem">{letterProblem(state) ?? "none"}</output>
    </>
  );
}

describe("CoverLetterCard", () => {
  it("lets the AI read the posting unless unchecked", async () => {
    const calls = mockApi({ "POST /api/letter/draft": { body: DRAFT } });
    render(<Harness />);
    const write = screen.getByRole("button", { name: "Write cover letter" });
    const consent = screen.getByRole("checkbox", { name: /read the job posting/ });
    expect(consent).toBeChecked();
    expect(write).toBeEnabled();
    await userEvent.click(consent);
    expect(write).toBeDisabled();
    await userEvent.click(consent);
    await userEvent.type(screen.getByLabelText(/Anything to add/), "keep it short");
    await userEvent.click(write);
    expect(await screen.findByDisplayValue("I'd like to join Initech.")).toBeInTheDocument();
    expect(calls[0]?.body).toMatchObject({
      posting: "Backend Developer at Initech",
      company: "Initech",
      role: "Backend Developer",
      instruction: "keep it short",
      send_posting: true,
      terms: EDITS.terms,
    });
    expect(screen.getByText(/Every paragraph checks out/)).toBeInTheDocument();
    expect(screen.getByText(/Draws on Acme, bullet 1/)).toBeInTheDocument();
    expect(screen.getByTestId("problem")).toHaveTextContent("none");
  });

  it("is off when no AI is available", () => {
    mockApi({});
    render(<Harness aiAvailable={false} />);
    expect(screen.getByRole("button", { name: "Write cover letter" })).toBeDisabled();
    expect(screen.getByText(/Choose Claude or a local model/)).toBeInTheDocument();
  });

  it("checks an edited paragraph again and shows what it can't back up", async () => {
    const calls = mockApi({ "POST /api/letter/check": { body: { checks: [OK, BAD] } } });
    render(<Harness initial={{ model: DRAFT.model, letter: DRAFT.letter, checks: DRAFT.checks, include: true }} />);
    const second = screen.getByDisplayValue("At Acme I cut report time by 35%.");
    fireEvent.change(second, { target: { value: "At Acme I cut report time by 90%." } });
    expect(screen.getByTestId("problem")).toHaveTextContent(/check/i);
    fireEvent.blur(second);
    expect(await screen.findByText(/which is not a recorded number/)).toBeInTheDocument();
    expect(calls[0]?.body).toMatchObject({ company: "Initech", role: "Backend Developer", terms: EDITS.terms, skills: {} });
    expect((calls[0]?.body as { letter: { paragraphs: { text: string }[] } }).letter.paragraphs[1]?.text).toBe(
      "At Acme I cut report time by 90%.",
    );
    expect(screen.getByTestId("problem")).toHaveTextContent(/1 paragraph/);
  });

  it("says how to fix a paragraph that names technologies nothing backs", async () => {
    const tech: ParagraphCheck = {
      ok: false,
      violations: [{ kind: "tech", value: "Agile", message: "mentions Agile, which the experience this paragraph cites does not claim" }],
      unknown_evidence: [],
    };
    const both = [tech, { ...BAD, violations: [...BAD.violations, ...tech.violations] }];
    render(<Harness initial={{ model: DRAFT.model, letter: DRAFT.letter, checks: both, include: true }} />);
    expect(screen.getByText(/doesn't draw on any of your experience/)).toBeInTheDocument();
    expect(screen.getAllByText(/add it under Skills on the Profile tab/)).toHaveLength(2);
    expect(screen.getAllByText(/Remove what is flagged/)).toHaveLength(2);
  });

  it("saves the letter as a PDF under its suggested name", async () => {
    const calls = mockApi({ "POST /api/letter/pdf": { raw: "%PDF-1.5" } });
    const write = vi.fn(async () => undefined);
    const picker = vi.fn(async () => ({ createWritable: async () => ({ write, close: async () => undefined }) }));
    vi.stubGlobal("showSaveFilePicker", picker);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const filename = "Alex-Example-Cover-Letter.pdf";
    render(<Harness initial={{ model: DRAFT.model, filename, letter: DRAFT.letter, checks: DRAFT.checks, include: true }} />);
    expect(screen.queryByRole("button", { name: /Preview/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save PDF" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: filename }));
    expect(calls[0]?.body).toMatchObject({ letter: DRAFT.letter, company: "Initech" });
  });

  it("can be left out of the application or removed", async () => {
    mockApi({});
    render(<Harness initial={{ model: DRAFT.model, letter: DRAFT.letter, checks: [OK, BAD], include: true }} />);
    expect(screen.getByTestId("problem")).not.toHaveTextContent("none");
    await userEvent.click(screen.getByRole("checkbox", { name: /Send it with this application/ }));
    expect(screen.getByTestId("problem")).toHaveTextContent("none");
    await userEvent.click(screen.getByRole("button", { name: "Remove letter" }));
    await waitFor(() => expect(screen.queryByDisplayValue("I'd like to join Initech.")).not.toBeInTheDocument());
  });
});

describe("letterProblem", () => {
  it("is null without a letter to send", () => {
    expect(letterProblem(null)).toBeNull();
    expect(letterProblem({ model: "m", letter: DRAFT.letter, checks: [BAD, BAD], include: false })).toBeNull();
  });

  it("names unchecked and failing paragraphs", () => {
    expect(letterProblem({ model: "m", letter: DRAFT.letter, checks: [OK, null], include: true })).toMatch(/check/i);
    expect(letterProblem({ model: "m", letter: DRAFT.letter, checks: [BAD, BAD], include: true })).toMatch(/2 paragraphs/);
  });
});
