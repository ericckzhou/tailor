import { useState } from "react";
import { api } from "../api/endpoints";
import type { ApplicationEvent, ApplicationRecord } from "../api/types";
import { googleCalendarUrl } from "../pages/milestones";
import { MilestoneForm } from "./MilestoneForm";
import { MilestoneSummary } from "./MilestoneSummary";
import { ErrorNotice } from "./Notice";
import { ConfirmDelete, useAction } from "./useAction";

interface Props {
  event: ApplicationEvent;
  application: ApplicationRecord;
  today: string;
  onSaved: (event: ApplicationEvent) => Promise<void>;
  onRemoved: (eventId: number) => Promise<void>;
}

/** A milestone in the panel, with Google Calendar, Edit and Delete; Edit swaps in the form. */
export function MilestoneItem({ event, application, today, onSaved, onRemoved }: Props) {
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();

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
    <MilestoneSummary
      event={event}
      today={today}
      actions={
        <>
          <a className="small-link" href={googleCalendarUrl(event, application)} target="_blank" rel="noopener noreferrer">
            Add to Google Calendar ↗
          </a>
          <button type="button" className="small" onClick={() => setEditing(true)}>
            Edit
          </button>
          <ConfirmDelete label="Delete" question="Delete this milestone?" onConfirm={() => onRemoved(event.id)} />
        </>
      }
    >
      {event.title && <span className="milestone-name">{event.title}</span>}
      {event.notes && <span className="milestone-notes-text">{event.notes}</span>}
    </MilestoneSummary>
  );
}
