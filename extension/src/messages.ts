/** What the popup asks the background worker, and what comes back. */
import type { FillReport, LeftField } from "./page/fill";
import type { TypedAnswer } from "./page/learn";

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
  /** The posting's location line; "" when the page doesn't say. */
  place: string;
  /** The countries the user keeps work answers for, and which of them the job is in ("" when unknown). */
  countries: string[];
  jobCountry: string;
}

export interface FillOptions {
  applicationId: string | null;
  /** A work-rights country, ``ELSEWHERE``, or "" to leave the work questions for the user. */
  jobCountry: string;
  attachResume: boolean;
  attachLetter: boolean;
  /** Keep filling each new step of the form (and the page again after a reload) until the user stops it. */
  follow: boolean;
}

/** One fill across all of a tab's frames; ``left`` fields carry the frame they're in. */
export interface TabReport extends Omit<FillReport, "left"> {
  left: (LeftField & { frameId: number })[];
}

export type Request =
  | { type: "hello" }
  | { type: "context"; tabId: number }
  | { type: "capture"; tabId: number }
  | { type: "queue"; tabId: number }
  | { type: "fill"; tabId: number; options: FillOptions }
  | { type: "match"; tabId: number; fields: TabReport["left"]; jobCountry: string }
  | { type: "draft"; tabId: number; fields: TabReport["left"]; job: DraftJob }
  | { type: "drafts"; tabId: number }
  | { type: "fillDraft"; tabId: number; id: string; text: string }
  | { type: "keepDraft"; tabId: number; id: string }
  | { type: "unstarDraft"; tabId: number; id: string }
  | { type: "clearDrafts"; tabId: number }
  | { type: "typed"; tabId: number }
  | { type: "keepTyped"; answers: TypedAnswer[] };

/** What the page itself may ask: only to stop following the form, from the checklist's Stop. */
export type PageRequest = { type: "stopFollowing" };

/** The job the form is for: the picked application, else what the page shows. */
export interface DraftJob {
  applicationId: string | null;
  company: string;
  role: string;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
