import { useState, type FormEvent } from "react";
import type { CustomEntryInput, CustomEntryView, CustomSectionView } from "../api/types";
import { DatesFields, datesPayload, datesReady, formatDates, initialDates, type DatesValue } from "./DatesFields";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { ConfirmDelete, move, splitLines, useAction } from "./useAction";

export interface CustomActions {
  add: (title: string) => Promise<void>;
  save: (sectionId: string, title: string, entries: CustomEntryInput[]) => Promise<void>;
  remove: (sectionId: string) => Promise<void>;
}

/** One entry being edited. ``key`` keeps React rows stable while entries move. */
interface DraftEntry {
  key: string;
  id: string | null;
  heading: string;
  subheading: string;
  location: string;
  dates: DatesValue;
  lines: string;
}

let nextKey = 0;

function draftOf(entry?: CustomEntryView): DraftEntry {
  nextKey += 1;
  return {
    key: entry?.id ?? `new-${nextKey}`,
    id: entry?.id ?? null,
    heading: entry?.heading ?? "",
    subheading: entry?.subheading ?? "",
    location: entry?.location ?? "",
    dates: initialDates(entry),
    lines: entry?.lines.join("\n") ?? "",
  };
}

function entryReady(entry: DraftEntry): boolean {
  return (Boolean(entry.heading.trim()) || splitLines(entry.lines).length > 0) && datesReady(entry.dates);
}

function toInput(entry: DraftEntry): CustomEntryInput {
  const blank = (value: string) => value.trim() || null;
  return {
    id: entry.id,
    heading: blank(entry.heading),
    subheading: blank(entry.subheading),
    location: blank(entry.location),
    ...datesPayload(entry.dates),
    lines: splitLines(entry.lines),
  };
}

function EntryEditor({
  entry,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  entry: DraftEntry;
  index: number;
  count: number;
  onChange: (entry: DraftEntry) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}) {
  const set = (patch: Partial<DraftEntry>) => onChange({ ...entry, ...patch });
  const label = entry.heading.trim() || `Entry ${index + 1}`;
  return (
    <fieldset className="custom-entry" aria-label={label}>
      <legend>{label}</legend>
      <div className="grid">
        <label>
          Heading <span className="optional-note">(optional if it has lines)</span>
          <input value={entry.heading} onChange={(e) => set({ heading: e.target.value })} maxLength={120} />
        </label>
        <label>
          Second line <span className="optional-note">(optional)</span>
          <input value={entry.subheading} onChange={(e) => set({ subheading: e.target.value })} maxLength={120} />
        </label>
        <label>
          Location <span className="optional-note">(optional)</span>
          <input value={entry.location} onChange={(e) => set({ location: e.target.value })} maxLength={120} />
        </label>
      </div>
      <DatesFields value={entry.dates} onChange={(dates) => set({ dates })} />
      <label className="entry-bullets">
        Lines (one per line, printed as written)
        <textarea rows={3} value={entry.lines} onChange={(e) => set({ lines: e.target.value })} />
      </label>
      {!entryReady(entry) && <p className="hint">Give this entry a heading or at least one line.</p>}
      <div className="row">
        <button type="button" className="small" onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Move ${label} up`}>
          ↑
        </button>
        <button type="button" className="small" onClick={() => onMove(1)} disabled={index === count - 1} aria-label={`Move ${label} down`}>
          ↓
        </button>
        <button type="button" className="small danger" onClick={onRemove}>
          Remove entry
        </button>
      </div>
    </fieldset>
  );
}

function SectionForm({
  section,
  onSave,
  onCancel,
}: {
  section: CustomSectionView;
  onSave: (title: string, entries: CustomEntryInput[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(section.title);
  const [entries, setEntries] = useState<DraftEntry[]>(() => section.entries.map((e) => draftOf(e)));
  const { busy, error, run } = useAction();
  const ready = title.trim() && entries.every(entryReady);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) void run(() => onSave(title, entries.map(toInput)));
  };

  return (
    <form className="entry-details" onSubmit={submit} aria-label={`Edit ${section.title}`}>
      <label>
        Section title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} />
      </label>
      {entries.map((entry, i) => (
        <EntryEditor
          key={entry.key}
          entry={entry}
          index={i}
          count={entries.length}
          onChange={(updated) => setEntries(entries.map((e) => (e.key === entry.key ? updated : e)))}
          onMove={(by) => setEntries(move(entries, i, by))}
          onRemove={() => setEntries(entries.filter((e) => e.key !== entry.key))}
        />
      ))}
      <div className="row">
        <button type="button" className="small" onClick={() => setEntries([...entries, draftOf()])}>
          + Add entry
        </button>
      </div>
      <ErrorNotice error={error} />
      <div className="row">
        <button type="submit" className="primary" disabled={busy || !ready}>
          {busy ? "Saving…" : "Save section"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function EntryView({ entry }: { entry: CustomEntryView }) {
  const dates = formatDates(entry);
  return (
    <div className="custom-entry-view">
      {(entry.heading || entry.subheading || entry.location || dates) && (
        <p className="entry-meta">
          {entry.heading && (
            <strong>
              <Markup text={entry.heading} />
            </strong>
          )}
          {entry.subheading && (
            <span>
              <Markup text={entry.subheading} />
            </span>
          )}
          {entry.location && <span>{entry.location}</span>}
          {dates && <span>{dates}</span>}
        </p>
      )}
      {entry.lines.length > 0 && (
        <ul className="plain-lines">
          {entry.lines.map((line, i) => (
            <li key={i}>
              <Markup text={line} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SectionCard({ section, actions }: { section: CustomSectionView; actions: CustomActions }) {
  const [editing, setEditing] = useState(section.entries.length === 0);
  return (
    <article className="card entry-card" aria-label={section.title}>
      <div className="card-head">
        <h3>
          <Markup text={section.title} />
        </h3>
        <div className="row">
          {!editing && (
            <button type="button" className="small" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          <ConfirmDelete
            label="Delete section"
            question={`Delete "${section.title}" and its entries?`}
            onConfirm={() => actions.remove(section.id)}
          />
        </div>
      </div>
      {editing ? (
        <SectionForm
          section={section}
          onCancel={() => setEditing(false)}
          onSave={async (title, entries) => {
            await actions.save(section.id, title, entries);
            setEditing(false);
          }}
        />
      ) : section.entries.length === 0 ? (
        <p className="hint">No entries yet, so this section isn't printed.</p>
      ) : (
        section.entries.map((entry) => <EntryView key={entry.id} entry={entry} />)
      )}
    </article>
  );
}

function AddSection({ onAdd, onCancel }: { onAdd: (title: string) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const { busy, error, run } = useAction();
  return (
    <form
      className="card entry-form"
      aria-label="New section"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) void run(() => onAdd(title));
      }}
    >
      <label>
        Section title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} placeholder="Leadership" />
      </label>
      <ErrorNotice error={error} />
      <div className="row">
        <button type="submit" className="primary" disabled={busy || !title.trim()}>
          {busy ? "Adding…" : "Add section"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Sections Tailor has no built-in kind for. Their lines are printed as written and never tailored. */
export function CustomSections({ sections, actions }: { sections: CustomSectionView[]; actions: CustomActions }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="bank-section">
      <div className="bank-section-head">
        <h3>Other sections</h3>
        <button type="button" className="small" onClick={() => setAdding(true)} disabled={adding}>
          + Add section
        </button>
      </div>
      <p className="hint">Leadership, awards, publications… Printed as written on every resume; tailoring doesn't pick from them.</p>
      {adding && (
        <AddSection
          onCancel={() => setAdding(false)}
          onAdd={async (title) => {
            await actions.add(title);
            setAdding(false);
          }}
        />
      )}
      {sections.map((section) => (
        <SectionCard key={section.id} section={section} actions={actions} />
      ))}
    </div>
  );
}
