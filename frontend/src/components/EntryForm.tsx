import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import type { NewExperience, NewProject } from "../api/types";
import { ErrorNotice } from "./Notice";

export type EntryKind = "experience" | "project";

interface Props {
  kind: EntryKind;
  onSubmit: (entry: { kind: "experience"; data: NewExperience } | { kind: "project"; data: NewProject }) => Promise<void>;
  onCancel: () => void;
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

export function EntryForm({ kind, onSubmit, onCancel }: Props) {
  const [title, setTitle] = useState("");
  const [org, setOrg] = useState("");
  const [location, setLocation] = useState("");
  const [url, setUrl] = useState("");
  const [tech, setTech] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [present, setPresent] = useState(false);
  const [bullets, setBullets] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isProject = kind === "project";
  const ready = title.trim() && start && (present || end) && (isProject || (org.trim() && location.trim()));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    const dates = { start, end: present ? "present" : end, bullets: splitBullets(bullets) };
    try {
      if (isProject) {
        await onSubmit({ kind: "project", data: { ...dates, name: title, url: url.trim() || null, tech: splitList(tech) } });
      } else {
        await onSubmit({ kind: "experience", data: { ...dates, title, company: org, location } });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card entry-form" onSubmit={submit} aria-label={isProject ? "New project" : "New experience"}>
      <div className="card-head">
        <h3>{isProject ? "Add a project" : "Add experience"}</h3>
        <p className="hint">
          Write bullets the way you'd want them printed. Their numbers, technologies and lead verb become the facts any
          later rewording is checked against.
        </p>
      </div>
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
              Location
              <input value={location} onChange={(e) => setLocation(e.target.value)} required maxLength={120} placeholder="Toronto, ON" />
            </label>
          </>
        )}
      </div>
      <div className="grid">
        <label>
          Start
          <input type="month" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label>
          End
          <input type="month" value={end} onChange={(e) => setEnd(e.target.value)} disabled={present} required={!present} />
        </label>
        <label className="check entry-present">
          <input type="checkbox" checked={present} onChange={(e) => setPresent(e.target.checked)} /> Still ongoing
        </label>
      </div>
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
      <ErrorNotice error={error} />
      <div className="row">
        <button type="submit" className="primary" disabled={busy || !ready}>
          {busy ? "Saving…" : isProject ? "Add project" : "Add experience"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
