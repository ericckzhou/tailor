import { useState } from "react";
import { api } from "../api/endpoints";
import type { ApplicationEvent, ApplicationRecord, EventInput } from "../api/types";
import { MilestoneForm } from "./MilestoneForm";
import { MilestoneItem } from "./MilestoneItem";
import { ErrorNotice } from "./Notice";
import { TrackingLinkForm, TrackingLinkView } from "./TrackingLink";
import { useAction } from "./useAction";
import { useLoad } from "./useLoad";

interface ApplicationTimelineProps {
  application: ApplicationRecord;
  today: string;
  onApplicationChange: (updated: ApplicationRecord) => void;
  /** Called after a milestone is added, changed or deleted, so the row's chips can refresh. */
  onEventsChange: () => void;
}

/** The expanded part of an application row: a header with the tracking link, then its milestones. */
export function ApplicationTimeline({ application, today, onApplicationChange, onEventsChange }: ApplicationTimelineProps) {
  const events = useLoad(() => api.applicationEvents(application.id));
  const [adding, setAdding] = useState(false);
  const [editingLink, setEditingLink] = useState(false);
  const add = useAction();
  const list = events.data?.events ?? [];
  const headingId = `milestones-${application.id}`;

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
    <section className="timeline" aria-labelledby={headingId}>
      <div className="timeline-head">
        <h4 id={headingId} className="timeline-label">
          Milestones{list.length > 0 && <span className="timeline-count">{list.length}</span>}
        </h4>
        <div className="timeline-tools">
          {!editingLink && <TrackingLinkView url={application.tracking_url} onEdit={() => setEditingLink(true)} />}
          {events.data && !adding && (
            <button type="button" className="small" onClick={() => setAdding(true)}>
              <span aria-hidden="true">+ </span>Add milestone
            </button>
          )}
        </div>
      </div>
      {editingLink && (
        <TrackingLinkForm application={application} onChange={onApplicationChange} onDone={() => setEditingLink(false)} />
      )}
      <ErrorNotice error={events.error} />
      {events.loading && !events.data && <p className="loading">Loading…</p>}
      {adding && (
        <div className="timeline-form">
          <MilestoneForm
            defaultDate={today}
            busy={add.busy}
            submitLabel="Add milestone"
            onCancel={() => setAdding(false)}
            onSubmit={(input) => void create(input)}
          />
          <ErrorNotice error={add.error} />
        </div>
      )}
      {events.data && list.length === 0 && !adding && (
        <p className="timeline-empty">No milestones yet. Add an online assessment, interview or offer deadline.</p>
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
    </section>
  );
}
