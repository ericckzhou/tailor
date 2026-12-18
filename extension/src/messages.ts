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

/** Documents staged in Tailor for one job, not yet sent (``GET /api/ext/attempts``). */
export interface AttachmentInfo { filename: string; sha256: string; bytes: number }
export type ExpectedAttachments = Partial<Record<"resume" | "cover_letter", AttachmentInfo>>;

export interface StagedAttempt {
  id: string;
  state: string;
  generation: number;
  manifest_sha256?: string;
  manifest?: {
    company: string;
    role: string;
    job_url: string | null;
    date: string;
    resume: AttachmentInfo;
    letter: AttachmentInfo | null;
  };
}

/** What Tailor attached in one tab: the staged attempt and the exact generation, recorded when it went on. */
export interface Attached {
  documentId: string;
  url: string;
  expected: ExpectedAttachments;
  reviewToken?: string;
  attemptId: string;
  generation: number;
  manifest_sha256: string;
  company: string;
  role: string;
}

export interface PageContext {
  title: string;
  company: string;
  matches: Application[];
  recent: Application[];
  /** Staged applications whose files may go onto a form, and the one this page's job is exactly (or null). */
  attempts: StagedAttempt[];
  attemptMatch: string | null;
  /** The staged documents Tailor attached in this tab, which "I submitted this" records as sent. */
  attached: Attached | null;
  canConfirm: boolean;
  /** The posting's location line; "" when the page doesn't say. */
  place: string;
  /** The countries the user keeps work answers for, and which of them the job is in ("" when unknown). */
  countries: string[];
  jobCountry: string;
}

export interface FillOptions {
  applicationId: string | null;
  /** A staged application's files instead of a saved one's. */
  attempt?: { id: string; generation: number } | null;
  /** A work-rights country, ``ELSEWHERE``, or "" to leave the work questions for the user. */
  jobCountry: string;
  attachResume: boolean;
  attachLetter: boolean;
  /** Keep filling each new step of the form (and the page again after a reload) until the user stops it. */
  follow: boolean;
  /** Save the short answers the user types into the form, for later forms. */
  autosave: boolean;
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
  | { type: "review" | "confirm"; tabId: number; documentId: string };

/**
 * What the page itself may ask: to stop following the form (the checklist's Stop), to save an answer the
 * user gave, to say the auto-fill's files went on, or to record the attached documents as sent (the
 * checklist's "I submitted this"). The last two carry nothing: the background uses what it recorded.
 */
export type PageRequest =
  | { type: "stopFollowing" }
  | { type: "saveAnswer"; question: string; answer: string }
  | { type: "attached"; names: string[]; sessionId: string }
  | { type: "confirmSubmitted" };

/** The job the form is for: the picked application, else what the page shows. */
export interface DraftJob {
  applicationId: string | null;
  company: string;
  role: string;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
