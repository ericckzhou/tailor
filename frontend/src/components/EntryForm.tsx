import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import type { BankEntry, NewExperience, NewProject } from "../api/types";
import { DatesFields, datesPayload, datesReady, initialDates } from "./DatesFields";
import { ErrorNotice } from "./Notice";

export type EntryKind = "experience" | "project";

export type EntrySubmission = { kind: "experience"; data: NewExperience } | { kind: "project"; data: NewProject };

interface Props {
  kind: EntryKind;
  /** Edit this entry's details instead of adding a new one; its bullets are edited separately. */
  initial?: BankEntry;
  onSubmit: (entry: EntrySubmission) => Promise<void>;
  onCancel?: () => void;
  /** With `id`: a submit button outside the form marked `data-done` saves any changed details, then calls this. */
  id?: string;
  onDone?: () => void;
}

/** One bullet per non-empty line; a leading "-", "*" or "•" is dropped. */
export function splitBullets(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);
}

export function splitList(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function EntryForm({ kind, initial, onSubmit, onCancel, id, onDone }: Props) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [org, setOrg] = useState(initial?.org ?? "");
  const [location, setLocation] = useState(initial?.location ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [tech, setTech] = useState(initial?.tech.join(", ") ?? "");
  const [dates, setDates] = useState(initialDates(initial));
  const [bullets, setBullets] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isProject = kind === "project";
  const editing = initial !== undefined;
  const ready = title.trim() && datesReady(dates) && (isProject || org.trim());

  const submission = (): EntrySubmission => {
    const common = { ...datesPayload(dates), bullets: splitBullets(bullets) };
    return isProject
      ? { kind: "project", data: { ...common, name: title, url: url.trim() || null, tech: splitList(tech) } }
      : { kind: "experience", data: { ...common, title, company: org, location: location.trim() || null } };
  };
  const [saved, setSaved] = useState(() => JSON.stringify(submission()));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const done = (event.nativeEvent as SubmitEvent).submitter?.hasAttribute("data-done") ?? false;
    if (!ready) return;
    const entry = submission();
    if (done && JSON.stringify(entry) === saved) return onDone?.();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(entry);
      setSaved(JSON.stringify(entry));
      if (done) onDone?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      id={id}
      className={editing ? "entry-details" : "card entry-form"}
      onSubmit={submit}
      aria-label={editing ? `Details of ${initial.title}` : isProject ? "New project" : "New experience"}
    >
      {!editing && (
        <div className="card-head">
          <h3>{isProject ? "Add a project" : "Add experience"}</h3>
          <p className="hint">
            Write bullets the way you'd want them printed. Their numbers, technologies and lead verb become the facts
            any later rewording is checked against.
          </p>
        </div>
      )}
      <div className="grid">
        <label>
          {isProject ? "Project name" : "Job title"}
          <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} />
        </label>
        {isProject ? (
          <>
            <label>
              Link (optional)
              <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" maxLength={300} />
            </label>
            <label>
              Technologies (comma separated)
              <input value={tech} onChange={(e) => setTech(e.target.value)} placeholder="Python, React, PostgreSQL" />
            </label>
          </>
        ) : (
          <>
            <label>
              Company
              <input value={org} onChange={(e) => setOrg(e.target.value)} required maxLength={120} />
            </label>
            <label>
              Location <span className="optional-note">(optional)</span>
              <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="Toronto, ON" />
            </label>
          </>
        )}
      </div>
      <DatesFields value={dates} onChange={setDates} />
      {!editing && (
        <>
          <label className="entry-bullets">
            Bullets (one per line)
            <textarea
              rows={5}
              value={bullets}
              onChange={(e) => setBullets(e.target.value)}
              placeholder={"Built a Redis cache that cut API latency by 40%.\nLed a team of 3 to ship the React dashboard."}
            />
          </label>
          <p className="hint">Use **double asterisks** for bold.</p>
        </>
      )}
      <ErrorNotice error={error} />
      <div className="row">
        <button type="submit" className={editing ? "small" : "primary"} disabled={busy || !ready}>
          {busy ? "Saving…" : editing ? "Save details" : isProject ? "Add project" : "Add experience"}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
