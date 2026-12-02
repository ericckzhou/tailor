import { describe, expect, it } from "vitest";
import type { QueueItem } from "../api/types";
import { preparedWork } from "./preparedWork";

const CHECK = { ok: true, violations: [], unknown_evidence: [] };
const FILL = { term: "Kubernetes", required: false, supported: true, reason: "", evidence: [], skill: null, bullets: [] };

function item(over: Partial<QueueItem> = {}): QueueItem {
  return {
    id: "q_ready00001",
    added_at: "2026-12-02T10:00:00+00:00",
    company: "Initech",
    role: "Backend Developer",
    job_url: null,
    posting: "We need Go.",
    application_id: null,
    applied_at: null,
    prep_status: "ready",
    prep: {
      model: "opus",
      gaps: [FILL],
      letter: { greeting: "Dear Initech,", paragraphs: [{ text: "I build APIs.", evidence: [] }], closing: "Best," },
      letter_checks: [CHECK],
      letter_filename: "Jane-Doe-Cover-Letter-Initech.pdf",
      answers: [
        { question: "Why us?", text: "Billing.", reason: "", saved_question: "" },
        { question: "Start date?", text: "", reason: "Yours to say.", saved_question: "" },
      ],
      notes: [],
    },
    ...over,
  };
}

describe("preparedWork", () => {
  it("turns a ready prep into the Tailor tab's gaps, letter and a summary", () => {
    const work = preparedWork(item());
    expect(work?.gaps).toEqual({ model: "opus", terms: [FILL] });
    expect(work?.letter).toMatchObject({ model: "opus", filename: "Jane-Doe-Cover-Letter-Initech.pdf", checks: [CHECK], include: true });
    expect(work?.summary).toBe(
      "Prepared for you: 1 missing term to tick below, a cover letter to read, 1 answer the extension puts into the form.",
    );
  });

  it("says which steps were not done", () => {
    const work = preparedWork(item({ prep: { model: "opus", gaps: [], letter: null, answers: [], notes: ["Cover letter: the AI took too long"] } }));
    expect(work?.gaps).toBeNull();
    expect(work?.letter).toBeNull();
    expect(work?.summary).toBe("Prepared for you: nothing needed drafting. Not done: Cover letter: the AI took too long.");
  });

  it("leaves a letter with missing checks to be checked again", () => {
    const work = preparedWork(item({ prep: { ...item().prep, letter_checks: [] } }));
    expect(work?.letter?.checks).toEqual([null]);
  });

  it("is null until the prep is ready", () => {
    expect(preparedWork(item({ prep_status: "preparing" }))).toBeNull();
    expect(preparedWork(item({ prep: null }))).toBeNull();
  });
});
