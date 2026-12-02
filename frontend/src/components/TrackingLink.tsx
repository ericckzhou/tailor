import { type FormEvent, useState } from "react";
import { api } from "../api/endpoints";
import type { ApplicationRecord } from "../api/types";
import { isHttpUrl } from "../pages/milestones";
import { ErrorNotice } from "./Notice";
import { useAction } from "./useAction";

interface ViewProps {
  url: string | null;
  onEdit: () => void;
}

/** The tracking link as one line of the panel header, or a button to add one. */
export function TrackingLinkView({ url, onEdit }: ViewProps) {
  if (!url) {
    return (
      <button type="button" className="small" onClick={onEdit}>
        <span aria-hidden="true">+ </span>Add tracking link
      </button>
    );
  }
  return (
    <span className="tracking-inline">
      <span className="muted">Tracking:</span>
      <a href={url} target="_blank" rel="noopener noreferrer">
        Check status ↗
      </a>
      <button type="button" className="link" aria-label="Change tracking link" onClick={onEdit}>
        Change
      </button>
    </span>
  );
}

interface FormProps {
  application: ApplicationRecord;
  onChange: (updated: ApplicationRecord) => void;
  onDone: () => void;
}

/** Where the user checks on the application. Saved only when it is an http(s) link. */
export function TrackingLinkForm({ application, onChange, onDone }: FormProps) {
  const saved = application.tracking_url;
  const [draft, setDraft] = useState(saved ?? "");
  const [invalid, setInvalid] = useState(false);
  const { busy, error, run } = useAction();

  async function save(url: string | null) {
    const ok = await run(async () => onChange(await api.setTrackingUrl(application.id, url)));
    if (ok) onDone();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const url = draft.trim();
    if (url !== "" && !isHttpUrl(url)) {
      setInvalid(true);
      return;
    }
    void save(url === "" ? null : url);
  }

  return (
    <form className="timeline-form tracking-form" noValidate onSubmit={submit}>
      <label className="tracking-input">
        Tracking link
        <input
          type="url"
          inputMode="url"
          maxLength={2000}
          placeholder="https://careers.example.com/my-applications"
          value={draft}
          aria-invalid={invalid}
          autoFocus
          onChange={(e) => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
        />
      </label>
      <div className="row tracking-buttons">
        <button type="submit" className="small primary" disabled={busy}>
          Save
        </button>
        {saved && (
          <button type="button" className="small" disabled={busy} onClick={() => void save(null)}>
            Remove
          </button>
        )}
        <button type="button" className="small" disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
      {invalid && <p className="field-error">Use a link that starts with http:// or https://.</p>}
      <ErrorNotice error={error} />
    </form>
  );
}
