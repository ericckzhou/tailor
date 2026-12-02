import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueueItem } from "../api/types";
import { tailored } from "../test/fixtures";
import { mockApi, type Reply } from "../test/mockApi";
import { TailorPage } from "./TailorPage";

const fittedPdf: Reply = {
  raw: "%PDF",
  headers: { "content-type": "application/pdf", "x-tailor-pages": "1", "x-tailor-fits": "true", "x-tailor-options": "{}" },
};

const READY: QueueItem = {
  id: "q_ready00001",
  added_at: "2026-12-02T10:00:00+00:00",
  company: "Initech",
  role: "Backend Developer",
  job_url: "https://jobs.lever.co/initech/1",
  posting: "Backend Developer\nInitech\n\nRequirements: FastAPI",
  application_id: null,
  applied_at: null,
  prep_status: "ready",
  prep: {
    model: "opus",
    gaps: [{ term: "Kubernetes", required: false, supported: false, reason: "Not in your resume.", evidence: [], skill: null, bullets: [] }],
    letter: { greeting: "Dear Initech team,", paragraphs: [{ text: "I built billing APIs at Acme.", evidence: [] }], closing: "Best," },
    letter_checks: [{ ok: true, violations: [], unknown_evidence: [] }],
    letter_filename: "Jane-Doe-Cover-Letter-Initech.pdf",
    answers: [],
    notes: [],
  },
};

beforeEach(() => {
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

describe("TailorPage with a prepared job", () => {
  it("loads what was prepared and tailors it without asking the AI", async () => {
    window.history.replaceState(null, "", "#tailor/queue/q_ready00001");
    const calls = mockApi({
      "GET /api/queue/q_ready00001": { body: READY },
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": fittedPdf,
    });
    render(<TailorPage aiAvailable={true} />);
    expect(await screen.findByText(/Prepared for you: 1 missing term to tick below, a cover letter to read\./)).toBeInTheDocument();
    await screen.findByText("Fits on one page");
    expect(screen.getByDisplayValue("I built billing APIs at Acme.")).toBeInTheDocument();
    expect(screen.getAllByText(/Kubernetes/).length).toBeGreaterThan(0);
    await waitFor(() => expect(calls.some((c) => c.path === "/api/tailor/preview")).toBe(true));
    expect(calls.some((c) => c.path === "/api/tailor/gaps" || c.path === "/api/letter/draft")).toBe(false);
  });
});
