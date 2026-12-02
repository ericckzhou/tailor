import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { QueueSummary } from "../api/types";
import { DeleteIcon } from "../components/DeleteIcon";
import { ErrorNotice, InfoNotice } from "../components/Notice";
import { PageHeader, plural, Stats } from "../components/PageHeader";
import { useLoad } from "../components/useLoad";

/** The local date a job was queued or applied to, as YYYY-MM-DD. */
export function localDay(iso: string | null): string {
  if (!iso) return "";
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
}

/** Queue a job from its link, or from a pasted posting when the link can't be read. */
function AddJob({ onAdded }: { onAdded: () => void }) {
  const [url, setUrl] = useState("");
  const [posting, setPosting] = useState("");
  const [pasting, setPasting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = pasting ? posting.trim() !== "" : url.trim() !== "";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.addToQueue({ job_url: url.trim() || null, ...(pasting ? { posting: posting.trim() } : {}) });
      setUrl("");
      setPosting("");
      setPasting(false);
      onAdded();
    } catch (err) {
      const message = errorMessage(err);
      setError(pasting || !url.trim() ? message : `Couldn't read that link: ${message}`);
      // A link that can't be read (LinkedIn, Indeed, a login wall) still works with the posting pasted.
      if (!pasting) setPasting(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card queue-add" onSubmit={submit}>
      <div className="posting-link">
        <label>
          Job link{pasting && <span className="field-optional"> (optional)</span>}
          <input
            type="url"
            value={url}
            maxLength={2000}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://… Greenhouse, Lever, Ashby, Workable or any job page"
          />
        </label>
        <button type="submit" className="primary" disabled={!ready || busy}>
          {busy ? "Adding…" : "Add to queue"}
        </button>
      </div>
      {pasting ? (
        <label className="queue-paste">
          Posting
          <textarea
            value={posting}
            rows={6}
            maxLength={100_000}
            onChange={(e) => setPosting(e.target.value)}
            placeholder="Paste the whole job posting here"
          />
        </label>
      ) : (
        <button type="button" className="link" onClick={() => setPasting(true)}>
          Paste a posting instead
        </button>
      )}
      <ErrorNotice error={error} />
    </form>
  );
}

function JobName({ item }: { item: QueueSummary }) {
  const role = item.role ?? "Untitled role";
  return (
    <>
      <span className="company">
        <span className="avatar avatar-sm" aria-hidden="true">
          {(item.company ?? "?").trim().charAt(0).toUpperCase() || "?"}
        </span>
        {item.company ?? <span className="muted">Unknown company</span>}
      </span>
      {" · "}
      {item.job_url ? (
        <a href={item.job_url} target="_blank" rel="noopener noreferrer">
          {role}
        </a>
      ) : (
        role
      )}
    </>
  );
}

/** Jobs to apply to: add them as you find them, then tailor each in turn. */
export function QueuePage() {
  const list = useLoad(() => api.queue());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const items = list.data?.items ?? [];
  const waiting = items.filter((i) => i.application_id === null);
  const applied = items.filter((i) => i.application_id !== null);

  const remove = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await api.removeQueued(id);
      list.setData({ items: items.filter((i) => i.id !== id) });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const removeButton = (item: QueueSummary) => (
    <button
      type="button"
      className="icon-delete"
      disabled={busy === item.id}
      aria-label={`Remove ${item.role ?? "this job"} at ${item.company ?? "this company"} from the queue`}
      title="Remove from the queue"
      onClick={() => void remove(item.id)}
    >
      <DeleteIcon />
    </button>
  );

  return (
    <section>
      <PageHeader step="Step 2 · Collect" title="To apply">
        {items.length > 0 && (
          <Stats
            items={[
              [waiting.length, plural(waiting.length, "job") + " waiting"],
              [applied.length, "applied"],
            ]}
          />
        )}
      </PageHeader>
      <AddJob onAdded={() => void list.reload()} />
      <ErrorNotice error={list.error} />
      <ErrorNotice error={error} />
      {list.data && waiting.length === 0 && (
        <div className="empty">
          <InfoNotice>Nothing waiting. Add jobs as you find them, then tailor each one when you're ready to apply.</InfoNotice>
        </div>
      )}
      {waiting.length > 0 && (
        <ul className="card table-card queue-list" aria-label="Jobs waiting">
          {waiting.map((item) => (
            <li key={item.id} className="queue-item">
              <span className="queue-name">
                <JobName item={item} />
              </span>
              <span className="muted queue-when">Added {localDay(item.added_at)}</span>
              <span className="row row-actions">
                <a className="button primary" href={`#tailor/queue/${item.id}`}>
                  Tailor
                </a>
                {removeButton(item)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {applied.length > 0 && (
        <>
          <h3 className="queue-heading">Applied</h3>
          <ul className="card table-card queue-list" aria-label="Jobs applied to">
            {applied.map((item) => (
              <li key={item.id} className="queue-item is-done">
                <span className="queue-name">
                  <JobName item={item} />
                </span>
                <span className="muted queue-when">Applied {localDay(item.applied_at)}</span>
                <span className="row row-actions">
                  <a className="small-link" href={`#applications/${item.application_id}`}>
                    See application
                  </a>
                  {removeButton(item)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
