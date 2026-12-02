import { type FormEvent, useState } from "react";
import { api } from "../api/endpoints";
import type { ApplicationEvent, ApplicationRecord, EventInput } from "../api/types";
import { describeWhen, EVENT_KIND_LABELS, googleCalendarUrl, isHttpUrl } from "../pages/milestones";
import { MilestoneForm } from "./MilestoneForm";
import { ErrorNotice } from "./Notice";
import { ConfirmDelete, useAction } from "./useAction";
import { useLoad } from "./useLoad";

interface TrackingLinkProps {
  application: ApplicationRecord;
  onChange: (updated: ApplicationRecord) => void;
}

/** Where the user checks on the application. Saved only when it is an http(s) link. */
function TrackingLink({ application, onChange }: TrackingLinkProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(application.tracking_url ?? "");
  const [invalid, setInvalid] = useState(false);
  const { busy, error, run } = useAction();
  const saved = application.tracking_url;

  async function save(url: string | null) {
    const ok = await run(async () => onChange(await api.setTrackingUrl(application.id, url)));
    if (ok) setEditing(false);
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

  if (!editing) {
    return (
      <div className="row tracking-link">
        <span className="timeline-label">Tracking link</span>
        {saved ? (
          <a href={saved} target="_blank" rel="noopener noreferrer">
            Check status ↗
          </a>
        ) : (
          <span className="muted">None yet: paste the page where you check on this application.</span>
        )}
        <button
          type="button"
          className="small"
          onClick={() => {
            setDraft(saved ?? "");
            setInvalid(false);
            setEditing(true);
          }}
        >
          {saved ? "Change" : "Add link"}
        </button>
      </div>
    );
  }
  return (
    <form className="row tracking-link" noValidate onSubmit={submit}>
      <label className="tracking-input">
        Tracking link
        <input
          type="url"
          inputMode="url"
          maxLength={2000}
          placeholder="https://careers.example.com/my-applications"
          value={draft}
          aria-invalid={invalid}
          onChange={(e) => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
        />
      </label>
      <button type="submit" className="small primary" disabled={busy}>
        Save
      </button>
      {saved && (
        <button type="button" className="small" disabled={busy} onClick={() => void save(null)}>
          Remove
        </button>
      )}
      <button type="button" className="small" disabled={busy} onClick={() => setEditing(false)}>
        Cancel
      </button>
      {invalid && <p className="field-error">Use a link that starts with http:// or https://.</p>}
      <ErrorNotice error={error} />
    </form>
  );
}

interface MilestoneItemProps {
  event: ApplicationEvent;
  application: ApplicationRecord;
  today: string;
  onSaved: (event: ApplicationEvent) => Promise<void>;
  onRemoved: (eventId: number) => Promise<void>;
}

function MilestoneItem({ event, application, today, onSaved, onRemoved }: MilestoneItemProps) {
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();
  const past = event.date < today;

  if (editing) {
    return (
      <li className="milestone milestone-editing">
        <MilestoneForm
          initial={event}
          defaultDate={event.date}
          busy={busy}
          submitLabel="Save"
          onCancel={() => setEditing(false)}
          onSubmit={(input) =>
            void run(async () => {
              await onSaved(await api.updateEvent(application.id, event.id, input));
              setEditing(false);
            })
          }
        />
        <ErrorNotice error={error} />
      </li>
    );
  }
  return (
    <li className={past ? "milestone milestone-past" : "milestone"}>
      <span className="milestone-when">{describeWhen(event, today)}</span>
      <span className="milestone-what">
        <span className={event.kind === "offer_deadline" ? "tag tag-edit" : "tag tag-accent"}>
          {EVENT_KIND_LABELS[event.kind]}
        </span>
        {event.title && <span className="milestone-name">{event.title}</span>}
        {event.notes && <span className="milestone-notes-text">{event.notes}</span>}
      </span>
      <span className="row milestone-actions">
        <a className="small-link" href={googleCalendarUrl(event, application)} target="_blank" rel="noopener noreferrer">
          Add to Google Calendar ↗
        </a>
        <button type="button" className="small" onClick={() => setEditing(true)}>
          Edit
        </button>
        <ConfirmDelete label="Delete" question="Delete this milestone?" onConfirm={() => onRemoved(event.id)} />
      </span>
    </li>
  );
}

interface ApplicationTimelineProps {
  application: ApplicationRecord;
  today: string;
  onApplicationChange: (updated: ApplicationRecord) => void;
  /** Called after a milestone is added, changed or deleted, so the row's chips can refresh. */
  onEventsChange: () => void;
}

/** The expanded part of an application row: its tracking link and milestones. */
export function ApplicationTimeline({ application, today, onApplicationChange, onEventsChange }: ApplicationTimelineProps) {
  const events = useLoad(() => api.applicationEvents(application.id));
  const [adding, setAdding] = useState(false);
  const add = useAction();
  const list = events.data?.events ?? [];

  function replaceAll(next: ApplicationEvent[]) {
    const sorted = [...next].sort(
      (a, b) => `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`) || a.id - b.id,
    );
    events.setData({ events: sorted });
    onEventsChange();
  }

  async function create(input: EventInput) {
    const ok = await add.run(async () => {
      const created = await api.addEvent(application.id, input);
      replaceAll([...list, created]);
    });
    if (ok) setAdding(false);
  }

  return (
    <div className="timeline">
      <TrackingLink application={application} onChange={onApplicationChange} />
      <div className="timeline-label">Milestones</div>
      <ErrorNotice error={events.error} />
      {events.loading && !events.data && <p className="loading">Loading…</p>}
      {events.data && list.length === 0 && !adding && (
        <p className="muted">No milestones yet. Add an online assessment, interview or offer deadline.</p>
      )}
      {list.length > 0 && (
        <ul className="milestones">
          {list.map((e) => (
            <MilestoneItem
              key={e.id}
              event={e}
              application={application}
              today={today}
              onSaved={async (saved) => replaceAll(list.map((x) => (x.id === saved.id ? saved : x)))}
              onRemoved={async (id) => {
                await api.removeEvent(application.id, id);
                replaceAll(list.filter((x) => x.id !== id));
              }}
            />
          ))}
        </ul>
      )}
      {adding ? (
        <>
          <MilestoneForm
            defaultDate={today}
            busy={add.busy}
            submitLabel="Add milestone"
            onCancel={() => setAdding(false)}
            onSubmit={(input) => void create(input)}
          />
          <ErrorNotice error={add.error} />
        </>
      ) : (
        events.data && (
          <button type="button" className="small" onClick={() => setAdding(true)}>
            Add milestone
          </button>
        )
      )}
    </div>
  );
}
