import type { ReactNode } from "react";
import type { ApplicationEvent } from "../api/types";
import { describeWhen, EVENT_KIND_LABELS, kindTagClass, relativeDays, shortDate } from "../pages/milestones";

interface Props {
  event: Pick<ApplicationEvent, "kind" | "date" | "time">;
  today: string;
  /** Lines under the type, such as a title or the application. */
  children?: ReactNode;
  /** Buttons and links at the end of the row. */
  actions?: ReactNode;
}

/** One milestone as a list row: a date block, its type and how far away it is, then the caller's lines and actions. */
export function MilestoneSummary({ event, today, children, actions }: Props) {
  const [month, day] = shortDate(event.date).split(" ");
  const past = event.date < today;
  return (
    <li className={`milestone kind-${event.kind}${past ? " milestone-past" : ""}`}>
      <span className="milestone-date">
        <span className="milestone-month" aria-hidden="true">
          {month}
        </span>
        <span className="milestone-day" aria-hidden="true">
          {day}
        </span>
        <span className="milestone-time" aria-hidden="true">
          {event.time ?? "All day"}
        </span>
        <span className="visually-hidden">{describeWhen(event, today)}</span>
      </span>
      <span className="milestone-what">
        <span className="milestone-line">
          <span className={kindTagClass(event.kind)}>{EVENT_KIND_LABELS[event.kind]}</span>
          <span className="milestone-relative">{relativeDays(event.date, today)}</span>
        </span>
        {children}
      </span>
      {actions && <span className="row milestone-actions">{actions}</span>}
    </li>
  );
}
