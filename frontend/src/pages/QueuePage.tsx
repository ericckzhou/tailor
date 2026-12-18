import { useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { ApplicationAttempt, PrepSummary, QueueSummary } from "../api/types";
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
            onChange={(e) => {
              setUrl(e.target.value);
              // A new link gets its own try; keep paste mode only once something is pasted.
              if (pasting && !posting.trim()) {
                setPasting(false);
                setError(null);
              }
            }}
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

const POLL_MS = 3000;

/** "1 answer", "2 answers". */
function counted(count: number, word: string): string {
  return `${count} ${plural(count, word)}`;
}

/** One line on what the prep agent made for a job: counts, and how many steps failed. */
function prepared(summary: PrepSummary): string {
  const parts = [counted(summary.gaps, "gap fill")];
  if (summary.letter) parts.push(summary.letter_ok ? "cover letter" : "cover letter to check");
  if (summary.answers) parts.push(counted(summary.answers, "answer"));
  if (summary.notes.length) parts.push(`${counted(summary.notes.length, "step")} failed`);
  return `Prepared: ${parts.join(" · ")}`;
}

/** Where the prep agent stands on ``item``, with a button to prepare it (again). */
function PrepLine({ item, busy, onPrepare }: { item: QueueSummary; busy: boolean; onPrepare: () => void }) {
  const summary = item.prep_summary;
  const again = (label: string) => (
    <button type="button" className="link small-link" disabled={busy} onClick={onPrepare}>
      {label}
    </button>
  );
  switch (item.prep_status) {
    case "waiting":
      return <span className="queue-prep muted">Waiting to be prepared</span>;
    case "preparing":
      return <span className="queue-prep muted">Preparing…</span>;
    case "failed":
      return (
        <span className="queue-prep">
          <span className="queue-prep-error">Couldn't prepare: {summary?.error || "something went wrong."}</span> {again("Try again")}
        </span>
      );
    case "ready":
      return (
        <span className="queue-prep muted">
          <span title={summary?.notes.join("\n") || undefined}>{summary ? prepared(summary) : "Prepared"}</span> {again("Prepare again")}
        </span>
      );
    default:
      return <span className="queue-prep muted">Not prepared {again("Prepare")}</span>;
  }
}

/** The switch for cover letters in prep: on, the AI reads each queued job's posting to write one. */
function PrepLetters() {
  const loaded = useLoad(api.preferences);
  const [error, setError] = useState<string | null>(null);
  if (!loaded.data) return null; // preferences unreadable: the switch is left out, prep still runs

  const change = async (on: boolean) => {
    const before = loaded.data;
    if (!before) return;
    loaded.setData({ ...before, prep_letters: on });
    setError(null);
    try {
      loaded.setData(await api.savePreferences({ ...before, prep_letters: on }));
    } catch (err) {
      loaded.setData(before);
      setError(errorMessage(err));
    }
  };

  return (
    <div className="queue-prep-letters">
      <label className="check">
        <input type="checkbox" checked={loaded.data.prep_letters} onChange={(e) => void change(e.target.checked)} /> Draft a
        cover letter for each job as it's added (the AI reads its posting)
      </label>
      <ErrorNotice error={error} />
    </div>
  );
}

// Staged applications still open: not yet recorded as sent, cancelled or marked not sent.
const OPEN: ApplicationAttempt["state"][] = ["staged", "awaiting_confirmation", "submission_unknown", "confirmed_pending_archive"];

const STATE_TEXT: Partial<Record<ApplicationAttempt["state"], string>> = {
  staged: "Not sent yet",
  awaiting_confirmation: "Approved for sending, not confirmed yet",
  submission_unknown: "Not sure it was sent",
  confirmed_pending_archive: "Confirmed sent. Finish saving the archive before trying again.",
};

/**
 * Applications staged by "Save and apply" and not yet settled. The extension confirms them from the job's
 * tab; this is the way when that tab is gone: confirm it was sent, say it wasn't, or cancel it.
 */
function OpenApplications({ onChange }: { onChange: () => void }) {
  const list = useLoad(() => api.attempts());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = (list.data?.attempts ?? []).filter((a) => OPEN.includes(a.state));

  const act = async (attempt: ApplicationAttempt, work: () => Promise<unknown>) => {
    setBusy(attempt.id);
    setError(null);
    try {
      await work();
      onChange();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
      void list.reload();
    }
  };

  const bound = (attempt: ApplicationAttempt) => ({
    id: attempt.id,
    generation: attempt.generation,
    manifest_sha256: attempt.manifest_sha256 ?? "",
  });
  // You are saying these exact documents went out: Tailor archives them, noting any profile change since staging.
  const confirmSent = (attempt: ApplicationAttempt) => act(attempt, () => api.confirmAttempt(bound(attempt)));

  if (!open.length && !list.error) return null;
  return (
    <>
      <ErrorNotice error={list.error} />
      <ErrorNotice error={error} />
      {open.length > 0 && (
        <>
          <h3 className="queue-heading">Staged, not recorded yet</h3>
          <ul className="card table-card queue-list" aria-label="Staged applications">
            {open.map((attempt) => {
              const manifest = attempt.manifest;
              const role = manifest?.role ?? "Untitled role";
              const name = `${role} at ${manifest?.company ?? "this company"}`;
              const disabled = busy === attempt.id;
              const intact = !!manifest && !!attempt.manifest_sha256;
              return (
                <li key={attempt.id} className="queue-item">
                  <span className="queue-name">
                    <span className="company">{manifest?.company ?? <span className="muted">Unknown company</span>}</span>
                    {" · "}
                    {manifest?.job_url ? (
                      <a href={manifest.job_url} target="_blank" rel="noopener noreferrer">
                        {role}
                      </a>
                    ) : (
                      role
                    )}
                    <span className="queue-prep muted">{attempt.artifact_error ?? STATE_TEXT[attempt.state]}</span>
                  </span>
                  <span className="muted queue-when">Staged {localDay(attempt.created_at)}</span>
                  <span className="row row-actions">
                    {attempt.state === "confirmed_pending_archive" ? (
                      <button
                        type="button"
                        className="primary"
                        disabled={disabled}
                        aria-label={`Finish saving ${name}`}
                        onClick={() => void act(attempt, () => api.finalizeAttempt(attempt.id))}
                      >
                        Finish saving
                      </button>
                    ) : (
                      <>
                        {intact && (
                          <button
                            type="button"
                            className="primary"
                            disabled={disabled}
                            aria-label={`Confirm submitted: ${name}`}
                            onClick={() => void confirmSent(attempt)}
                          >
                            Confirm submitted
                          </button>
                        )}
                        {intact && attempt.state === "staged" && (
                          <button type="button" disabled={disabled}
                            onClick={() => void act(attempt, () => api.approveAttempt(bound(attempt)))}>
                            Ready to submit
                          </button>
                        )}
                        {intact && attempt.state === "awaiting_confirmation" && (
                          <button type="button" disabled={disabled}
                            onClick={() => void act(attempt, () => api.resolveAttempt(bound(attempt), "submission_unknown"))}>
                            Unsure if submitted
                          </button>
                        )}
                        {attempt.state === "staged" ? (
                          <button
                            type="button"
                            disabled={disabled || !attempt.manifest_sha256}
                            aria-label={`Cancel ${name}`}
                            onClick={() => void act(attempt, () => api.resolveAttempt(bound(attempt), "cancelled"))}
                          >
                            Cancel
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={disabled || !intact}
                            aria-label={`Not submitted: ${name}`}
                            onClick={() => void act(attempt, () => api.resolveAttempt(bound(attempt), "not_submitted"))}
                          >
                            Not submitted
                          </button>
                        )}
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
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
  const working = waiting.some((i) => i.prep_status === "waiting" || i.prep_status === "preparing");

  // Look again every few seconds while the prep agent has work, so each job's line moves on by itself.
  useEffect(() => {
    if (!working) return;
    const timer = window.setTimeout(() => void list.reload(), POLL_MS);
    return () => window.clearTimeout(timer);
  }, [working, list.data, list]);

  const prepare = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      const updated = await api.prepareQueued(id);
      list.setData({ items: items.map((i) => (i.id === id ? updated : i)) });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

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
      <PrepLetters />
      <ErrorNotice error={list.error} />
      <ErrorNotice error={error} />
      <OpenApplications onChange={() => void list.reload()} />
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
                <PrepLine item={item} busy={busy === item.id} onPrepare={() => void prepare(item.id)} />
              </span>
              <span className="muted queue-when">Added {localDay(item.added_at)}</span>
              <span className="row row-actions">
                <a className="button primary" href={`#tailor/queue/${item.id}`}>
                  {item.prep_status === "ready" ? "Review" : "Tailor"}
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
