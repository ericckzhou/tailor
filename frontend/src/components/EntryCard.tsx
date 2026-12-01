import { useState } from "react";
import { errorMessage } from "../api/client";
import type { BankEntry, DateRange } from "../api/types";
import { BulletEditor, type BulletActions } from "./BulletEditor";
import { EntryForm, type EntrySubmission } from "./EntryForm";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { plural } from "./PageHeader";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function month(value: string): string {
  if (value === "present") return "Present";
  const [year, m] = value.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${year}`;
}

export function formatDates(dates: DateRange): string {
  return `${month(dates.start)} – ${month(dates.end)}`;
}

export interface EntryActions {
  bullets: BulletActions;
  saveDetails: (entryId: string, entry: EntrySubmission) => Promise<void>;
  addBullet: (entryId: string, text: string) => Promise<void>;
  remove: (entryId: string) => Promise<void>;
}

function Heading({ entry }: { entry: BankEntry }) {
  return (
    <div>
      <h3>
        <Markup text={entry.title} />
      </h3>
      <p className="entry-meta">
        {entry.org && <span className="entry-org">{entry.org}</span>}
        {entry.location && <span>{entry.location}</span>}
        <span>{formatDates(entry.dates)}</span>
        {entry.url && (
          <a href={entry.url} target="_blank" rel="noreferrer noopener">
            link
          </a>
        )}
      </p>
      {entry.tech.length > 0 && (
        <p className="entry-tech">
          {entry.tech.map((t) => (
            <span key={t} className="tag">
              {t}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function AddBullet({ entry, onAdd }: { entry: BankEntry; onAdd: (text: string) => Promise<void> }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onAdd(draft);
      setDraft("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="add-bullet"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        aria-label={`New bullet for ${entry.title}`}
        rows={2}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Describe what you did, with real numbers and tools."
      />
      <div className="row">
        <button type="submit" className="small" disabled={busy || !draft.trim()}>
          + Add bullet
        </button>
      </div>
      <ErrorNotice error={error} />
    </form>
  );
}

function DeleteEntry({ entry, onRemove }: { entry: BankEntry; onRemove: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await onRemove();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      {confirming ? (
        <span className="row delete-confirm">
          <span className="hint">Delete this {entry.kind} and all its bullets?</span>
          <button type="button" className="small danger" disabled={busy} onClick={() => void remove()}>
            Delete
          </button>
          <button type="button" className="small" disabled={busy} onClick={() => setConfirming(false)}>
            Keep
          </button>
        </span>
      ) : (
        <button type="button" className="small danger" onClick={() => setConfirming(true)}>
          Delete {entry.kind}
        </button>
      )}
      <ErrorNotice error={error} />
    </>
  );
}

interface Props {
  entry: BankEntry;
  actions: EntryActions;
  aiAvailable: boolean;
}

/** An experience or project: read-only, with one Edit for its details, its bullets, or deleting it. */
export function EntryCard({ entry, actions, aiAvailable }: Props) {
  const [editing, setEditing] = useState(false);
  const live = entry.bullets.filter((b) => !b.retired).length;

  return (
    <article className={["card", "bank-entry", editing && "bank-entry-editing"].filter(Boolean).join(" ")} aria-label={entry.title}>
      <div className="entry-head">
        <Heading entry={entry} />
        <div className="row entry-actions">
          <span className="tag">
            {live} {plural(live, "bullet")}
          </span>
          <button
            type="button"
            className={editing ? "small primary" : "small"}
            aria-label={editing ? `Done editing ${entry.title}` : `Edit ${entry.title}`}
            onClick={() => setEditing(!editing)}
          >
            {editing ? "Done" : "Edit"}
          </button>
        </div>
      </div>
      {editing ? (
        <>
          <EntryForm kind={entry.kind} initial={entry} onSubmit={(data) => actions.saveDetails(entry.id, data)} />
          <h4 className="entry-edit-heading">Bullets</h4>
          {entry.bullets.length > 0 ? (
            <ul className="bullets">
              {entry.bullets.map((bullet, index) => (
                <BulletEditor
                  key={bullet.id}
                  bullet={bullet}
                  position={index + 1}
                  actions={actions.bullets}
                  aiAvailable={aiAvailable}
                />
              ))}
            </ul>
          ) : (
            <p className="hint">No bullets yet.</p>
          )}
          <AddBullet entry={entry} onAdd={(text) => actions.addBullet(entry.id, text)} />
          <div className="row entry-danger">
            <DeleteEntry entry={entry} onRemove={() => actions.remove(entry.id)} />
          </div>
        </>
      ) : entry.bullets.length > 0 ? (
        <ul className="bullets">
          {entry.bullets.map((bullet) => (
            <li key={bullet.id} className={bullet.retired ? "bullet bullet-retired" : "bullet"}>
              <p className="bullet-text">
                <Markup text={bullet.text} />
                {bullet.retired && <span className="tag">Retired</span>}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">No bullets yet. Click Edit to add some.</p>
      )}
    </article>
  );
}
