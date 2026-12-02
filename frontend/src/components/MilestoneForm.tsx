import { type FormEvent, useState } from "react";
import { EVENT_KINDS, type EventInput, type EventKind } from "../api/types";
import { EVENT_KIND_LABELS } from "../pages/milestones";

interface MilestoneFormProps {
  initial?: EventInput;
  /** Date the form starts on when adding. */
  defaultDate: string;
  busy: boolean;
  submitLabel: string;
  onSubmit: (input: EventInput) => void;
  onCancel?: () => void;
}

function orNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Add or edit one milestone. Leaving the time empty makes it all day. */
export function MilestoneForm({ initial, defaultDate, busy, submitLabel, onSubmit, onCancel }: MilestoneFormProps) {
  const [kind, setKind] = useState<EventKind>(initial?.kind ?? "interview");
  const [date, setDate] = useState(initial?.date ?? defaultDate);
  const [time, setTime] = useState(initial?.time ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!date) return;
    onSubmit({
      kind,
      date,
      time: orNull(time),
      title: orNull(title),
      notes: orNull(notes),
    });
  }

  return (
    <form className="milestone-form" onSubmit={submit}>
      <label>
        Type
        <select value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
          {EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {EVENT_KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Date
        <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label>
        Time<span className="field-optional"> (empty for all day)</span>
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </label>
      <label className="milestone-title">
        Title<span className="field-optional"> (optional)</span>
        <input maxLength={200} value={title} placeholder="e.g. Onsite with the team" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="milestone-notes">
        Notes<span className="field-optional"> (optional)</span>
        <textarea maxLength={4000} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="row milestone-buttons">
        <button type="submit" className="small primary" disabled={busy || !date}>
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="small" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
