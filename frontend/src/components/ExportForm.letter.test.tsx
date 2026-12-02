import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ApplicationRecord, CoverLetter } from "../api/types";
import { mockApi } from "../test/mockApi";
import { ExportForm } from "./ExportForm";

const LETTER: CoverLetter = {
  greeting: "Dear Hiring Manager,",
  paragraphs: [{ text: "I'd like to join Initech.", evidence: [] }],
  closing: "Sincerely,",
};
const RECORD = {
  id: "2026-12-01_initech_backend-developer",
  pages: 1,
  pdf_filename: "Alex-Example-Resume.pdf",
  letter_filename: "Alex-Example-Cover-Letter.pdf",
} as ApplicationRecord;

function form(extra: Partial<Parameters<typeof ExportForm>[0]> = {}) {
  const noop = () => {};
  return (
    <ExportForm
      posting="Backend Developer at Initech"
      options={{ max_bullets_per_entry: null, max_projects: null }}
      fitOnePage
      company="Initech"
      role="Backend Developer"
      onCompanyChange={noop}
      onRoleChange={noop}
      pay=""
      onPayChange={noop}
      jobUrl=""
      onJobUrlChange={noop}
      {...extra}
    />
  );
}

describe("ExportForm with a cover letter", () => {
  it("sends the letter and offers both PDFs", async () => {
    const calls = mockApi({ "POST /api/applications": { status: 201, body: RECORD } });
    render(form({ coverLetter: LETTER }));
    expect(screen.getByRole("heading")).toHaveTextContent("Save application and PDFs");
    await userEvent.click(screen.getByRole("button", { name: "Save application" }));
    expect(await screen.findByRole("button", { name: /Alex-Example-Cover-Letter.pdf/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Alex-Example-Resume.pdf/ })).toBeInTheDocument();
    expect(calls[0]?.body).toMatchObject({ cover_letter: LETTER });
  });

  it("won't save while the letter fails its check", () => {
    mockApi({});
    render(form({ coverLetter: LETTER, letterProblem: "1 paragraph says more than your profile backs up." }));
    expect(screen.getByRole("button", { name: "Save application" })).toBeDisabled();
    expect(screen.getByText(/1 paragraph says more/)).toBeInTheDocument();
  });

  it("sends no letter when there is none", async () => {
    const calls = mockApi({ "POST /api/applications": { status: 201, body: { ...RECORD, letter_filename: null } } });
    render(form());
    await userEvent.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByRole("heading", { name: "Application saved" });
    expect(calls[0]?.body).not.toHaveProperty("cover_letter");
    expect(screen.queryByText(/Cover-Letter/)).not.toBeInTheDocument();
  });
});
