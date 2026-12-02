import { describeWhen, shortDate } from "../pages/milestones";

interface Props {
  date: string;
  time: string | null;
  today: string;
}

/** A small calendar-page block: month over day, then the time or "All day". */
export function MilestoneDate({ date, time, today }: Props) {
  const [month, day] = shortDate(date).split(" ");
  return (
    <span className="milestone-date">
      <span className="milestone-month" aria-hidden="true">
        {month}
      </span>
      <span className="milestone-day" aria-hidden="true">
        {day}
      </span>
      <span className="milestone-time" aria-hidden="true">
        {time ?? "All day"}
      </span>
      <span className="visually-hidden">{describeWhen({ date, time }, today)}</span>
    </span>
  );
}
