import type { EventKind, StatusSuggestion } from "../api/types";
import { describeWhen, EVENT_KIND_LABELS, STATUS_LABELS } from "../pages/milestones";

/** The milestone a dated suggestion adds when accepted (as the backend's MILESTONE). */
const MILESTONE: Partial<Record<StatusSuggestion["status"], EventKind>> = {
  assessment: "assessment",
  interviewing: "interview",
  offer: "offer_deadline",
};

function milestoneOf(suggestion: StatusSuggestion, today: string): string | null {
  const kind = MILESTONE[suggestion.status];
  if (!suggestion.event_date || !kind) return null;
  const when = describeWhen({ date: suggestion.event_date, time: suggestion.event_time ?? null }, today);
  return `${EVENT_KIND_LABELS[kind]}: ${when}`;
}

interface Props {
  suggestion: StatusSuggestion;
  today: string;
  saving: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}

/**
 * A status pal read in an email, offered under the application's status like the milestone hint.
 * pal's reason is plain text written from someone else's email: shown, never trusted, and nothing
 * changes until the user picks "Set to".
 */
export function MailHint({ suggestion, today, saving, onAccept, onDismiss }: Props) {
  const label = STATUS_LABELS[suggestion.status];
  const what = `${suggestion.role} at ${suggestion.company}`;
  const when = describeWhen({ date: suggestion.email_date, time: null }, today);
  const milestone = milestoneOf(suggestion, today);
  return (
    <span className="status-hint mail-hint">
      <span className="muted mail-hint-reason" title={suggestion.reason}>
        Email {when}: {suggestion.reason}
      </span>{" "}
      {milestone && <span className="mail-hint-date">{milestone}</span>}{" "}
      <a className="small-link" href={suggestion.gmail_url} target="_blank" rel="noopener noreferrer">
        Open email ↗
      </a>{" "}
      <button
        type="button"
        className="link"
        disabled={saving}
        aria-label={`Set ${what} to ${label}`}
        title={milestone ? `Also adds it to the milestones (${milestone})` : undefined}
        onClick={onAccept}
      >
        Set to {label}
      </button>
      <button
        type="button"
        className="status-hint-dismiss"
        disabled={saving}
        aria-label={`Dismiss the ${label} suggestion from your mail for ${what}`}
        title="Dismiss"
        onClick={onDismiss}
      >
        ×
      </button>
    </span>
  );
}
