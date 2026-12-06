/**
 * Screening questions: the free-text questions a form asks that no saved answer covers
 * ("Why do you want to work here?", "Describe a project you're proud of"). Tailor's AI
 * can draft these from the resume. A draft that passes its check goes into the form for the user to
 * read there; one that matched a starred answer waits for the user to put it in.
 */
import type { LeftField } from "./fill";

/** Opening words of a question that wants a written answer. */
const ASKING = /^(why|what|how|describe|tell|explain|share|give|walk|which|when|where|who|please\s+(describe|explain|tell|share))\b/i;
/**
 * Questions only the candidate can answer, not worth an AI call. Contact details and EEO questions
 * never get here: the label rules already know them.
 */
const PERSONAL =
  /salary|compensation|start\s*date|when\s+(can|could|would)\s+you\s+(start|begin|join)|your\s+availability|when\s+are\s+you\s+available|notice\s*period|sponsor|visa|authori[sz]|eligib|legally|citizen|permanent\s+resident|green\s*card|relocat|referred|referral/i;
const MIN_QUESTION = 12;

/** A field left for the user that reads as a question to write an answer to. */
export function isScreeningQuestion(field: Pick<LeftField, "kind" | "label" | "reason">): boolean {
  if (field.reason !== "unknown") return false; // a known answer the user hasn't saved: theirs to fill
  const label = field.label.trim();
  if (label.length < MIN_QUESTION || PERSONAL.test(label)) return false;
  if (field.kind === "textarea") return true;
  return field.kind === "text" && (label.endsWith("?") || ASKING.test(label));
}

export interface Check {
  ok: boolean;
  violations: { kind: string; value: string; message: string }[];
  unknown_evidence: string[];
}

/** One question with its draft, as the popup shows it and the user edits it. */
export interface DraftItem {
  /** The field's id on the page and the frame it is in. */
  id: string;
  frameId: number;
  question: string;
  maxLength: number | null;
  text: string;
  evidence: string[];
  /** Why the AI left it empty, when it did. */
  reason: string;
  check: Check;
  /** "filled" once it's in the form; "kept" (starred) while this text is saved to the answer bank. */
  filled: boolean;
  kept: boolean;
  /** Why a draft that passed wasn't put in the form, when it wasn't. */
  note: string;
  /** The saved question this answer is starred under: the one the AI matched, or this question once starred. */
  savedQuestion: string;
}

/** Drafts for one tab, kept while the popup is closed. */
export interface DraftState {
  url: string;
  /** When drafting began (ms); also tells one drafting run from the next. */
  started: number;
  status: "drafting" | "done" | "error";
  error: string;
  applicationId: string | null;
  company: string;
  role: string;
  usedPosting: boolean;
  items: DraftItem[];
}

export const DRAFTS_KEY = (tabId: number) => `drafts:${tabId}`;

/** "Fails the check: 80% isn't in the cited bullet" style lines for one draft. */
export function problems(check: Check): string[] {
  return [
    ...check.violations.map((v) => v.message),
    ...check.unknown_evidence.map((id) => `cites ${id}, which isn't in your profile`),
  ];
}

/** The state with one item changed; the rest untouched. */
export function withItem(state: DraftState, id: string, change: Partial<DraftItem>): DraftState {
  return { ...state, items: state.items.map((item) => (item.id === id ? { ...item, ...change } : item)) };
}
