import { useState, type FormEvent } from "react";
import type { EducationInput, EducationView } from "../api/types";
import { DatesFields, datesPayload, datesReady, formatDates, initialDates } from "./DatesFields";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { ConfirmDelete, splitLines, useAction } from "./useAction";

export interface EducationActions {
  add: (entry: EducationInput) => Promise<void>;
  save: (entryId: string, entry: EducationInput) => Promise<void>;
  remove: (entryId: string) => Promise<void>;
}

function EducationForm({
  initial,
  onSubmit,
  onCancel,
}: {
  initial?: EducationView;
  onSubmit: (entry: EducationInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [school, setSchool] = useState(initial?.school ?? "");
  const [degree, setDegree] = useState(initial?.degree ?? "");
  const [location, setLocation] = useState(initial?.location ?? "");
  const [dates, setDates] = useState(initialDates(initial));
  const [details, setDetails] = useState(initial?.details.join("\n") ?? "");
  const { busy, error, run } = useAction();
  const ready = school.trim() && degree.trim() && datesReady(dates);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    void run(() =>
      onSubmit({ school, degree, location: location.trim() || null, ...datesPayload(dates), details: splitLines(details) }),
    );
  };

  return (
    <form className={initial ? "entry-details" : "card entry-form"} onSubmit={submit} aria-label={initial ? `Details of ${initial.school}` : "New education"}>
      <div className="grid">
        <label>
          School
          <input value={school} onChange={(e) => setSchool(e.target.value)} required maxLength={120} />
        </label>
        <label>
          Degree
          <input value={degree} onChange={(e) => setDegree(e.target.value)} required maxLength={120} />
        </label>
        <label>
          Location <span className="optional-note">(optional)</span>
          <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} />
        </label>
      </div>
      <DatesFields value={dates} onChange={setDates} />
      <label className="entry-bullets">
        Details <span className="optional-note">(one per line: GPA, coursework, honours)</span>
        <textarea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="GPA: 3.8/4.0" />
      </label>
      <ErrorNotice error={error} />
      <div className="row">
        <button type="submit" className={initial ? "small" : "primary"} disabled={busy || !ready}>
          {busy ? "Saving…" : initial ? "Save details" : "Add education"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EducationCard({ entry, actions }: { entry: EducationView; actions: EducationActions }) {
  const [editing, setEditing] = useState(false);
  const dates = formatDates(entry);
  return (
    <article className="card entry-card" aria-label={entry.school}>
      <div className="card-head">
        <div>
          <h3>
            <Markup text={entry.school} />
          </h3>
          <p className="entry-meta">
            <span className="entry-org">
              <Markup text={entry.degree} />
            </span>
            {entry.location && <span>{entry.location}</span>}
            {dates && <span>{dates}</span>}
          </p>
        </div>
        <div className="row">
          <button type="button" className="small" onClick={() => setEditing(!editing)}>
            {editing ? "Close" : "Edit"}
          </button>
        </div>
      </div>
      {editing ? (
        <>
          <EducationForm
            initial={entry}
            onCancel={() => setEditing(false)}
            onSubmit={async (data) => {
              await actions.save(entry.id, data);
              setEditing(false);
            }}
          />
          <div className="row entry-danger">
            <ConfirmDelete label="Delete education" question="Delete this education entry?" onConfirm={() => actions.remove(entry.id)} />
          </div>
        </>
      ) : (
        entry.details.length > 0 && (
          <ul className="plain-lines">
            {entry.details.map((line, i) => (
              <li key={i}>
                <Markup text={line} />
              </li>
            ))}
          </ul>
        )
      )}
    </article>
  );
}

/** Education entries: printed as written, never tailored. */
export function EducationSection({ entries, actions }: { entries: EducationView[]; actions: EducationActions }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="bank-section">
      <div className="bank-section-head">
        <h3>Education</h3>
        <button type="button" className="small" onClick={() => setAdding(true)} disabled={adding}>
          + Add education
        </button>
      </div>
      {adding && (
        <EducationForm
          onCancel={() => setAdding(false)}
          onSubmit={async (data) => {
            await actions.add(data);
            setAdding(false);
          }}
        />
      )}
      {entries.length === 0 && !adding && <p className="hint">Nothing here yet.</p>}
      {entries.map((entry) => (
        <EducationCard key={entry.id} entry={entry} actions={actions} />
      ))}
    </div>
  );
}
