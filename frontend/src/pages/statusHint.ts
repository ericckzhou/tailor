/**
 * A suggested status from an application's milestones: an interview on the calendar while the
 * status still says Applied hints at Interviewing. The page only offers it; the user applies it.
 */
import type { ApplicationStatus, CalendarEvent, EventKind } from "../api/types";

/** The open stages in order; a hint only ever moves forward along them. */
const STAGES: readonly ApplicationStatus[] = ["applied", "assessment", "interviewing", "offer"];

const IMPLIES: Partial<Record<EventKind, ApplicationStatus>> = {
  assessment: "assessment",
  interview: "interviewing",
  offer_deadline: "offer",
};

export interface StatusHint {
  status: ApplicationStatus;
  /** The milestone that implies it. */
  because: CalendarEvent;
}

/** The furthest stage the application's milestones imply, when it is ahead of ``status``. */
export function suggestStatus(
  events: readonly CalendarEvent[],
  applicationId: string,
  status: ApplicationStatus,
): StatusHint | null {
  const current = STAGES.indexOf(status);
  if (current === -1) return null; // rejected or withdrawn: the user closed it
  let best: StatusHint | null = null;
  for (const e of events) {
    if (e.application_id !== applicationId) continue;
    const implied = IMPLIES[e.kind];
    if (!implied) continue;
    const stage = STAGES.indexOf(implied);
    if (stage <= current) continue;
    if (best === null || stage > STAGES.indexOf(best.status) || (implied === best.status && e.date < best.because.date)) {
      best = { status: implied, because: e };
    }
  }
  return best;
}

export const DISMISSED_KEY = "tailor.statusHints.dismissed";

function hintKey(applicationId: string, status: ApplicationStatus): string {
  return `${applicationId}:${status}`;
}

export function loadDismissed(): ReadonlySet<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

export function isDismissed(dismissed: ReadonlySet<string>, applicationId: string, status: ApplicationStatus): boolean {
  return dismissed.has(hintKey(applicationId, status));
}

/** Remember that this hint was turned down; a later, further stage still shows. Best effort. */
export function dismiss(dismissed: ReadonlySet<string>, applicationId: string, status: ApplicationStatus): ReadonlySet<string> {
  const next = new Set(dismissed).add(hintKey(applicationId, status));
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next]));
  } catch {
    // Storage blocked or full: the hint stays hidden until the page reloads.
  }
  return next;
}
