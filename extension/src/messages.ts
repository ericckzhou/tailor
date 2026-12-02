/** What the popup asks the background worker, and what comes back. */
import type { FillReport, LeftField } from "./page/fill";

export interface Application {
  id: string;
  company: string;
  role: string;
  date: string;
  job_url: string | null;
  tracking_url: string | null;
  status: string;
  pdf_filename: string | null;
  letter_filename: string | null;
}

export interface PageContext {
  title: string;
  company: string;
  matches: Application[];
  recent: Application[];
}

export interface FillOptions {
  applicationId: string | null;
  attachResume: boolean;
  attachLetter: boolean;
}

/** One fill across all of a tab's frames; ``left`` fields carry the frame they're in. */
export interface TabReport extends Omit<FillReport, "left"> {
  left: (LeftField & { frameId: number })[];
}

export type Request =
  | { type: "hello" }
  | { type: "context"; tabId: number }
  | { type: "capture"; tabId: number }
  | { type: "fill"; tabId: number; options: FillOptions }
  | { type: "match"; tabId: number; fields: TabReport["left"] }
  | { type: "draft"; tabId: number; fields: TabReport["left"]; job: DraftJob }
  | { type: "drafts"; tabId: number }
  | { type: "checkDraft"; tabId: number; id: string; text: string }
  | { type: "fillDraft"; tabId: number; id: string; text: string }
  | { type: "keepDraft"; tabId: number; id: string; text: string }
  | { type: "clearDrafts"; tabId: number };

/** The job the form is for: the picked application, else what the page shows. */
export interface DraftJob {
  applicationId: string | null;
  company: string;
  role: string;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
